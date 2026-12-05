import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { overHalfTimeout } from "../lint/vitest-half-timeout.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

describe("overHalfTimeout", () => {
  it("is false at exactly half the timeout", () => {
    expect(overHalfTimeout({ duration: 6000, timeout: 12_000 })).toBe(false);
  });
  it("is true one millisecond past half the timeout", () => {
    expect(overHalfTimeout({ duration: 6001, timeout: 12_000 })).toBe(true);
  });
  it("is false when the test has no timeout", () => {
    expect(overHalfTimeout({ duration: 60_000, timeout: 0 })).toBe(false);
  });
});

describe("HalfTimeoutReporter in vitest watch", () => {
  it("reports a slow rerun and keeps watching, then reports a fast rerun clean", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "half-timeout-watch-"));
    const testFile = path.join(root, "t.test.mjs");
    const writeTest = (sleepMs: number) =>
      writeFileSync(
        testFile,
        `it("t", { timeout: 1000 }, async () => { await new Promise((r) => setTimeout(r, ${sleepMs})); });\n`,
      );
    writeFileSync(
      path.join(root, "vitest.config.mjs"),
      [
        `import { HalfTimeoutReporter } from ${JSON.stringify(path.join(REPO_ROOT, "lint/vitest-half-timeout.ts"))};`,
        `export default { test: { globals: true, include: ["t.test.mjs"], reporters: ["default", new HalfTimeoutReporter()] } };`,
      ].join("\n"),
    );
    writeTest(0);
    const { CI: _ci, ...env } = process.env;
    // One pipe for stdout and stderr keeps the reporter's lines before the watch banner that
    // vitest prints after them.
    const child = spawn(
      "/bin/sh",
      [
        "-c",
        'exec "$0" "$@" 2>&1',
        process.execPath,
        path.join(REPO_ROOT, "node_modules/vitest/vitest.mjs"),
        "--watch",
        "--root",
        root,
      ],
      { cwd: root, env: { ...env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "ignore"] },
    );
    let output = "";
    let wait: { readonly count: number; readonly settle: (exited?: Error) => void } | undefined;
    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      if (wait && output.split("Waiting for file changes").length - 1 >= wait.count) wait.settle();
    };
    child.stdout.on("data", onData);
    child.on("exit", (code) => wait?.settle(new Error(`vitest watch exited ${code}:\n${output}`)));
    const iteration = (count: number) =>
      new Promise<void>((resolve, reject) => {
        wait = {
          count,
          settle: (exited) => {
            wait = undefined;
            if (exited) reject(exited);
            else resolve();
          },
        };
        onData(Buffer.alloc(0));
      });
    try {
      await iteration(1);
      writeTest(600);
      await iteration(2);
      writeTest(0);
      await iteration(3);
      const [fast, slow, again] = output.split("Waiting for file changes");
      expect(fast).not.toContain("more than half");
      expect(slow).toMatch(/t\.test\.mjs > t: \d+ ms is more than half its 1000 ms timeout/);
      expect(slow).toContain("FAIL 1 passing test(s) took more than half their timeout");
      expect(again).not.toContain("more than half");
      expect(child.exitCode).toBeNull();
    } finally {
      child.kill();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
