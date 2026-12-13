import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunnerError,
  fakeFiles,
  fakeRead,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  bbRunner,
  bbSpawnArgs,
  bbTellArgs,
  bbThreadListArgs,
  bbThreadReparentArgs,
  existingSeatEnvironment,
  parseBbThreadList,
  rotateBbThread,
} from "../index.ts";
import {
  GIT_WORKSPACE_EXECUTABLES,
  createWorkspaceBox,
  envArgOf,
  flagArgOf,
  gitOutput,
  makeCase,
  processResult,
  routedCosHolder,
  testRunBb,
} from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: provider options, rotation, and compaction", () => {
  it("emits sorted repeatable --option flags for providerOptions, validates keys/values, and forwards them on wake", () => {
    const withOptions = bbSpawnArgs({
      title: "telar acme s-1 · lead",
      project: "p1",
      environment: "/state/roots/workspaces/s-1/app",
      provider: "claude-acp",
      providerOptions: {
        zeta: "1",
        mode: "bypassPermissions",
        alpha: "two=three",
      },
    });
    expect(withOptions).toEqual([
      "thread",
      "spawn",
      "--json",
      "--title",
      "telar acme s-1 · lead",
      "--parent-notifications",
      "off",
      "--project",
      "p1",
      "--environment",
      "/state/roots/workspaces/s-1/app",
      "--provider",
      "claude-acp",
      "--option",
      "alpha=two=three",
      "--option",
      "mode=bypassPermissions",
      "--option",
      "zeta=1",
      "--prompt-file",
      "-",
    ]);

    expect(
      bbSpawnArgs({
        title: "telar acme s-1 · lead",
        environment: "/state/roots/home",
      }),
    ).not.toContain("--option");
    expect(
      bbSpawnArgs({
        title: "telar acme s-1 · lead",
        environment: "/state/roots/home",
        providerOptions: {},
      }),
    ).not.toContain("--option");

    expect(
      bbRunner.admitOptions({ providerOptions: { mode: "bypassPermissions", sandbox: "off" } }),
    ).toEqual({
      ok: true,
      value: { providerOptions: { mode: "bypassPermissions", sandbox: "off" } },
    });
    expect(
      bbRunner.admitOptions({
        providerOptions: { constructor: "custom", prototype: "v1" },
      }),
    ).toEqual({
      ok: true,
      value: { providerOptions: { constructor: "custom", prototype: "v1" } },
    });
    expect(bbRunner.admitOptions({ providerOptions: { "": "bypassPermissions" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { mode: "" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "a=b": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "a b": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { "x\0y": "1" } })).toMatchObject({
      ok: false,
    });
    expect(bbRunner.admitOptions({ providerOptions: { mode: "x\0y" } })).toMatchObject({
      ok: false,
    });

    const box = createWorkspaceBox();
    try {
      const report = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: {
            installation: "acme",
            seat: "s-opt",
            role: "chief-of-staff",
            binding: { kind: "all" },
          },
          prompt: "hello",
          options: {
            project: "p1",
            provider: "claude-acp",
            providerOptions: { z: "last", mode: "bypassPermissions" },
          },
        },
        box.powers(),
      );
      expect(report.state).toBe("working");
      const spawnCall = box.bbCalls.find(
        (call) => call.args?.[0] === "thread" && call.args?.[1] === "spawn",
      );
      expect(spawnCall?.args).toEqual([
        "thread",
        "spawn",
        "--json",
        "--title",
        "acme · chief-of-staff",
        "--parent-notifications",
        "off",
        "--project",
        "p1",
        "--environment",
        box.roots.home,
        "--provider",
        "claude-acp",
        "--option",
        "mode=bypassPermissions",
        "--option",
        "z=last",
        "--prompt-file",
        "-",
      ]);
    } finally {
      box.cleanup();
    }
  });

  it("parses the bb thread listing and builds its list and reparent args", () => {
    expect(bbThreadListArgs).toEqual(["thread", "list", "--include-hidden", "--json"]);
    expect(bbThreadReparentArgs("thr_child", "thr_new")).toEqual([
      "thread",
      "update",
      "thr_child",
      "--parent-thread",
      "thr_new",
      "--json",
    ]);
    expect(
      parseBbThreadList(
        JSON.stringify([
          {
            id: "c-live",
            projectId: "p1",
            parentThreadId: "c-parent",
            lifecycleOwnerThreadId: null,
            title: "builder · c-1",
            status: "idle",
            createdAt: 100,
            environmentPath: "/w/s-1/app",
            archivedAt: null,
            deletedAt: null,
          },
          { id: "c-arch", archivedAt: 12345 },
          { id: "c-del", deletedAt: 12345 },
        ]),
      ),
    ).toEqual([
      {
        id: "c-live",
        projectId: "p1",
        parentId: "c-parent",
        title: "builder · c-1",
        status: "idle",
        createdAtMs: 100,
        environmentPath: "/w/s-1/app",
      },
    ]);
    expect(parseBbThreadList("[]")).toEqual([]);
    expect(parseBbThreadList("{}")).toBeUndefined();
    expect(parseBbThreadList("not-json")).toBeUndefined();
    expect(parseBbThreadList("[123]")).toBeUndefined();
    expect(parseBbThreadList('[{"archivedAt":null}]')).toBeUndefined();
  });

  it("rotates a project builder in-worktree without gitWorkspace.prepare, preserves custom branch and dirty edits, re-parents live children before archive, and resets poll cursors", () => {
    const box = createWorkspaceBox();
    try {
      const originUrl = box.origin("app");
      const rules = {
        projects: {
          shop: { repos: [{ id: "app", remote: originUrl, defaultBranch: "main" }] },
        },
      };
      const outcome = makeCase("c-000010", "outcome", {
        project: "shop",
        title: "Add checkout retry",
      });
      const seat = {
        installation: "acme",
        seat: "s-000007",
        role: "builder",
        binding: { kind: "case", case_id: "c-000010" } as const,
      };
      const basePowers = box.powers({ cases: [outcome], rules });

      const firstWake = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat,
          prompt: "Build round 1",
          options: { project: "p1", model: "sonnet" },
        },
        basePowers,
      );
      expect(firstWake.ref).toBe("thread-1");
      const worktreeDir = join(box.roots.workspaces, "s-000007", "app");
      expect(existsSync(worktreeDir)).toBe(true);
      expect(existingSeatEnvironment(seat, basePowers)).toEqual({
        dir: worktreeDir,
        hasWorktree: true,
        preface:
          "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.",
      });

      // Builder switches to a custom PR branch, makes a commit, and leaves dirty uncommitted files.
      gitOutput(worktreeDir, "checkout", "-q", "-b", "feat/custom-pr-branch");
      writeFileSync(join(worktreeDir, "committed.txt"), "round-1-commit\n", "utf8");
      gitOutput(worktreeDir, "add", "committed.txt");
      gitOutput(worktreeDir, "commit", "-q", "-m", "round 1 work");
      writeFileSync(join(worktreeDir, "dirty-wip.txt"), "uncommitted-edit\n", "utf8");

      const gitCallsBeforeRotation = box.gitCalls.length;
      const rotationBbCalls: WorldProcessRequest[] = [];
      let thread2LogArgs: readonly string[] | undefined;

      const rotatedHolderSeed: Record<string, string> = {
        runner: "bb",
        thread: "thread-1",
        provider: "acp-claude",
        model: "sonnet",
        account: "old-acct",
        runtime: "old-rt",
        pollThread: "thread-1",
        pollUpdatedAt: "1796200000000",
        pollLastSeq: "42",
        pollLastUsd: "5.73",
        pollRecentTurns: JSON.stringify([
          {
            id: "turn-1",
            startedAt: "2026-12-01T10:00:00.000Z",
            endedAt: "2026-12-01T10:05:00.000Z",
            hasFixedUsd: true,
            recordedKeys: ["usd", "tokens.cacheRead"],
            recordedUsd: 5.73,
          },
        ]),
        pollProviderThreadId: "prov-old",
        pollProviderThreadIdRank: "provider",
        pollTranscriptHomes: JSON.stringify({ claude: "/tmp/old-claude" }),
        pollEvictedFixedUsd: "1",
      };

      const rotationPowers: WorldPowers = {
        roots: box.roots,
        read: fakeRead({
          cases: [outcome],
          rules,
          seats: [
            {
              id: "s-000007",
              role: "builder",
              phase: "active",
              binding: { kind: "case", case: "c-000010" },
              eligibleFor: ["c-000010"],
              labels: {},
              holder: rotatedHolderSeed,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (GIT_WORKSPACE_EXECUTABLES.has(req.executable)) {
            box.gitCalls.push(req);
            throw new Error(`unexpected git/rmdir call during rotation: ${req.executable}`);
          }
          rotationBbCalls.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-2" }));
          }
          if (group === "thread" && sub === "list") {
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "child-live-1",
                  parentThreadId: "thread-1",
                  status: "active",
                  archivedAt: null,
                },
                { id: "child-arch-1", parentThreadId: "thread-1", archivedAt: 123 },
              ]),
            );
          }
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: "thread-2",
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: 1796200500000,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            thread2LogArgs = req.args;
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "e0",
                  seq: 0,
                  type: "thread/identity",
                  threadId: "thread-2",
                  data: { providerThreadId: "prov-new" },
                },
                {
                  id: "e1",
                  seq: 1,
                  type: "turn/started",
                  threadId: "thread-2",
                  createdAt: 1796200400000,
                  scope: { kind: "turn", turnId: "t2-1" },
                  data: {},
                },
                {
                  id: "e2",
                  seq: 2,
                  type: "turn/completed",
                  threadId: "thread-2",
                  createdAt: 1796200490000,
                  scope: { kind: "turn", turnId: "t2-1" },
                  data: {
                    status: "completed",
                    usage: {
                      inputTokens: 1000,
                      outputTokens: 500,
                      cacheReadTokens: 20_000,
                      costUsd: 0.85,
                    },
                  },
                },
              ]),
            );
          }
          return processResult(0, "{}");
        },
      };

      const rotated = rotateBbThread({
        seat,
        oldRef: "thread-1",
        reason: "account-switch:claude-1->claude-2",
        prompt: "Fix blocking reviewer findings.",
        options: { project: "p1", model: "sonnet" },
        powers: rotationPowers,
        rotations: 0,
        findings: "",
        runBb: testRunBb,
      });

      // Zero git/rmdir calls; custom branch, commits, and uncommitted files are untouched.
      expect(box.gitCalls.length).toBe(gitCallsBeforeRotation);
      expect(gitOutput(worktreeDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe(
        "feat/custom-pr-branch",
      );
      expect(readFileSync(join(worktreeDir, "committed.txt"), "utf8")).toBe("round-1-commit\n");
      expect(readFileSync(join(worktreeDir, "dirty-wip.txt"), "utf8")).toBe("uncommitted-edit\n");

      // Strict ordering: list children -> spawn -> reparent live child -> stop old -> archive old.
      expect(rotationBbCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
        "thread list",
        "thread spawn",
        "thread update",
        "thread stop",
        "thread archive",
      ]);
      const spawnCall = rotationBbCalls[1];
      expect(envArgOf(spawnCall?.args)).toBe(worktreeDir);
      expect(flagArgOf(spawnCall?.args, "--title")).toBe(
        "builder · shop · c-000010: Add checkout retry",
      );
      expect(spawnCall?.stdin).toContain("acme/s-000007 (builder)");
      expect(spawnCall?.stdin).toContain("thread-1 (account-switch:claude-1->claude-2)");
      expect(spawnCall?.stdin).toContain("Work directly in this seat worktree");
      expect(spawnCall?.stdin).toContain("`git status` / `git diff`");
      expect(spawnCall?.stdin).toContain("Fix blocking reviewer findings.");
      expect(rotationBbCalls[0]?.args).toEqual(bbThreadListArgs);
      expect(rotationBbCalls[2]?.args).toEqual([
        "thread",
        "update",
        "child-live-1",
        "--parent-thread",
        "thread-2",
        "--json",
      ]);
      expect(rotationBbCalls[3]?.args).toEqual(["thread", "stop", "thread-1", "--json"]);
      expect(rotationBbCalls[4]?.args).toEqual(["thread", "archive", "thread-1", "--json"]);

      // Returned report rebinds atomically and resets every per-thread cursor field.
      expect(rotated).toEqual({
        ref: "thread-2",
        state: "working",
        holder: {
          runner: "bb",
          thread: "thread-2",
          model: "sonnet",
          pollThread: "thread-2",
          pollUpdatedAt: "(none)",
          pollLastSeq: "-1",
          pollLastUsd: "0",
          pollLastUsdTurn: "thread-start",
          pollRecentTurns: "[]",
          pollProviderThreadId: "(none)",
          pollProviderThreadIdRank: "(none)",
          pollTranscriptHomes: "{}",
          pollEvictedFixedUsd: "0",
          pollFailedEvidence: "(none)",
          rotations: "1",
        },
      });

      // Polling thread-2 with merged holder runs full log (no --after-seq) so seq 0 is captured.
      const mergedHolder: Record<string, string> = { ...rotatedHolderSeed };
      for (const [k, v] of Object.entries(rotated.holder ?? {})) {
        if (v !== undefined) mergedHolder[k] = v;
      }
      const postRotatePowers: WorldPowers = {
        ...rotationPowers,
        read: fakeRead({
          cases: [outcome],
          rules,
          seats: [
            {
              id: "s-000007",
              role: "builder",
              phase: "active",
              binding: { kind: "case", case: "c-000010" },
              eligibleFor: ["c-000010"],
              labels: {},
              holder: mergedHolder,
            },
          ],
        }),
      };
      const polled = bbRunner.poll(
        { ref: "thread-2", options: { model: "sonnet" } },
        postRotatePowers,
      );
      expect(thread2LogArgs).toEqual(["thread", "log", "thread-2", "--json", "--all"]);
      expect(polled.holder?.["pollProviderThreadId"]).toBe("prov-new");
      expect(polled.work).toHaveLength(1);
    } finally {
      box.cleanup();
    }
  });

  it("compacts a routed seat's thread idle past its account's cacheTtlMs with the idle reason, and tells it plainly inside it", () => {
    const baseSeat = {
      installation: "acme",
      seat: "s-000001",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    // processResult runs at 2026-11-30T10:00Z; the account keeps its cache for one hour.
    const rules = {
      accounts: [
        { id: "claude-1", provider: "acp-claude-1", enabled: true, cacheTtlMs: 3_600_000 },
      ],
      routing: [{ match: { role: "chief-of-staff" }, prefer: { account: "claude-1" } }],
    };
    const makePowers = (holder: Record<string, string>) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: {
          config: "/r/config",
          home: "/r/home",
          repos: "/r/repos",
          workspaces: "/r/workspaces",
        },
        read: fakeRead({
          rules,
          seats: [
            {
              id: "s-000001",
              role: baseSeat.role,
              phase: "active",
              binding: { kind: "all" },
              eligibleFor: [],
              labels: {},
              holder,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "telar") return processResult(1, "", "telar unavailable");
          calls.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: { id: "thread-1", status: "idle", archivedAt: null, deletedAt: null },
              }),
            );
          }
          return processResult(0, "{}");
        },
      };
      return { calls, powers };
    };

    // Last turn ended 59 minutes ago: inside the cache lifetime, the wake tells the same thread.
    const inside = makePowers(routedCosHolder("2026-11-30T09:01:00.000Z"));
    const tellReport = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: baseSeat,
        prompt: "Continue",
        ref: "thread-1",
        options: { project: "p1" },
      },
      inside.powers,
    );
    expect(tellReport.ref).toBe("thread-1");
    expect(inside.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread show",
      "thread tell",
    ]);
    expect(inside.calls[1]?.args).toEqual(bbTellArgs("thread-1"));
    expect(inside.calls[1]?.stdin).toBe("Continue");

    // Last turn ended exactly one hour ago: the same thread is compacted, then told.
    const past = makePowers(routedCosHolder("2026-11-30T09:00:00.000Z"));
    const compacted = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: baseSeat,
        prompt: "Next debt",
        ref: "thread-1",
        options: { project: "p1" },
      },
      past.powers,
    );
    expect(compacted.ref).toBe("thread-1");
    expect(compacted.holder?.["thread"]).toBe("thread-1");
    expect(compacted.holder?.["rotations"]).toBeUndefined();
    expect(past.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread show",
      "thread tell",
    ]);
    const tell = past.calls[1];
    expect(tell?.args).toEqual([
      "thread",
      "tell",
      "thread-1",
      "--mode",
      "queue",
      "--compact-first",
      "--message-file",
      "-",
    ]);
    expect(tell?.stdin).toBe(
      "You are seat acme/s-000001 (chief-of-staff), continuing on the same thread after compaction (idle=60m>=ttl=60m). Run telar show and continue.\n\nNext debt",
    );

    // Multi-repo project resolves to workspaces/<seat>.
    const multiRepoSeat = {
      installation: "acme",
      seat: "s-multi",
      role: "lead",
      binding: { kind: "field", field: "project", value: "suite" } as const,
    };
    const multiEnv = existingSeatEnvironment(multiRepoSeat, {
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
      },
      read: fakeRead({
        rules: {
          projects: {
            suite: {
              repos: [
                { id: "api", remote: "https://example.com/api.git", defaultBranch: "main" },
                { id: "web", remote: "https://example.com/web.git", defaultBranch: "main" },
              ],
            },
          },
        },
      }),
    });
    expect(multiEnv).toEqual({
      dir: "/r/workspaces/s-multi",
      hasWorktree: true,
      preface:
        "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.",
    });
  });

  it("is fail-safe when replacement spawn fails or stopping the old thread fails, and supports spawnOverrides for hot provider migration", () => {
    const seat = {
      installation: "acme",
      seat: "s-000007",
      role: "builder",
      binding: { kind: "case", case_id: "c-000010" } as const,
    };
    const rules = {
      projects: {
        shop: {
          repos: [{ id: "app", remote: "https://example.com/app.git", defaultBranch: "main" }],
        },
      },
    };
    const outcome = makeCase("c-000010", "outcome", { project: "shop", title: "Migration" });
    const seedHolder: Record<string, string> = {
      runner: "bb",
      thread: "thread-old",
      provider: "acp-claude",
      model: "claude-opus",
      account: "claude-acct",
      runtime: "claude-rt",
      pollThread: "thread-old",
    };

    // 1. Spawn failure: oldRef is never stopped or archived and RunnerError surfaces.
    const failedCalls: WorldProcessRequest[] = [];
    const failingSpawnPowers: WorldPowers = {
      roots: {
        config: "/r/config",
        home: "/r/home",
        repos: "/r/repos",
        workspaces: "/r/workspaces",
      },
      read: fakeRead({
        cases: [outcome],
        rules,
        seats: [
          {
            id: "s-000007",
            role: "builder",
            phase: "active",
            binding: { kind: "case", case: "c-000010" },
            eligibleFor: ["c-000010"],
            labels: {},
            holder: seedHolder,
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        failedCalls.push(req);
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "list") return processResult(0, "[]");
        return processResult(1, "", "provider overloaded");
      },
    };
    expect(() =>
      rotateBbThread({
        seat,
        oldRef: "thread-old",
        reason: "account-switch:claude-1->claude-2",
        prompt: "retry",
        options: { project: "p1" },
        powers: failingSpawnPowers,
        rotations: 0,
        findings: "",
        runBb: testRunBb,
      }),
    ).toThrow(RunnerError);
    expect(failedCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread list",
      "thread spawn",
    ]);

    // 2. A failed stop of the old thread is swallowed, AND spawnOverrides switches provider/model cleanly.
    const overrideCalls: WorldProcessRequest[] = [];
    const overridePowers: WorldPowers = {
      ...failingSpawnPowers,
      process(req): WorldProcessResult {
        overrideCalls.push(req);
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "spawn") {
          return processResult(0, JSON.stringify({ id: "thread-migrated" }));
        }
        if (group === "thread" && sub === "list") {
          return processResult(0, "[]");
        }
        if (group === "thread" && sub === "stop") return processResult(1, "", "already stopped");
        return processResult(0, '{"ok":true}');
      },
    };
    const migrated = rotateBbThread({
      seat,
      oldRef: "thread-old",
      reason: "provider-failover",
      prompt: "Continue on fallback provider",
      options: {
        project: "p1",
        provider: "acp-claude",
        model: "claude-opus",
        providerOptions: { mode: "bypassPermissions" },
      },
      powers: overridePowers,
      rotations: 0,
      findings: "",
      spawnOverrides: {
        provider: "acp-codex",
        model: "gpt-5",
        effort: "high",
        providerOptions: undefined,
      },
      runBb: testRunBb,
    });

    expect(migrated.ref).toBe("thread-migrated");
    expect(migrated.state).toBe("working");
    expect(migrated.holder).toMatchObject({
      runner: "bb",
      thread: "thread-migrated",
      provider: "acp-codex",
      model: "gpt-5",
      effort: "high",
      rotations: "1",
      pollThread: "thread-migrated",
      pollUpdatedAt: "(none)",
      pollLastSeq: "-1",
    });
    const migratedSpawn = overrideCalls[1];
    expect(envArgOf(migratedSpawn?.args)).toBe("/r/workspaces/s-000007/app");
    expect(flagArgOf(migratedSpawn?.args, "--provider")).toBe("acp-codex");
    expect(flagArgOf(migratedSpawn?.args, "--model")).toBe("gpt-5");
    expect(flagArgOf(migratedSpawn?.args, "--reasoning-level")).toBe("high");
    expect(migratedSpawn?.args).not.toContain("--option");
    expect(overrideCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread list",
      "thread spawn",
      "thread stop",
      "thread archive",
    ]);
  });

  it("refuses an account move it cannot finish: a failed or malformed listing spawns nothing, and a failed re-parent archives the replacement and keeps the old thread", () => {
    const seat = {
      installation: "acme",
      seat: "s-000002",
      role: "lead",
      binding: { kind: "field", field: "project", value: "shop" } as const,
    };
    const rules = {
      projects: {
        shop: {
          repos: [{ id: "app", remote: "https://example.com/app.git", defaultBranch: "main" }],
        },
      },
    };
    const seedHolder: Record<string, string> = {
      runner: "bb",
      thread: "thread-parent-old",
      pollThread: "thread-parent-old",
    };

    const runScenario = (
      scenario:
        | { readonly kind: "list-exit-error" }
        | { readonly kind: "list-malformed"; readonly stdout: string }
        | { readonly kind: "reparent-partial-failure" },
    ) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: {
          config: "/r/config",
          home: "/r/home",
          repos: "/r/repos",
          workspaces: "/r/workspaces",
        },
        read: fakeRead({
          rules,
          seats: [
            {
              id: "s-000002",
              role: "lead",
              phase: "active",
              binding: { kind: "field", field: "project", value: "shop" },
              eligibleFor: [],
              labels: {},
              holder: seedHolder,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          calls.push(req);
          const [group, sub, arg3] = req.args ?? [];
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-parent-new" }));
          }
          if (group === "thread" && sub === "list") {
            if (scenario.kind === "list-exit-error") {
              return processResult(1, "", "bb list daemon error");
            }
            if (scenario.kind === "list-malformed") {
              return processResult(0, scenario.stdout);
            }
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "child-fail",
                  parentThreadId: "thread-parent-old",
                  status: "active",
                  archivedAt: null,
                },
                {
                  id: "child-ok",
                  parentThreadId: "thread-parent-old",
                  status: "active",
                  archivedAt: null,
                },
              ]),
            );
          }
          if (group === "thread" && sub === "update") {
            if (scenario.kind === "reparent-partial-failure" && arg3 === "child-fail") {
              return processResult(1, "", "locked child thread");
            }
            return processResult(0, '{"ok":true}');
          }
          // stop and archive both succeed when called — so archive must only be skipped by rotation logic.
          return processResult(0, '{"ok":true}');
        },
      };
      let error: unknown;
      try {
        rotateBbThread({
          seat,
          oldRef: "thread-parent-old",
          reason: "account-switch:claude-1->claude-2",
          prompt: "Continue lead work",
          options: { project: "p1" },
          powers,
          rotations: 0,
          findings: "",
          runBb: testRunBb,
        });
      } catch (err) {
        error = err;
      }
      return {
        calls,
        error,
        ops: calls.map((c) => `${c.args?.[0]} ${c.args?.[1]} ${c.args?.[2]}`),
      };
    };

    // Case 1: bb thread list exits non-zero -> nothing is spawned, stopped or archived.
    const listErr = runScenario({ kind: "list-exit-error" });
    expect(listErr.error).toBeInstanceOf(RunnerError);
    expect(listErr.calls.map((c) => c.args)).toEqual([bbThreadListArgs]);

    // Case 2: bb thread list exits 0 with malformed JSON / non-array / missing id -> the same.
    for (const badStdout of ["not-json", "{}", "[42]", '[{"archivedAt":null}]']) {
      const malformed = runScenario({ kind: "list-malformed", stdout: badStdout });
      expect(malformed.error).toBeInstanceOf(RunnerError);
      expect(malformed.calls.map((c) => c.args)).toEqual([bbThreadListArgs]);
    }

    // Case 3: the first child fails to re-parent -> the old thread is kept and not stopped, and
    // the replacement is stopped and archived, so the seat keeps one thread.
    const reparentFail = runScenario({ kind: "reparent-partial-failure" });
    expect(reparentFail.error).toBeInstanceOf(RunnerError);
    expect(reparentFail.ops).toEqual([
      "thread list --include-hidden",
      "thread spawn --json",
      "thread update child-fail",
      "thread stop thread-parent-new",
      "thread archive thread-parent-new",
    ]);
  });
});
