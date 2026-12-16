import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { HalfTimeoutReporter, overHalfTimeout } from "../lint/vitest-half-timeout.ts";

import { createVitest, type TestCase } from "vitest/node";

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
    writeFileSync(path.join(root, "t.test.mjs"), 'it("t", { timeout: 1000 }, () => {});');
    const timings = [0, 600, 0];
    class RecordedTiming extends HalfTimeoutReporter {
      override onTestCaseResult(test: TestCase): void {
        const diagnostic = test.diagnostic();
        const duration = timings.shift();
        if (!diagnostic || duration === undefined) throw new Error("Missing test timing");
        const spy = vi.spyOn(test, "diagnostic").mockReturnValue({ ...diagnostic, duration });
        try {
          super.onTestCaseResult(test);
        } finally {
          spy.mockRestore();
        }
      }
    }
    const runner = await createVitest("test", {
      root,
      config: false,
      globals: true,
      watch: true,
      reporters: [new RecordedTiming()],
    });
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const previous = process.exitCode;
    try {
      await runner.start();
      expect(stderr).not.toHaveBeenCalled();
      const specs = await runner.globTestSpecifications();
      await runner.rerunTestSpecifications(specs);
      expect(process.exitCode).toBe(1);
      const slow = stderr.mock.calls.flat().join("");
      expect(slow).toContain("t.test.mjs > t: 600 ms is more than half its 1000 ms timeout");
      expect(slow).toContain("FAIL 1 passing test(s) took more than half their timeout");
      stderr.mockClear();
      await runner.rerunTestSpecifications(specs);
      expect(stderr).not.toHaveBeenCalled();
      expect(timings).toEqual([]);
    } finally {
      process.exitCode = previous;
      stderr.mockRestore();
      await runner.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
