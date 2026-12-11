import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  PowerError,
  RunnerError,
  fakeFiles,
  fakeRead,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  TELAR_SHOW_GRANT,
  TELAR_SHOW_TIMEOUT_MS,
  attachSeatShow,
  bbRunner,
  bbTellArgs,
  readAdoptedRoutingRules,
  readSeatShowText,
  resolveSeatRouteContext,
} from "../index.ts";
import { flagArgOf, makeCase, processResult, timedResult } from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: D2 regressions, cache files, and seat show", () => {
  it("D2 F1/F3/F4 regressions: fails closed on allowedAreas: [] or unresolved area, deduplicates unchanged poll errors after cooldown expiry, and updates the thread in place when model/effort overrides are removed", () => {
    // F1: allowedAreas: [] allows zero areas, and restricted account fails closed when seat area is unresolved (multi-area chief-of-staff).
    const multiAreaRules = {
      areas: ["web", "infra"],
      projects: { storefront: { area: "web", repos: [] } },
      accounts: [
        { id: "zero-areas", provider: "acp-zero", enabled: true, allowedAreas: [] },
        { id: "infra-only", provider: "acp-infra", enabled: true, allowedAreas: ["infra"] },
        { id: "global-acct", provider: "acp-global", enabled: true },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "zero-areas" },
          fallback: [{ account: "infra-only" }, { account: "global-acct" }],
        },
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "zero-areas" },
        },
      ],
    };
    const decodedMulti = readAdoptedRoutingRules(fakeRead({ rules: multiAreaRules }));
    expect(decodedMulti.accounts.get("zero-areas")?.allowedAreas).toEqual([]);

    const cosSeat = {
      installation: "acme",
      seat: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };
    const multiAreaPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ rules: multiAreaRules }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        const [g, s] = req.args ?? [];
        if (g === "provider" && s === "list") {
          return processResult(
            0,
            JSON.stringify([
              { id: "acp-zero", available: true },
              { id: "acp-infra", available: true },
              { id: "acp-global", available: true },
            ]),
          );
        }
        if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-f1"}');
        return processResult(0, '{"ok":true}');
      },
    };
    // Chief-of-staff in 2-area installation has unresolved area -> skips both zero-areas and infra-only, selects global-acct.
    const cosWoke = bbRunner.wake(
      { debts: [], continuing: false, seat: cosSeat, prompt: "Hi", options: { project: "p1" } },
      multiAreaPowers,
    );
    expect(cosWoke.holder).toMatchObject({ account: "global-acct", provider: "acp-global" });

    // Architect in area "web" routed only to zero-areas (allowedAreas: []) -> fails closed with NO_ELIGIBLE_ACCOUNT.
    const archSeat = {
      installation: "acme",
      seat: "s-arch",
      role: "architect",
      binding: { kind: "field", field: "project", value: "storefront" } as const,
    };
    let f1Err: unknown;
    try {
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: archSeat,
          prompt: "Design",
          options: { project: "p1" },
        },
        multiAreaPowers,
      );
    } catch (err) {
      f1Err = err;
    }
    expect(f1Err).toBeInstanceOf(RunnerError);
    expect(f1Err instanceof RunnerError ? f1Err.code : undefined).toBe("NO_ELIGIBLE_ACCOUNT");
    expect(f1Err instanceof Error ? f1Err.message : "").toContain(
      "zero-areas(disallowed-area:web)",
    );

    // F3: Unchanged poll error after cooldown expires must NOT renew failedAccounts, while new failure evidence does.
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

    // F4: Removing a previously routed model/effort override updates the same thread in place to the
    // provider's default model and its default effort; when that probe fails, the wake tells
    // without the update and writes no holder, so the routed override stays and the next wake retries.
    // Leaving routedModel: "(none)" with a transcript-discovered holder.model changes nothing.
    const clearOverrideRules = {
      areas: ["web"],
      projects: {},
      accounts: [{ id: "claude-1", provider: "acp-claude-1", enabled: true }],
      routing: [{ match: { role: "chief-of-staff" }, prefer: { account: "claude-1" } }],
    };
    const clearOverride = (modelsReply: WorldProcessResult) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          rules: clearOverrideRules,
          seats: [
            {
              id: "s-cos",
              role: "chief-of-staff",
              phase: "active",
              binding: { kind: "all" },
              eligibleFor: [],
              labels: {},
              holder: {
                runner: "bb",
                thread: "thread-old-override",
                account: "claude-1",
                routedAccount: "claude-1",
                routedPrefer: "claude-1",
                provider: "acp-claude-1",
                model: "opus",
                routedModel: "opus",
                effort: "high",
                routedEffort: "high",
              },
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          if (req.executable === "telar") return processResult(1, "", "telar unavailable");
          calls.push(req);
          const [g, s] = req.args ?? [];
          if (g === "provider" && s === "models") return modelsReply;
          return processResult(0, '{"ok":true}');
        },
      };
      const report = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: cosSeat,
          prompt: "No overrides now",
          ref: "thread-old-override",
          options: { project: "p1" },
        },
        powers,
      );
      return { calls, report };
    };
    const cleared = clearOverride(
      processResult(
        0,
        JSON.stringify([
          { id: "opus", model: "opus", isDefault: false, defaultReasoningEffort: "high" },
          { id: "sonnet", model: "sonnet", isDefault: true, defaultReasoningEffort: "medium" },
        ]),
      ),
    );
    expect(cleared.report.ref).toBe("thread-old-override");
    expect(cleared.calls.map((c) => c.args)).toEqual([
      ["provider", "models", "acp-claude-1", "--json"],
      [
        "thread",
        "update",
        "thread-old-override",
        "--model",
        "sonnet",
        "--reasoning-level",
        "medium",
        "--json",
      ],
      bbTellArgs("thread-old-override"),
    ]);
    expect(cleared.report.holder).toMatchObject({
      thread: "thread-old-override",
      account: "claude-1",
      provider: "acp-claude-1",
      model: "sonnet",
      routedModel: "(none)",
      effort: "medium",
      routedEffort: "(none)",
    });

    const unprobed = clearOverride(processResult(1, "", "provider offline"));
    expect(unprobed.report).toEqual({ ref: "thread-old-override", state: "working" });
    expect(unprobed.calls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "provider models",
      "thread tell",
    ]);

    // When routedModel/routedEffort are already "(none)" and transcript populated holder.model, stay in-place with 0 rotations.
    const transcriptOnlyCalls: WorldProcessRequest[] = [];
    const transcriptOnlyPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules: clearOverrideRules,
        seats: [
          {
            id: "s-cos",
            role: "chief-of-staff",
            phase: "active",
            binding: { kind: "all" },
            eligibleFor: [],
            labels: {},
            holder: {
              runner: "bb",
              thread: "thread-clean-override",
              account: "claude-1",
              routedAccount: "claude-1",
              routedPrefer: "claude-1",
              provider: "acp-claude-1",
              model: "claude-opus-4-6-20260101",
              routedModel: "(none)",
              routedEffort: "(none)",
            },
          },
        ],
      }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req) {
        if (req.executable === "telar") return processResult(1, "", "telar unavailable");
        transcriptOnlyCalls.push(req);
        return processResult(0, '{"ok":true}');
      },
    };
    const stayReport = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: cosSeat,
        prompt: "Stay put",
        ref: "thread-clean-override",
        options: { project: "p1" },
      },
      transcriptOnlyPowers,
    );
    expect(stayReport).toEqual({ ref: "thread-clean-override", state: "working" });
    expect(transcriptOnlyCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread tell",
    ]);

    // F3-R2: When current account A is disabled and the only remaining candidate B has an expired
    // cooldown stored in holder.failedAccounts (until 10:15), waking at 10:16 probes bb provider list
    // for nowMs, prunes B's expired cooldown, and rotates cleanly to B instead of throwing NO_ELIGIBLE_ACCOUNT.
    const expiredFallbackRules = {
      areas: ["web"],
      projects: {},
      accounts: [
        { id: "acct-a", provider: "acp-a", enabled: false },
        { id: "acct-b", provider: "acp-b", defaultModel: "m-b", enabled: true },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "acct-b" },
          fallback: [{ account: "acct-a" }],
        },
      ],
    };
    const expiredFallbackCalls: WorldProcessRequest[] = [];
    const wakeAt1016 = "2026-12-01T10:16:00.000Z";
    const expiredFallbackReport = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: cosSeat,
        prompt: "Rotate back to B",
        ref: "thread-on-a",
        options: { project: "p1" },
      },
      {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({
          rules: expiredFallbackRules,
          seats: [
            {
              id: "s-cos",
              role: "chief-of-staff",
              phase: "active",
              binding: { kind: "all" },
              eligibleFor: [],
              labels: {},
              holder: {
                runner: "bb",
                thread: "thread-on-a",
                account: "acct-a",
                routedAccount: "acct-a",
                routedPrefer: "acct-b",
                provider: "acp-a",
                failedAccounts: JSON.stringify({ "acct-b": "2026-12-01T10:15:00.000Z" }),
              },
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          expiredFallbackCalls.push(req);
          const [g, s] = req.args ?? [];
          if (g === "provider" && s === "list") {
            return timedResult(wakeAt1016, 0, JSON.stringify([{ id: "acp-b", available: true }]));
          }
          if (g === "thread" && s === "spawn") {
            return timedResult(wakeAt1016, 0, '{"id":"thread-back-on-b"}');
          }
          if (g === "thread" && s === "list") return timedResult(wakeAt1016, 0, "[]");
          return timedResult(wakeAt1016, 0, '{"ok":true}');
        },
      },
    );
    expect(expiredFallbackReport.ref).toBe("thread-back-on-b");
    expect(expiredFallbackReport.holder).toMatchObject({
      account: "acct-b",
      routedPrefer: "acct-b",
      provider: "acp-b",
      model: "m-b",
      failedAccounts: "{}",
    });
    expect(
      expiredFallbackCalls.filter((c) => c.args?.[0] === "provider" && c.args?.[1] === "list"),
    ).toHaveLength(1);
  });

  it("matches topicKind routing rules for subject, person, and ritual conversations", () => {
    const adopted = readAdoptedRoutingRules(
      fakeRead({
        rules: {
          areas: ["home"],
          projects: {},
          accounts: [
            { id: "acct-subject", provider: "acp-claude", defaultModel: "sonnet", enabled: true },
            { id: "acct-person", provider: "acp-codex", defaultModel: "gpt-person", enabled: true },
            { id: "acct-ritual", provider: "acp-gemini", defaultModel: "flash", enabled: true },
          ],
          routing: [
            {
              match: { area: "home", topicKind: "person", role: "topic" },
              prefer: { account: "acct-person" },
            },
            {
              match: { area: "home", topicKind: "ritual", role: "topic" },
              prefer: { account: "acct-ritual" },
            },
            {
              match: { area: "home", topicKind: "subject", role: "topic" },
              prefer: { account: "acct-subject" },
            },
          ],
        },
      }),
    );

    const kinds = [
      {
        kind: "subject",
        caseId: "c-000101",
        expectedAccount: "acct-subject",
        expectedProvider: "acp-claude",
      },
      {
        kind: "person",
        caseId: "c-000102",
        expectedAccount: "acct-person",
        expectedProvider: "acp-codex",
      },
      {
        kind: "ritual",
        caseId: "c-000103",
        expectedAccount: "acct-ritual",
        expectedProvider: "acp-gemini",
      },
    ] as const;

    for (const entry of kinds) {
      const seat = {
        installation: "home",
        seat: `s-${entry.kind}`,
        role: "topic",
        binding: { kind: "case" as const, case_id: entry.caseId },
      };
      const read = fakeRead({
        rules: {
          areas: ["home"],
          projects: {},
          accounts: [
            { id: "acct-subject", provider: "acp-claude", defaultModel: "sonnet", enabled: true },
            { id: "acct-person", provider: "acp-codex", defaultModel: "gpt-person", enabled: true },
            { id: "acct-ritual", provider: "acp-gemini", defaultModel: "flash", enabled: true },
          ],
          routing: [
            {
              match: { area: "home", topicKind: "person", role: "topic" },
              prefer: { account: "acct-person" },
            },
            {
              match: { area: "home", topicKind: "ritual", role: "topic" },
              prefer: { account: "acct-ritual" },
            },
            {
              match: { area: "home", topicKind: "subject", role: "topic" },
              prefer: { account: "acct-subject" },
            },
          ],
        },
        cases: [
          makeCase(entry.caseId, "conversation", {
            kind: entry.kind,
            area: "home",
            title: `Topic ${entry.kind}`,
          }),
        ],
      });
      expect(resolveSeatRouteContext(seat, adopted, { read })).toEqual({
        role: "topic",
        area: "home",
        topicKind: entry.kind,
      });
      const spawnCalls: WorldProcessRequest[] = [];
      const report = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat,
          prompt: "Start topic",
          options: { project: "p-home" },
        },
        {
          roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
          read,
          files: fakeFiles(),
          network() {
            throw new Error("no network");
          },
          process(req) {
            spawnCalls.push(req);
            const [g, s] = req.args ?? [];
            if (g === "provider" && s === "list") {
              return processResult(
                0,
                JSON.stringify([
                  { id: "acp-claude", available: true },
                  { id: "acp-codex", available: true },
                  { id: "acp-gemini", available: true },
                ]),
              );
            }
            if (g === "thread" && s === "spawn")
              return processResult(0, `{"id":"thread-${entry.kind}"}`);
            return processResult(0, "{}");
          },
        },
      );
      expect(report.holder).toMatchObject({
        account: entry.expectedAccount,
        provider: entry.expectedProvider,
      });
      const spawnReq = spawnCalls.find((c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn");
      expect(flagArgOf(spawnReq?.args, "--provider")).toBe(entry.expectedProvider);
    }
  });

  it("wakes a case-bound builder on the size-bounded rule at estimatedLines 150 and on the unbounded rule at 151", () => {
    const rules = {
      areas: ["home"],
      projects: {},
      accounts: [
        { id: "opus-acct", provider: "acp-claude", enabled: true },
        { id: "sonnet-acct", provider: "acp-claude", enabled: true },
      ],
      routing: [
        {
          match: { role: "builder" },
          prefer: { account: "opus-acct", model: "opus", effort: "xhigh" },
        },
        {
          match: { role: "builder", maxEstimatedLines: 150 },
          prefer: { account: "sonnet-acct", model: "sonnet", effort: "high" },
        },
      ],
    };
    for (const [estimatedLines, account, model, effort] of [
      [150, "sonnet-acct", "sonnet", "high"],
      [151, "opus-acct", "opus", "xhigh"],
    ] as const) {
      const seat = {
        installation: "home",
        seat: `s-${estimatedLines}`,
        role: "builder",
        binding: { kind: "case" as const, case_id: "c-000201" },
      };
      const read = fakeRead({
        rules,
        cases: [makeCase("c-000201", "outcome", { title: "Small build", estimatedLines })],
      });
      const spawnCalls: WorldProcessRequest[] = [];
      const report = bbRunner.wake(
        { debts: [], continuing: false, seat, prompt: "Build", options: { project: "p-home" } },
        {
          roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
          read,
          files: fakeFiles(),
          network() {
            throw new Error("no network");
          },
          process(req) {
            spawnCalls.push(req);
            const [g, s] = req.args ?? [];
            if (g === "provider" && s === "list") {
              return processResult(0, JSON.stringify([{ id: "acp-claude", available: true }]));
            }
            if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-build"}');
            return processResult(0, "{}");
          },
        },
      );
      expect(report.holder, String(estimatedLines)).toMatchObject({ account, model, effort });
      const spawnReq = spawnCalls.find((c) => c.args?.[0] === "thread" && c.args?.[1] === "spawn");
      expect(flagArgOf(spawnReq?.args, "--model"), String(estimatedLines)).toBe(model);
      expect(flagArgOf(spawnReq?.args, "--reasoning-level"), String(estimatedLines)).toBe(effort);
    }
  });

  it("materializes workspaceCacheFiles idempotently via powers.files with {{cache}} expansion, TOML/JSON control-char escaping, and unquoted control-char refusal", () => {
    const backing = fakeFiles({ roots: { workspaces: {}, cache: {} } });
    const writes: Array<{
      readonly root: string;
      readonly path: string;
      readonly content: string;
    }> = [];
    const trackedFiles = {
      read: (root: string, filePath: string) => backing.read(root, filePath),
      write: (root: string, filePath: string, content: string) => {
        writes.push({ root, path: filePath, content });
        backing.write(root, filePath, content);
      },
      remove: (root: string, filePath: string) => backing.remove(root, filePath),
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
