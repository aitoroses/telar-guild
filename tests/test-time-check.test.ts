import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkTestTime,
  scanTestFile,
  type TestTimeBaselineEntry,
} from "../lint/check-test-time.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

// String-assembly helpers so synthetic test fixtures do not trigger self-matches in this file.
const SET_TIMEOUT = ["set", "Timeout"].join("");
const SET_INTERVAL = ["set", "Interval"].join("");
const TIMERS_MOD = ["ti", "mers"].join("");
const NODE_TIMERS_MOD = ["node:", TIMERS_MOD].join("");
const TIMERS_PROMISES = [TIMERS_MOD, "promises"].join("/");
const NODE_TIMERS_PROMISES = ["node:", TIMERS_PROMISES].join("");
const ATOMICS_WAIT = ["Atomics", "wait"].join(".");
const ATOMICS_WAIT_ASYNC = ["Atomics", "waitAsync"].join(".");
const EFFECT_SLEEP = ["Effect", "sleep"].join(".");
const CLOCK_SLEEP = ["Clock", "sleep"].join(".");
const PERF_NOW = ["performance", "now"].join(".");
const PROC_HRTIME = ["process", "hrtime"].join(".");
const DATE_NOW = ["Date", "now"].join(".");
const SH_SLEEP = ["sl", "eep"].join("");
const SHEBANG_SH = ["#", "!/bin/sh"].join("");
const SHEBANG_BASH = ["#", "!/bin/bash"].join("");

function writeRepoFile(dir: string, rel: string, content: string): void {
  const full = path.join(dir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, "utf8");
}

