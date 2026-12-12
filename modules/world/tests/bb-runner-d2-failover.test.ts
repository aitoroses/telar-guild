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
import { bbRunner } from "../index.ts";
import {
  GIT_WORKSPACE_EXECUTABLES,
  createWorkspaceBox,
  envArgOf,
  flagArgOf,
  makeCase,
  processResult,
  timedResult,
} from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: D2 reactive quota failover and provider availability", () => {
  it("D2 Test 4: reactive quota failover preserves USD & worktree, stays sticky after cooldown, and raises NO_ELIGIBLE_ACCOUNT on exhaustion", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const makeRules = (neonEnabled = true) => ({
        areas: ["web"],
        projects: {
          storefront: { area: "web", repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
        accounts: [
          {
            id: "claude-1",
            provider: "acp-claude-1",
            defaultModel: "claude-opus-4-6",
            enabled: true,
          },
          {
            id: "neon",
            provider: "acp-antigravity",
            defaultModel: "gemini-4-neon",
            enabled: neonEnabled,
          },
        ],
        routing: [
          {
            match: { project: "storefront", role: "builder" },
            prefer: { account: "claude-1" },
            fallback: [{ account: "neon" }],
          },
        ],
      });
      const outcome = makeCase("c-build-1", "outcome", { project: "storefront", title: "Ship it" });
      const seat = {
        installation: "acme",
        seat: "s-bld-1",
        role: "builder",
        binding: { kind: "case", case_id: "c-build-1" } as const,
      };
      const woke1 = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat,
          prompt: "Build feature",
          options: { project: "p1", failoverCooldownMs: 60_000 },
        },
        box.powers({ rules: makeRules(), cases: [outcome] }),
      );
      const worktreeDir = join(box.roots.workspaces, "s-bld-1", "app");
      writeFileSync(join(worktreeDir, "wip.ts"), "export const wip = 1;\n", "utf8");
      let holder: Record<string, string> = Object.fromEntries(
        Object.entries(woke1.holder ?? {}).filter(
          (e): e is [string, string] => typeof e[1] === "string",
        ),
      );
      const mergeHolder = (next: Readonly<Record<string, string | undefined>> | undefined) => {
        if (next === undefined) return;
        for (const [k, v] of Object.entries(next)) {
          if (typeof v === "string" && v.length > 0) holder[k] = v;
        }
      };

      const makePowersAt = (
        atIso: string,
        rulesObj: unknown,
        handler: (req: WorldProcessRequest) => WorldProcessResult,
      ): WorldPowers => ({
        roots: box.roots,
        read: fakeRead({
          rules: rulesObj,
          cases: [outcome],
          seats: [
            {
              id: "s-bld-1",
              role: "builder",
              phase: "active",
              binding: { kind: "case", case: "c-build-1" },
              eligibleFor: ["c-build-1"],
              labels: {},
              holder,
            },
          ],
        }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          if (GIT_WORKSPACE_EXECUTABLES.has(req.executable)) {
            throw new Error("failover must NEVER remove or recreate worktree");
          }
          if (req.executable === "telar") return timedResult(atIso, 1, "");
          const res = handler(req);
          return { ...res, startedAt: atIso, endedAt: atIso };
        },
      });

      // Step 1: pollBb sees status="error" with quota error + completed turn 1 ($1.25) -> returns state="ended", work=[$1.25], failedAccounts={"claude-1": ...}.
      const t0 = "2026-12-01T10:00:00.000Z";
      const polled = bbRunner.poll(
        { ref: woke1.ref, options: { project: "p1", failoverCooldownMs: 60_000 } },
        makePowersAt(t0, makeRules(), (req) => {
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return timedResult(
              t0,
              0,
              JSON.stringify({
                thread: {
                  id: woke1.ref,
                  status: "error",
                  providerId: "acp-claude-1",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: 1796119200000,
                  error: "HTTP 429 quota exhausted on claude-1",
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            return timedResult(
              t0,
              0,
              JSON.stringify([
                {
                  id: "e1",
                  seq: 1,
                  type: "turn/started",
                  createdAt: "2026-12-01T09:59:00.000Z",
                  scope: { turnId: "turn-1" },
                },
                {
                  id: "e2",
                  seq: 2,
                  type: "turn/usage",
                  createdAt: "2026-12-01T09:59:30.000Z",
                  scope: { turnId: "turn-1" },
                  data: { inputTokens: 1000, outputTokens: 200, costUsd: 1.25 },
                },
                {
                  id: "e3",
                  seq: 3,
                  type: "turn/completed",
                  createdAt: "2026-12-01T09:59:40.000Z",
                  scope: { turnId: "turn-1" },
                  data: { status: "completed" },
                },
              ]),
            );
          }
          return timedResult(t0, 0, "{}");
        }),
      );
      expect(polled.state).toBe("ended");
      expect(polled.work?.[0]?.evidence?.readings?.["usd"]).toBe(1.25);
      expect(polled.holder?.["failedAccounts"]).toBe(
        JSON.stringify({ "claude-1": "2026-12-01T10:01:00.000Z" }),
      );
      expect(existsSync(join(worktreeDir, "wip.ts"))).toBe(true);
      mergeHolder(polled.holder);

      // Step 2: wakeBb during cooldown (with ref: undefined after host cleared holder.ref on poll state="ended") rotates to fallback "neon" in same worktree.
      const t1 = "2026-12-01T10:00:30.000Z";
      const failoverCalls: WorldProcessRequest[] = [];
      const woke2 = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat,
          prompt: "Continue on fallback",
          options: { project: "p1", failoverCooldownMs: 60_000 },
        },
        makePowersAt(t1, makeRules(), (req) => {
          failoverCalls.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "provider" && sub === "list") {
            return timedResult(
              t1,
              0,
              JSON.stringify([
                { id: "acp-claude-1", available: true },
                { id: "acp-antigravity", available: true },
              ]),
            );
          }
          if (group === "thread" && sub === "spawn") {
            return timedResult(t1, 0, JSON.stringify({ id: "thread-neon-2" }));
          }
          if (group === "thread" && sub === "list") return timedResult(t1, 0, "[]");
          return timedResult(t1, 0, '{"ok":true}');
        }),
      );
      expect(woke2.ref).toBe("thread-neon-2");
      expect(woke2.holder).toMatchObject({
        account: "neon",
        routedPrefer: "claude-1",
        provider: "acp-antigravity",
        model: "gemini-4-neon",
      });
      const neonSpawn = failoverCalls.find((c) => c.args?.[1] === "spawn");
      expect(flagArgOf(neonSpawn?.args, "--provider")).toBe("acp-antigravity");
      expect(envArgOf(neonSpawn?.args)).toBe(worktreeDir);
      mergeHolder(woke2.holder);

      // Step 3: wakeBb AFTER cooldown expires stays sticky on "neon" with ZERO bb provider list calls and prunes expired cooldown.
      const t2 = "2026-12-01T10:05:00.000Z";
      const stickyCalls: WorldProcessRequest[] = [];
      const woke3 = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat,
          prompt: "Follow up after cooldown",
          ref: "thread-neon-2",
          options: { project: "p1", failoverCooldownMs: 60_000 },
        },
        makePowersAt(t2, makeRules(), (req) => {
          stickyCalls.push(req);
          return timedResult(t2, 0, '{"ok":true}');
        }),
      );
      expect(woke3.ref).toBe("thread-neon-2");
      expect(woke3.state).toBe("working");
      expect(woke3.holder?.["failedAccounts"]).toBe("{}");
      expect(stickyCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual(["thread tell"]);
      mergeHolder(woke3.holder);

      // Step 4: Exhaustion (claude-1 in cooldown + neon disabled) throws NO_ELIGIBLE_ACCOUNT without deleting worktree.
      holder["failedAccounts"] = JSON.stringify({ "claude-1": "2026-12-01T10:15:00.000Z" });
      const t3 = "2026-12-01T10:06:00.000Z";
      let thrown: unknown;
      try {
        bbRunner.wake(
          {
            debts: [],
            continuing: false,
            seat,
            prompt: "Exhausted wake",
            ref: "thread-neon-2",
            options: { project: "p1", failoverCooldownMs: 60_000 },
          },
          makePowersAt(t3, makeRules(false), (req) => {
            const [group, sub] = req.args ?? [];
            if (group === "provider" && sub === "list") {
              return timedResult(t3, 0, '[{"id":"acp-claude-1","available":true}]');
            }
            return timedResult(t3, 0, "{}");
          }),
        );
      } catch (err) {
        thrown = err;
      }
      expect(thrown).toBeInstanceOf(RunnerError);
      expect(thrown instanceof RunnerError ? thrown.code : undefined).toBe("NO_ELIGIBLE_ACCOUNT");
      expect(existsSync(join(worktreeDir, "wip.ts"))).toBe(true);
      expect(readFileSync(join(worktreeDir, "wip.ts"), "utf8")).toBe("export const wip = 1;\n");
    } finally {
      box.cleanup();
    }
  });

  it("D2: skips unavailable or omitted providers from bb provider list --all --json, fails soft on probe error, and fails over immediately on tell error", () => {
    const rules = {
      areas: ["web"],
      projects: {},
      accounts: [
        { id: "acct-a", provider: "acp-a", defaultModel: "m-a", enabled: true },
        { id: "acct-b", provider: "acp-b", defaultModel: "m-b", enabled: true },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "acct-a" },
          fallback: [{ account: "acct-b" }],
        },
      ],
    };
    const seat = {
      installation: "acme",
      seat: "s-cos",
      role: "chief-of-staff",
      binding: { kind: "all" } as const,
    };

    const runSpawnWithProbe = (probeResult: WorldProcessResult) => {
      const calls: WorldProcessRequest[] = [];
      const powers: WorldPowers = {
        roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
        read: fakeRead({ rules }),
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req) {
          if (req.executable === "telar") return processResult(1, "", "telar unavailable");
          calls.push(req);
          const [g, s] = req.args ?? [];
          if (g === "provider" && s === "list") return probeResult;
          if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-b"}');
          return processResult(0, "{}");
        },
      };
      return {
        calls,
        report: bbRunner.wake(
          { debts: [], continuing: false, seat, prompt: "Hello", options: { project: "p1" } },
          powers,
        ),
      };
    };

    // 1a. Explicit available: false skips acct-a and picks fallback acct-b (using --all --json).
    const explicitFalse = runSpawnWithProbe(
      processResult(
        0,
        JSON.stringify([
          { id: "acp-a", available: false },
          { id: "acp-b", available: true },
        ]),
      ),
    );
    expect(explicitFalse.calls[0]?.args).toEqual(["provider", "list", "--all", "--json"]);
    expect(explicitFalse.report.holder).toMatchObject({
      account: "acct-b",
      routedPrefer: "acct-a",
      provider: "acp-b",
      model: "m-b",
    });

    // 1b. Preferred provider omitted from a successful inventory is treated as unavailable -> picks fallback acct-b.
    const omittedFromInventory = runSpawnWithProbe(
      processResult(0, JSON.stringify([{ id: "acp-b", available: true }])),
    );
    expect(omittedFromInventory.report.holder).toMatchObject({
      account: "acct-b",
      provider: "acp-b",
    });

    // 1c. Failed probe (non-zero exit or malformed JSON) fails soft and keeps preferred acct-a.
    expect(runSpawnWithProbe(processResult(1, "", "bb daemon busy")).report.holder).toMatchObject({
      account: "acct-a",
      provider: "acp-a",
    });
    expect(runSpawnWithProbe(processResult(0, "not-json")).report.holder).toMatchObject({
      account: "acct-a",
      provider: "acp-a",
    });

    // 2. Reactive tell failure (HTTP 429) immediately rotates to fallback acct-b and records cooldown.
    const tellFailCalls: WorldProcessRequest[] = [];
    const tellFailPowers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules,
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
              thread: "thread-a",
              account: "acct-a",
              routedAccount: "acct-a",
              routedPrefer: "acct-a",
              provider: "acp-a",
              model: "m-a",
              routedModel: "m-a",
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
        tellFailCalls.push(req);
        const [g, s] = req.args ?? [];
        if (g === "thread" && s === "tell") {
          return processResult(1, "", "HTTP 429 rate limit exceeded");
        }
        if (g === "provider" && s === "list") {
          return processResult(
            0,
            JSON.stringify([
              { id: "acp-a", available: true },
              { id: "acp-b", available: true },
            ]),
          );
        }
        if (g === "thread" && s === "output") return processResult(0, "Prior summary.");
        if (g === "thread" && s === "spawn") return processResult(0, '{"id":"thread-failover"}');
        if (g === "thread" && s === "list") return processResult(0, "[]");
        return processResult(0, '{"ok":true}');
      },
    };
    const rotated = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat,
        prompt: "Next order",
        ref: "thread-a",
        options: { project: "p1" },
      },
      tellFailPowers,
    );
    expect(rotated.ref).toBe("thread-failover");
    expect(rotated.holder).toMatchObject({
      account: "acct-b",
      routedPrefer: "acct-a",
      provider: "acp-b",
    });
    expect(rotated.holder?.["failedAccounts"]).toContain("acct-a");
    expect(tellFailCalls.map((c) => `${c.args?.[0]} ${c.args?.[1]}`)).toEqual([
      "thread tell",
      "provider list",
      "thread output",
      "thread list",
      "thread spawn",
      "thread stop",
      "thread archive",
    ]);
  });
});
