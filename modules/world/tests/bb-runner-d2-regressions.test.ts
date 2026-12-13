import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  PowerError,
  RunnerError,
  fakeFiles,
  fakeRead,
  type WorldFilesPower,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  TELAR_SHOW_GRANT,
  TELAR_SHOW_TIMEOUT_MS,
  attachSeatShow,
  bbRunner,
  readSeatShowText,
} from "../index.ts";
import { processResult, timedResult } from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: D2 regressions, cache files, and seat show", () => {
  it("deduplicates an unchanged poll error after cooldown expiry and records new failure evidence", () => {
    // An unchanged poll error after the cooldown expires must not renew failedAccounts; new failure evidence does.
    let errHolder: Record<string, string> = {
      runner: "bb",
      thread: "thread-err",
      account: "claude-1",
      routedAccount: "claude-1",
      provider: "acp-claude-1",
    };
    const mergeErr = (next: Readonly<Record<string, string | undefined>> | undefined) => {
      if (next === undefined) return;
      for (const [k, v] of Object.entries(next)) {
        if (typeof v === "string" && v.length > 0) errHolder[k] = v;
      }
    };
    const pollErrAt = (atIso: string, updatedAt: number, logCallsOut: WorldProcessRequest[]) =>
      bbRunner.poll(
        { ref: "thread-err", options: { project: "p1", failoverCooldownMs: 60_000 } },
        {
          roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
          read: fakeRead({
            seats: [
              {
                id: "s-err",
                role: "builder",
                phase: "active",
                binding: { kind: "all" },
                eligibleFor: [],
                labels: {},
                holder: errHolder,
              },
            ],
          }),
          files: fakeFiles(),
          network() {
            throw new Error("no network");
          },
          process(req) {
            const [g, s] = req.args ?? [];
            if (g === "thread" && s === "show") {
              return timedResult(
                atIso,
                0,
                JSON.stringify({
                  thread: {
                    id: "thread-err",
                    status: "error",
                    providerId: "acp-claude-1",
                    archivedAt: null,
                    deletedAt: null,
                    updatedAt,
                    error: "HTTP 429 quota exhausted",
                  },
                }),
              );
            }
            if (g === "thread" && s === "log") {
              logCallsOut.push(req);
              return timedResult(atIso, 0, "[]");
            }
            return timedResult(atIso, 0, "{}");
          },
        },
      );

    const logCalls1: WorldProcessRequest[] = [];
    const p1 = pollErrAt("2026-12-01T10:00:00.000Z", 1796119200000, logCalls1);
    expect(p1.holder?.["failedAccounts"]).toBe(
      JSON.stringify({ "claude-1": "2026-12-01T10:01:00.000Z" }),
    );
    expect(p1.holder?.["pollFailedEvidence"]).toBe("thread-err|1796119200000|-1");
    mergeErr(p1.holder);

    // 5 minutes later (AFTER cooldown expired!), same unchanged updatedAt=1796119200000 -> must NOT renew cooldown or call log.
    const logCalls2: WorldProcessRequest[] = [];
    const p2 = pollErrAt("2026-12-01T10:05:00.000Z", 1796119200000, logCalls2);
    expect(p2.holder).toBeUndefined();
    expect(logCalls2).toHaveLength(0);

    // New failure evidence (updatedAt advanced) -> DOES record a fresh cooldown.
    const logCalls3: WorldProcessRequest[] = [];
    const p3 = pollErrAt("2026-12-01T10:06:00.000Z", 1796119560000, logCalls3);
    expect(p3.holder?.["failedAccounts"]).toBe(
      JSON.stringify({ "claude-1": "2026-12-01T10:07:00.000Z" }),
    );
    expect(p3.holder?.["pollFailedEvidence"]).toBe("thread-err|1796119560000|-1");
  });

  it("materializes workspaceCacheFiles idempotently via powers.files with {{cache}} expansion, TOML/JSON control-char escaping, and unquoted control-char refusal", () => {
    const backing = fakeFiles({ roots: { workspaces: {}, cache: {} } });
    const writes: Array<{
      readonly root: string;
      readonly path: string;
      readonly content: string;
    }> = [];
    const trackedFiles: WorldFilesPower = {
      ...backing,
      write: (root, filePath, content) => {
        writes.push({ root, path: filePath, content });
        backing.write(root, filePath, content);
      },
    };

    const defaultFiles = [
      {
        path: ".cargo/config.toml",
        content: '[build]\ntarget-dir = "{{cache}}/cargo-target"\n',
      },
      {
        path: ".tool-cache.json",
        content: '{"cacheDir":"{{cache}}/tool-store"}\n',
      },
    ];

    const makePowers = (
      cacheRoot: string,
      files: readonly { readonly path: string; readonly content: string }[] = defaultFiles,
    ): WorldPowers => ({
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
        cache: cacheRoot,
      },
      read: fakeRead({
        rules: {
          areas: ["core"],
          projects: {
            telar: {
              area: "core",
              repos: [
                {
                  id: "telar",
                  remote: "git@github.com:acme/telar.git",
                  defaultBranch: "main",
                  workspaceCacheFiles: files,
                },
              ],
            },
          },
        },
      }),
      files: trackedFiles,
      network() {
        throw new Error("no network");
      },
      process(req: WorldProcessRequest): WorldProcessResult {
        const at = "2026-12-01T14:00:00.000Z";
        if (req.executable === "git") {
          const args = req.args ?? [];
          const stdout = args.includes("check-ref-format")
            ? `${args.at(-1) ?? ""}\n`
            : args.includes("hash-object")
              ? "0123456789abcdef0123456789abcdef01234567\n"
              : "";
          return { exitCode: 0, stdout, stderr: "", startedAt: at, endedAt: at };
        }
        if (req.executable === "test") {
          return { exitCode: 1, stdout: "", stderr: "", startedAt: at, endedAt: at };
        }
        const [g, s] = req.args ?? [];
        if (g === "thread" && s === "spawn") {
          return {
            exitCode: 0,
            stdout: '{"thread":{"id":"thread-cache-1"}}',
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        return { exitCode: 0, stdout: "{}", stderr: "", startedAt: at, endedAt: at };
      },
    });

    const seat1 = {
      installation: "acme",
      seat: "s-builder-1",
      role: "builder",
      binding: { kind: "field" as const, field: "project", value: "telar" },
    };
    bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: seat1,
        prompt: "Build feature",
        options: { project: "p1" },
      },
      makePowers("/r/cache"),
    );

    expect(writes).toEqual([
      {
        root: "workspaces",
        path: ".cargo/config.toml",
        content: '[build]\ntarget-dir = "/r/cache/telar/cargo-target"\n',
      },
      {
        root: "workspaces",
        path: ".tool-cache.json",
        content: '{"cacheDir":"/r/cache/telar/tool-store"}\n',
      },
    ]);
    expect(backing.read("workspaces", ".cargo/config.toml")).toBe(
      '[build]\ntarget-dir = "/r/cache/telar/cargo-target"\n',
    );
    expect(backing.read("workspaces", ".tool-cache.json")).toBe(
      '{"cacheDir":"/r/cache/telar/tool-store"}\n',
    );

    // Second wake for another seat in the same project performs zero redundant writes
    const seat2 = {
      installation: "acme",
      seat: "s-builder-2",
      role: "builder",
      binding: { kind: "field" as const, field: "project", value: "telar" },
    };
    bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: seat2,
        prompt: "Build second feature",
        options: { project: "p1" },
      },
      makePowers("/r/cache"),
    );
    expect(writes).toHaveLength(2);

    // Cache root containing \n, \t, ", \, and control chars renders valid JSON and TOML basic strings
    const trickyRoot = '/r/cache\nline2\t"quoted"\\slash\u0001';
    bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: seat2,
        prompt: "Build third feature",
        options: { project: "p1" },
      },
      makePowers(trickyRoot),
    );
    expect(writes).toHaveLength(4);
    const renderedJson = backing.read("workspaces", ".tool-cache.json");
    expect(renderedJson).toBeDefined();
    expect(JSON.parse(renderedJson ?? "")).toEqual({
      cacheDir: `${trickyRoot}/telar/tool-store`,
    });

    const renderedToml = backing.read("workspaces", ".cargo/config.toml");
    expect(renderedToml).toBe(
      `[build]\ntarget-dir = "${JSON.stringify(`${trickyRoot}/telar`).slice(1, -1)}/cargo-target"\n`,
    );
    const parsedToml = spawnSync(
      "python3",
      ["-I", "-c", "import json, sys, tomllib; print(json.dumps(tomllib.load(sys.stdin.buffer)))"],
      { input: renderedToml ?? "", encoding: "utf8" },
    );
    expect(parsedToml.status, parsedToml.stderr).toBe(0);
    expect(JSON.parse(parsedToml.stdout)).toEqual({
      build: { "target-dir": `${trickyRoot}/telar/cargo-target` },
    });

    // Unquoted {{cache}} template accepts normal paths and refuses CR, LF, or NUL in cache root
    const unquotedFile = [{ path: ".cache.env", content: "CACHE_DIR={{cache}}/store\n" }];
    bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: seat2,
        prompt: "Build unquoted",
        options: { project: "p1" },
      },
      makePowers("/r/cache", unquotedFile),
    );
    expect(backing.read("workspaces", ".cache.env")).toBe("CACHE_DIR=/r/cache/telar/store\n");

    for (const badRoot of ["/r/cache\ninjected", "/r/cache\rinjected", "/r/cache\0injected"]) {
      let err: unknown;
      try {
        bbRunner.wake(
          {
            debts: [],
            continuing: false,
            seat: seat2,
            prompt: "Build bad unquoted",
            options: { project: "p1" },
          },
          makePowers(badRoot, unquotedFile),
        );
      } catch (e) {
        err = e;
      }
      expect(err, JSON.stringify(badRoot)).toBeInstanceOf(RunnerError);
      expect(err instanceof RunnerError ? err.code : undefined).toBe("RUNNER_ERROR");
    }
  });

  it("pastes telar.show/2 compact text once per wake via TELAR_SHOW_GRANT with a 2 s timeout and fails soft on timeout, error, empty, refusal, or JSON", () => {
    expect(TELAR_SHOW_TIMEOUT_MS).toBe(2_000);
    expect(TELAR_SHOW_GRANT).toEqual({
      executable: "telar",
      args: ["show", "--color", "never", "--no-pager"],
    });
    expect(Object.isFrozen(TELAR_SHOW_GRANT)).toBe(true);
    expect(attachSeatShow("nudge", undefined)).toBe("nudge");
    expect(attachSeatShow("nudge", "")).toBe("nudge");
    expect(attachSeatShow("nudge", "you builder s-1")).toBe("nudge\n\nyou builder s-1");

    const seat = {
      installation: "acme",
      seat: "s-000010",
      role: "builder",
      binding: { kind: "case", case_id: "c-000005" } as const,
    };
    const compactShow = [
      "you          builder s-000010 on c-000005 in acme",
      "owe          c-000005 outcome-build-result (Built) · building",
    ].join("\n");

    const runWake = (
      showHandler: (req: WorldProcessRequest) => WorldProcessResult,
      ref?: string,
    ) => {
      const telarCalls: WorldProcessRequest[] = [];
      const bbCalls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead(),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          if (req.executable === "telar") {
            telarCalls.push(req);
            return showHandler(req);
          }
          bbCalls.push(req);
          const [g, s] = req.args ?? [];
          if (g === "thread" && s === "list") return processResult(0, "[]");
          if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thr_show_1"}');
          return processResult(0, '{"ok":true}');
        },
      };
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat,
          prompt: "telar abc: you have work.",
          ...(ref !== undefined ? { ref } : {}),
          options: { project: "p1" },
        },
        powers,
      );
      return { telarCalls, bbCalls };
    };

    // Fresh spawn pastes show/2 text once with exact grant args, 2 s timeout, and TELAR_SEAT
    const fresh = runWake(() => processResult(0, `\n${compactShow}\n`));
    expect(fresh.telarCalls).toHaveLength(1);
    expect(fresh.telarCalls[0]).toMatchObject({
      executable: "telar",
      args: ["show", "--color", "never", "--no-pager"],
      env: { TELAR_SEAT: "acme/s-000010" },
      timeoutMs: TELAR_SHOW_TIMEOUT_MS,
    });
    const spawnCall = fresh.bbCalls.find((c) => c.args?.[1] === "spawn");
    expect(spawnCall?.stdin).toBe(`telar abc: you have work.\n\n${compactShow}`);

    // Follow-up tell also pastes show/2 text once with timeoutMs
    const followUp = runWake(() => processResult(0, compactShow), "thr_show_1");
    expect(followUp.telarCalls).toHaveLength(1);
    expect(followUp.telarCalls[0]?.timeoutMs).toBe(TELAR_SHOW_TIMEOUT_MS);
    expect(followUp.bbCalls[0]?.stdin).toBe(`telar abc: you have work.\n\n${compactShow}`);

    // Soft fallbacks: timeout PowerError, thrown error, non-zero exit, empty/whitespace, refusal ("error:"), raw JSON ("{")
    const fallbacks: readonly (() => WorldProcessResult)[] = [
      () => {
        throw new PowerError("PROCESS_TIMED_OUT", "process timed out after 2000ms");
      },
      () => {
        throw new Error("ENOENT: telar");
      },
      () => processResult(1, compactShow, "failed"),
      () => processResult(0, "   \n  "),
      () => processResult(0, "error: UNKNOWN_SEAT\n  try: telar status"),
      () => processResult(0, '{"format":"telar.show/2"}'),
    ];
    for (const handler of fallbacks) {
      const res = runWake(handler, "thr_show_1");
      expect(res.telarCalls).toHaveLength(1);
      expect(res.telarCalls[0]?.timeoutMs).toBe(TELAR_SHOW_TIMEOUT_MS);
      expect(res.bbCalls[0]?.stdin).toBe("telar abc: you have work.");
    }
    let capturedReq: WorldProcessRequest | undefined;
    expect(
      readSeatShowText(seat, {
        roots: { home: "/r/h" },
        read: fakeRead(),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          capturedReq = req;
          return processResult(0, compactShow);
        },
      }),
    ).toBe(compactShow);
    expect(capturedReq?.timeoutMs).toBe(TELAR_SHOW_TIMEOUT_MS);
  });
});