function withTempGitRepo(
  run: (dir: string, git: (args: readonly string[]) => string) => void,
): void {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "guild-test-time-check-"));
  try {
    const git = (args: readonly string[]): string =>
      execFileSync("git", [...args], {
        cwd: dir,
        encoding: "utf8",
        stdio: "pipe",
        env: {
          ...process.env,
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        },
      });
    git(["init", "-q", "-b", "main"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    git(["config", "commit.gpgSign", "false"]);
    run(dir, git);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("lint/check-test-time", () => {
  it("passes on the committed repository baseline without git base", () => {
    expect(checkTestTime({ rootDir: ROOT, base: "" })).toEqual([]);
  });

  it("passes on the committed repository against merge-base", () => {
    expect(checkTestTime({ rootDir: ROOT })).toEqual([]);
  });

  it("exits 0 via CLI --check", () => {
    const ok = execFileSync(process.execPath, ["lint/check-test-time.ts", "--check"], {
      cwd: ROOT,
      encoding: "utf8",
    });
    expect(ok.trim()).toBe("check-test-time: ok");
  });

  it("exits 2 on invalid CLI usage", () => {
    let exitCode = 0;
    try {
      execFileSync(process.execPath, ["lint/check-test-time.ts"], {
        cwd: ROOT,
        encoding: "utf8",
        stdio: "pipe",
      });
    } catch (err: unknown) {
      if (
        typeof err === "object" &&
        err !== null &&
        "status" in err &&
        typeof err.status === "number"
      ) {
        exitCode = err.status;
      }
    }
    expect(exitCode).toBe(2);
  });

  describe("real-time-wait detection", () => {
    it("detects direct and globalThis/window timer calls and names deterministic helpers", () => {
      const src = [
        'it("timers", async () => {',
        `  await new Promise((r) => ${SET_TIMEOUT}(r, 50));`,
        `  const id = ${SET_INTERVAL}(() => {}, 100);`,
        `  globalThis.${SET_TIMEOUT}(() => {}, 10);`,
        `  window.${SET_INTERVAL}(() => {}, 20);`,
        "  clearInterval(id);",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.kind, h.rule])).toEqual([
        [2, "real-time-wait", "set-timeout"],
        [3, "real-time-wait", "set-interval"],
        [4, "real-time-wait", "set-timeout"],
        [5, "real-time-wait", "set-interval"],
      ]);
      for (const h of hits) {
        expect(h.helper).toContain("vi.useFakeTimers()");
        expect(h.helper).toContain("vi.advanceTimersByTime()");
      }
    });

    it("detects timers/promises static, dynamic, and require imports", () => {
      const src = [
        `import { delay } from "${TIMERS_PROMISES}";`,
        `import * as tp from "${NODE_TIMERS_PROMISES}";`,
        'it("dynamic", async () => {',
        `  await import("${NODE_TIMERS_PROMISES}");`,
        `  const r = require("${TIMERS_PROMISES}");`,
        "  void delay; void tp; void r;",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.rule])).toEqual([
        [1, "timers-promises"],
        [2, "timers-promises"],
        [4, "timers-promises"],
        [5, "timers-promises"],
      ]);
      expect(hits[0]?.helper).toContain("vi.useFakeTimers()");
    });

    it("detects aliased and namespace node:timers callback timer bindings", () => {
      const src = [
        `import { ${SET_TIMEOUT} as delay, ${SET_INTERVAL} as tick } from "${NODE_TIMERS_MOD}";`,
        `import * as timerMod from "${TIMERS_MOD}";`,
        'it("aliased callback timers", async () => {',
        "  await new Promise<void>((resolve) => delay(resolve, 10));",
        "  const id = tick(() => {}, 10);",
        `  timerMod.${SET_TIMEOUT}(() => {}, 10);`,
        `  const { ${SET_TIMEOUT}: reqDelay } = require("${NODE_TIMERS_MOD}");`,
        "  reqDelay(() => {}, 10);",
        `  const { ${SET_TIMEOUT}: globDelay } = globalThis;`,
        "  globDelay(() => {}, 10);",
        "  clearInterval(id);",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.kind, h.rule])).toEqual([
        [4, "real-time-wait", "set-timeout"],
        [5, "real-time-wait", "set-interval"],
        [6, "real-time-wait", "set-timeout"],
        [8, "real-time-wait", "set-timeout"],
        [10, "real-time-wait", "set-timeout"],
      ]);
      for (const h of hits) {
        expect(h.helper).toContain("vi.useFakeTimers()");
      }
    });

    it("ignores lexically shadowed timer aliases in parameters and locals while flagging unshadowed calls", () => {
      const src = [
        `import { ${SET_TIMEOUT} as delay } from "${NODE_TIMERS_MOD}";`,
        "function returnImmediately(delay: number) {",
        "  return delay + 1;",
        "}",
        "const arrowInc = (delay: number) => delay + 1;",
        "const bareInc = delay => delay + 1;",
        "const objInc = ({ delay }: { delay: number }) => delay + 1;",
        'it("local shadow", () => {',
        "  const delay = 5;",
        "  expect(returnImmediately(delay) + arrowInc(delay) + bareInc(delay) + objInc({ delay })).toBe(24);",
        "});",
        'it("unshadowed alias call", async () => {',
        "  await new Promise<void>((resolve) => delay(resolve, 10));",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/shadowed-alias.test.ts", src);
      expect(hits.map((h) => [h.line, h.scope, h.kind, h.rule])).toEqual([
        [13, 'it("unshadowed alias call")', "real-time-wait", "set-timeout"],
      ]);
    });

    it("exempts timers driven by vi.useFakeTimers within the same scope and rejects un-driven or out-of-window timers", () => {
      const cleanSrc = [
        'it("fake sync timer", () => {',
        "  vi.useFakeTimers();",
        "  try {",
        "    let ran = false;",
        `    ${SET_TIMEOUT}(() => { ran = true; }, 10);`,
        "    vi.advanceTimersByTime(10);",
        "    expect(ran).toBe(true);",
        "  } finally {",
        "    vi.useRealTimers();",
        "  }",
        "});",
        'it("fake async timer", async () => {',
        "  vi.useFakeTimers();",
        "  try {",
        `    const p = new Promise<void>((r) => ${SET_TIMEOUT}(r, 10));`,
        "    await vi.advanceTimersByTimeAsync(10);",
        "    await p;",
        "  } finally {",
        "    vi.useRealTimers();",
        "  }",
        "});",
      ].join("\n");
      expect(scanTestFile("tests/fake-timers.test.ts", cleanSrc)).toEqual([]);

      const badSrc = [
        `import { ${SET_TIMEOUT} as importedDelay } from "${NODE_TIMERS_MOD}";`,
        'it("before fake", () => {',
        `  ${SET_TIMEOUT}(() => {}, 10);`,
        "  vi.useFakeTimers();",
        "  vi.advanceTimersByTime(10);",
        "  vi.useRealTimers();",
        "});",
        'it("after real", () => {',
        "  vi.useFakeTimers();",
        "  vi.advanceTimersByTime(10);",
        "  vi.useRealTimers();",
        `  ${SET_TIMEOUT}(() => {}, 10);`,
        "});",
        'it("undriven fake", () => {',
        "  vi.useFakeTimers();",
        `  ${SET_TIMEOUT}(() => {}, 10);`,
        "  vi.useRealTimers();",
        "});",
        'it("real-advancing fake", () => {',
        "  vi.useFakeTimers({ shouldAdvanceTime: true });",
        `  ${SET_TIMEOUT}(() => {}, 10);`,
        "  vi.advanceTimersByTime(10);",
        "  vi.useRealTimers();",
        "});",
        'it("imported binding ignores fake", () => {',
        "  vi.useFakeTimers();",
        "  importedDelay(() => {}, 10);",
        "  vi.advanceTimersByTime(10);",
        "  vi.useRealTimers();",
        "});",
        'it("other scope after fake", () => {',
        `  ${SET_TIMEOUT}(() => {}, 10);`,
        "});",
      ].join("\n");
      const badHits = scanTestFile("tests/fake-timers-bad.test.ts", badSrc);
      expect(badHits.map((h) => [h.line, h.scope, h.rule])).toEqual([
        [3, 'it("before fake")', "set-timeout"],
        [12, 'it("after real")', "set-timeout"],
        [16, 'it("undriven fake")', "set-timeout"],
        [21, 'it("real-advancing fake")', "set-timeout"],
        [27, 'it("imported binding ignores fake")', "set-timeout"],
        [32, 'it("other scope after fake")', "set-timeout"],
      ]);
    });

    it("rejects conditional vi.useFakeTimers setup or conditional timer drivers", () => {
      const condSrc = [
        'it("conditional braceless setup", async () => {',
        '  if (process.env.FAKE_CLOCK === "1") vi.useFakeTimers();',
        `  const waited = new Promise((resolve) => ${SET_TIMEOUT}(resolve, 10));`,
        '  if (process.env.FAKE_CLOCK === "1") vi.runAllTimers();',
        "  await waited;",
        "});",
        'it("conditional braced setup", async () => {',
        '  if (process.env.FAKE_CLOCK === "1") {',
        "    vi.useFakeTimers();",
        "  }",
        `  const waited = new Promise((resolve) => ${SET_TIMEOUT}(resolve, 10));`,
        "  vi.runAllTimers();",
        "  await waited;",
        "});",
        'it("conditional driver", async () => {',
        "  vi.useFakeTimers();",
        `  const waited = new Promise((resolve) => ${SET_TIMEOUT}(resolve, 10));`,
        '  if (process.env.FAKE_CLOCK === "1") {',
        "    vi.runAllTimers();",
        "  }",
        "  await waited;",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/conditional-fake.test.ts", condSrc);
      expect(hits.map((h) => [h.line, h.scope, h.kind, h.rule])).toEqual([
        [3, 'it("conditional braceless setup")', "real-time-wait", "set-timeout"],
        [11, 'it("conditional braced setup")', "real-time-wait", "set-timeout"],
        [17, 'it("conditional driver")', "real-time-wait", "set-timeout"],
      ]);
    });

    it("detects Atomics.wait, Atomics.waitAsync, Effect.sleep, and Clock.sleep", () => {
      const src = [
        'it("waits", () => {',
        `  ${ATOMICS_WAIT}(arr, 0, 0, 100);`,
        `  ${ATOMICS_WAIT_ASYNC}(arr, 0, 0, 100);`,
        `  ${EFFECT_SLEEP}("100 millis");`,
        `  ${CLOCK_SLEEP}("100 millis");`,
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.rule])).toEqual([
        [2, "atomics-wait"],
        [3, "atomics-wait"],
        [4, "effect-sleep"],
        [5, "effect-sleep"],
      ]);
      expect(hits[0]?.helper).toContain("file-barrier");
      expect(hits[2]?.helper).toContain("TestClock.adjust");
    });

    it("detects embedded timers inside script and fixture strings", () => {
      const src = [
        'it("embedded", () => {',
        `  const sh = \`${SHEBANG_SH}`,
        `exec node -e "${SET_TIMEOUT}(() => {}, 5000);"`,
        "`;",
        `  const js = \`it("x", async () => { await new Promise((r) => ${SET_TIMEOUT}(r, \${ms})); });\`;`,
        `  const iv = "const t = ${SET_INTERVAL}(() => {}, 250);";`,
        "  void sh; void js; void iv;",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.rule])).toEqual([
        [3, "embedded-timer"],
        [5, "embedded-timer"],
        [6, "embedded-timer"],
      ]);
    });

    it("detects shell sleep in scripts/test-*.sh and embedded shell fixture strings", () => {
      const shSrc = [
        SHEBANG_SH,
        "# comment: " + SH_SLEEP + " 10",
        'echo "do not ' + SH_SLEEP + ' here"',
        `${SH_SLEEP} 1`,
        `FOO=1 exec /bin/${SH_SLEEP} 2`,
        `true && ${SH_SLEEP} 0.5`,
        `out=$(${SH_SLEEP} 1)`,
        "cat <<'EOF'",
        `${SH_SLEEP} 1`,
        "EOF",
        "cat <<'EOF'",
        SHEBANG_SH,
        `${SH_SLEEP} 2`,
        "EOF",
      ].join("\n");
      const shHits = scanTestFile("scripts/test-sample.sh", shSrc);
      expect(shHits.map((h) => [h.line, h.rule])).toEqual([
        [4, "shell-sleep"],
        [5, "shell-sleep"],
        [6, "shell-sleep"],
        [7, "shell-sleep"],
        [13, "shell-sleep"],
      ]);
      expect(shHits[0]?.helper).toContain("file-barrier");

      const tsSrc = [
        `const FAKE_BIN = \`${SHEBANG_BASH}`,
        `  ${SH_SLEEP} "\${DELAY:-0}"`,
        "`;",
      ].join("\n");
      const tsHits = scanTestFile("modules/primitives/tests/sample.test.ts", tsSrc);
      expect(tsHits.map((h) => [h.line, h.scope, h.rule])).toEqual([
        [2, "const FAKE_BIN", "shell-sleep"],
      ]);
    });
  });

  describe("elapsed-time-assertion detection", () => {
    it("detects performance.now(), process.hrtime(), and hrtime.bigint()", () => {
      const src = [
        'it("high-res", () => {',
        `  const a = ${PERF_NOW}();`,
        `  const b = globalThis.${PERF_NOW}();`,
        `  const c = ${PROC_HRTIME}();`,
        `  const d = ${PROC_HRTIME}.bigint();`,
        "  void a; void b; void c; void d;",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.kind, h.rule])).toEqual([
        [2, "elapsed-time-assertion", "performance-now"],
        [3, "elapsed-time-assertion", "performance-now"],
        [4, "elapsed-time-assertion", "process-hrtime"],
        [5, "elapsed-time-assertion", "process-hrtime"],
      ]);
      expect(hits[0]?.helper).toContain("nowMs");
      expect(hits[2]?.helper).toContain("vi.useFakeTimers()");
    });

    it("detects Date.now() / new Date().getTime() elapsed subtractions and expect numeric matchers", () => {
      const src = [
        'it("elapsed", () => {',
        `  const startedAt = ${DATE_NOW}();`,
        `  const elapsedMs = ${DATE_NOW}() - startedAt;`,
        "  expect(elapsedMs).toBeGreaterThanOrEqual(100);",
        '  expect(elapsedMs, "budget").toBeLessThan(500);',
        "  expect(elapsedMs).toBeCloseTo(200);",
        "  expect(elapsedMs).not.toBeGreaterThan(1000);",
        "  const t0 = new Date();",
        "  const dt = new Date().getTime() - t0.getTime();",
        "  expect(dt).toBeLessThanOrEqual(250);",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.rule])).toEqual([
        [3, "date-elapsed"],
        [4, "expect-elapsed"],
        [5, "expect-elapsed"],
        [6, "expect-elapsed"],
        [7, "expect-elapsed"],
        [9, "date-elapsed"],
        [10, "expect-elapsed"],
      ]);
    });

    it("tracks reassigned and derived elapsed variables without leaking across test scopes", () => {
      const src = [
        'it("first", () => {',
        `  const t0 = ${DATE_NOW}();`,
        "  let elapsed = 0;",
        `  elapsed = ${DATE_NOW}() - t0;`,
        "  const seconds = elapsed / 1000;",
        "  expect(seconds).toBeLessThan(2);",
        "});",
        'it("second", () => {',
        "  const elapsed = 42;",
        "  expect(elapsed).toBeLessThan(100);",
        "});",
      ].join("\n");
      const hits = scanTestFile("tests/sample.test.ts", src);
      expect(hits.map((h) => [h.line, h.scope, h.rule])).toEqual([
        [4, 'it("first")', "date-elapsed"],
        [6, 'it("first")', "expect-elapsed"],
      ]);
    });

    it("detects Date.now deadline comparisons while leaving calendar date comparisons unaffected", () => {
      const badSrc = [
        'it("deadlines", () => {',
        `  const start = ${DATE_NOW}();`,
        `  expect(${DATE_NOW}() <= start + 10).toBe(true);`,
        `  expect(start + 10 >= ${DATE_NOW}()).toBe(true);`,
        `  const deadline = ${DATE_NOW}() + 25;`,
        `  expect(${DATE_NOW}() < deadline).toBe(true);`,
        `  if (${DATE_NOW}() > start + 100) throw new Error("slow");`,
        "  const t0 = new Date();",
        "  expect(new Date().getTime() <= t0.getTime() + 10).toBe(true);",
        "});",
      ].join("\n");
      const badHits = scanTestFile("tests/deadlines.test.ts", badSrc);
      expect(badHits.map((h) => [h.line, h.kind, h.rule])).toEqual([
        [3, "elapsed-time-assertion", "date-elapsed"],
        [4, "elapsed-time-assertion", "date-elapsed"],
        [6, "elapsed-time-assertion", "date-elapsed"],
        [7, "elapsed-time-assertion", "date-elapsed"],
        [9, "elapsed-time-assertion", "date-elapsed"],
      ]);
      for (const h of badHits) {
        expect(h.helper).toContain("nowMs");
      }

      const calendarSrc = [
        'it("calendar comparisons", () => {',
        '  const a = new Date("2026-01-01");',
        '  const b = new Date("2026-01-02");',
        "  expect(a <= b).toBe(true);",
        "  const t1 = new Date(1796155183598).getTime();",
        "  const t2 = new Date(1796155195000).getTime();",
        "  expect(t1 < t2).toBe(true);",
        "  const now = new Date();",
        "  expect(now.getUTCFullYear() >= 2026).toBe(true);",
        "  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());",
        "  expect(t2 >= dayStart).toBe(true);",
        "  const releaseAt = Date.UTC(2035, 0, 1);",
        "  const oneDayMs = 86400000;",
        `  expect(${DATE_NOW}() <= releaseAt + oneDayMs).toBe(true);`,
        `  const yesterday = ${DATE_NOW}() - oneDayMs;`,
        "  void yesterday;",
        "});",
      ].join("\n");
      expect(scanTestFile("tests/calendar.test.ts", calendarSrc)).toEqual([]);
    });
  });

  describe("non-offenders", () => {
    it("ignores comments, prose strings, regexes, calendar Date usage, and deterministic helpers", () => {
      const src = [
        `// ${SET_TIMEOUT}(() => {}, 100); ${PERF_NOW}();`,
        `/* ${PROC_HRTIME}(); ${DATE_NOW}() - startedAt; ${SH_SLEEP} 5 */`,
        'it("clean", () => {',
        `  const prose1 = "Avoid ${SET_TIMEOUT}() and ${PERF_NOW}() in tests";`,
        `  const prose2 = "Replace ${SET_TIMEOUT}(fn, ms) with vi.useFakeTimers()";`,
        `  const re = /${SET_TIMEOUT}|${PERF_NOW}/;`,
        "  const now = new Date();",
        "  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());",
        "  const fixed = new Date(1796155183598).toISOString();",
        "  const iso = new Date().toISOString();",
        "  const fixedDiff = new Date(1796155183598).getTime() - 1000;",
        "  const count = 5;",
        "  expect(count).toBeLessThan(10);",
        "  expect(fixedDiff).toBeGreaterThan(0);",
        "  vi.useFakeTimers();",
        "  vi.advanceTimersByTime(1000);",
        "  vi.setSystemTime(dayStart);",
        "  void prose1; void prose2; void re; void fixed; void iso;",
        "});",
      ].join("\n");
      expect(scanTestFile("tests/clean.test.ts", src)).toEqual([]);
    });

    it("does not scan production runtime code outside test directories and scripts/test-*.sh", () => {
      withTempGitRepo((dir) => {
        writeRepoFile(dir, "lint/test-time-baseline.json", "[]\n");
        writeRepoFile(
          dir,
          "modules/world/lib/runtime.ts",
          `export const f = () => ${SET_TIMEOUT}(() => {}, 10);\n`,
        );
        writeRepoFile(dir, "scripts/helper.sh", `${SHEBANG_SH}\n${SH_SLEEP} 1\n`);
        expect(checkTestTime({ rootDir: dir, base: "" })).toEqual([]);
      });
    });
  });

  describe("baseline validation, monotonicity, ratchet, and touched-scope enforcement", () => {
    it("rejects malformed, unsorted, duplicate, and unknown-key baselines and invalid base refs", () => {
      withTempGitRepo((dir) => {
        expect(checkTestTime({ rootDir: dir, base: "" })[0]?.message).toContain(
          "Missing or unreadable",
        );
        expect(checkTestTime({ rootDir: dir, baseline: {}, base: "" })[0]?.message).toContain(
          "JSON array",
        );
        const badEntries = [
          {
            file: "tests/b.test.ts",
            scope: 'it("b")',
            kind: "real-time-wait",
            rule: "set-timeout",
            snippet: "x",
            count: 1,
            extra: true,
          },
          {
            file: "tests/a.test.ts",
            scope: 'it("a")',
            kind: "real-time-wait",
            rule: "set-timeout",
            snippet: "x",
            count: 1,
          },
          {
            file: "tests/a.test.ts",
            scope: 'it("a")',
            kind: "real-time-wait",
            rule: "set-timeout",
            snippet: "x",
            count: 1,
          },
        ];
        const msgs = checkTestTime({ rootDir: dir, baseline: badEntries, base: "" }).map(
          (f) => f.message,
        );
        expect(msgs.some((m) => m.includes("unknown keys"))).toBe(true);
        expect(msgs.some((m) => m.includes("sorted"))).toBe(true);
        expect(msgs.some((m) => m.includes("duplicates"))).toBe(true);

        writeRepoFile(dir, "lint/test-time-baseline.json", "[]\n");
        const invalidBase = checkTestTime({ rootDir: dir, base: "nonexistent-ref-123" });
        expect(invalidBase[0]?.message).toContain("Invalid TEST_TIME_BASE");
      });
    });

    it("enforces unlisted failure, monotonicity, stale-entry ratchet, and shrinking success", () => {
      withTempGitRepo((dir, git) => {
        const waitLine = `  await new Promise((r) => ${SET_TIMEOUT}(r, 10));`;
        const testSrc = [
          'import { it } from "vitest";',
          'it("legacy", async () => {',
          waitLine,
          waitLine,
          "});",
          "",
        ].join("\n");
        const baseEntry: TestTimeBaselineEntry = {
          file: "tests/legacy.test.ts",
          scope: 'it("legacy")',
          kind: "real-time-wait",
          rule: "set-timeout",
          snippet: waitLine.trim(),
          count: 2,
        };
        const baseEntries: readonly TestTimeBaselineEntry[] = [baseEntry];
        writeRepoFile(dir, "tests/legacy.test.ts", testSrc);
        writeRepoFile(
          dir,
          "lint/test-time-baseline.json",
          `${JSON.stringify(baseEntries, null, 2)}\n`,
        );
        git(["add", "."]);
        git(["commit", "-q", "-m", "base"]);
        const baseSha = git(["rev-parse", "HEAD"]).trim();

        // Clean against base when untouched
        expect(checkTestTime({ rootDir: dir, base: baseSha })).toEqual([]);

        // Unlisted finding fails and names helper
        writeRepoFile(dir, "tests/new.test.ts", `it("new", () => { ${PERF_NOW}(); });\n`);
        const unlisted = checkTestTime({ rootDir: dir, base: baseSha });
        expect(
          unlisted.some(
            (f) =>
              f.file === "tests/new.test.ts" &&
              f.rule === "performance-now" &&
              f.message.includes("nowMs"),
          ),
        ).toBe(true);

        // Monotonicity: adding new baseline entry or increasing count against base fails
        const grown: readonly TestTimeBaselineEntry[] = [
          { ...baseEntry, count: 3 },
          {
            file: "tests/new.test.ts",
            scope: 'it("new")',
            kind: "elapsed-time-assertion",
            rule: "performance-now",
            snippet: `it("new", () => { ${PERF_NOW}(); });`,
            count: 1,
          },
        ];
        const monoFindings = checkTestTime({ rootDir: dir, baseline: grown, base: baseSha });
        expect(
          monoFindings.some(
            (f) =>
              f.file === "lint/test-time-baseline.json" && f.message.includes("cannot add entry"),
          ),
        ).toBe(true);
        expect(
          monoFindings.some(
            (f) =>
              f.file === "lint/test-time-baseline.json" && f.message.includes("count increased"),
          ),
        ).toBe(true);
        fs.rmSync(path.join(dir, "tests/new.test.ts"));

        // Stale count ratchet: removing one of two waits without lowering count fails
        writeRepoFile(
          dir,
          "tests/legacy.test.ts",
          ['import { it } from "vitest";', 'it("legacy", async () => {', waitLine, "});", ""].join(
            "\n",
          ),
        );
        const staleCount = checkTestTime({ rootDir: dir, base: "" });
        expect(
          staleCount.some(
            (f) =>
              f.file === "lint/test-time-baseline.json" &&
              f.message.includes("Stale baseline count"),
          ),
        ).toBe(true);

        // Stale entry ratchet: removing all waits without removing entry fails
        writeRepoFile(
          dir,
          "tests/legacy.test.ts",
          'import { it } from "vitest";\nit("legacy", () => {});\n',
        );
        const staleEntry = checkTestTime({ rootDir: dir, base: baseSha });
        expect(
          staleEntry.some(
            (f) =>
              f.file === "lint/test-time-baseline.json" &&
              f.message.includes("Stale baseline entry"),
          ),
        ).toBe(true);

        // Shrinking baseline alongside migrating the test passes cleanly
        writeRepoFile(dir, "lint/test-time-baseline.json", "[]\n");
        expect(checkTestTime({ rootDir: dir, base: baseSha })).toEqual([]);
      });
    });

    it("passes when unrelated tests or lines outside a baselined block change, and fails when the enclosing block is touched", () => {
      withTempGitRepo((dir, git) => {
        const waitLine = `  await new Promise((r) => ${SET_TIMEOUT}(r, 10));`;
        const helperLine = `  ${SH_SLEEP} 1`;
        const baseLines = [
          'import { describe, expect, it } from "vitest";',
          "",
          `const FAKE = \`${SHEBANG_SH}`,
          helperLine,
          "`;",
          "// line right after helper",
          "",
          'describe("suite", () => {',
          '  it("unrelated above", () => {',
          "    expect(1).toBe(1);",
          "  });",
          "",
          '  it("baselined test", async () => {',
          "    const keep = 1;",
          waitLine,
          "    expect(keep).toBe(1);",
          "  });",
          "",
          '  it("unrelated below", () => {',
          "    expect(2).toBe(2);",
          "  });",
          "});",
          "",
        ];
        const baseline: readonly TestTimeBaselineEntry[] = [
          {
            file: "tests/mixed.test.ts",
            scope: "const FAKE",
            kind: "real-time-wait",
            rule: "shell-sleep",
            snippet: helperLine.trim(),
            count: 1,
          },
          {
            file: "tests/mixed.test.ts",
            scope: 'it("baselined test")',
            kind: "real-time-wait",
            rule: "set-timeout",
            snippet: waitLine.trim(),
            count: 1,
          },
        ];
        writeRepoFile(dir, "tests/mixed.test.ts", baseLines.join("\n"));
        writeRepoFile(
          dir,
          "lint/test-time-baseline.json",
          `${JSON.stringify(baseline, null, 2)}\n`,
        );
        git(["add", "."]);
        git(["commit", "-q", "-m", "base"]);
        const baseSha = git(["rev-parse", "HEAD"]).trim();

        // 1. Shift line numbers by adding lines in unrelated tests and deleting the comment right after const FAKE -> PASSES
        const shifted = baseLines
          .filter((l) => l !== "// line right after helper")
          .flatMap((l) =>
            l === "    expect(1).toBe(1);"
              ? ["    const added = 1;", "    expect(added).toBe(1);"]
              : l === "    expect(2).toBe(2);"
                ? ["    expect(2).toBe(2);", "    expect(3).toBe(3);"]
                : [l],
          );
        writeRepoFile(dir, "tests/mixed.test.ts", shifted.join("\n"));
        expect(checkTestTime({ rootDir: dir, base: baseSha })).toEqual([]);

        // 2. Touch an unrelated line INSIDE the baselined it(...) block -> FAILS naming helper
        const touchedTest = baseLines.map((l) =>
          l === "    const keep = 1;" ? "    const keep = 2;" : l,
        );
        writeRepoFile(dir, "tests/mixed.test.ts", touchedTest.join("\n"));
        const testFindings = checkTestTime({ rootDir: dir, base: baseSha });
        expect(testFindings).toHaveLength(1);
        expect(testFindings[0]?.scope).toBe('it("baselined test")');
        expect(testFindings[0]?.message).toContain("touched scope");
        expect(testFindings[0]?.message).toContain("vi.useFakeTimers()");
        expect(testFindings[0]?.message).toContain("lint/test-time-baseline.json");

        // 3. Delete a line INSIDE the baselined it(...) block -> FAILS
        const deletedInside = baseLines.filter((l) => l !== "    expect(keep).toBe(1);");
        writeRepoFile(dir, "tests/mixed.test.ts", deletedInside.join("\n"));
        const delFindings = checkTestTime({ rootDir: dir, base: baseSha });
        expect(delFindings).toHaveLength(1);
        expect(delFindings[0]?.scope).toBe('it("baselined test")');

        // 4. Touch the baselined top-level const FAKE helper block -> FAILS
        const touchedHelper = baseLines.map((l) =>
          l === `const FAKE = \`${SHEBANG_SH}` ? `const FAKE = \`${SHEBANG_SH}\nset -eu` : l,
        );
        writeRepoFile(dir, "tests/mixed.test.ts", touchedHelper.join("\n"));
        const helperFindings = checkTestTime({ rootDir: dir, base: baseSha });
        expect(helperFindings).toHaveLength(1);
        expect(helperFindings[0]?.scope).toBe("const FAKE");
        expect(helperFindings[0]?.message).toContain("file-barrier");
      });
    });
  });
});
