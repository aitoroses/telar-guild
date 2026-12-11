import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeFiles, fakeRead, type WorldPowers, type WorldProcessRequest } from "telar/spec";
import {
  HANDOFF_OUTPUT_MAX_CHARS,
  bbProviderListArgs,
  bbRunner,
  bbThreadOutputArgs,
  bbThreadUpdateModelArgs,
  isCompactionUnsupportedError,
  isProviderLevelError,
  parseBbProviderAvailability,
  parseBbProviderInventory,
  readAdoptedRoutingRules,
  resolveSeatRouteContext,
  truncateHandoffOutput,
} from "../index.ts";
import {
  GIT_WORKSPACE_EXECUTABLES,
  createWorkspaceBox,
  envArgOf,
  flagArgOf,
  makeCase,
  processResult,
} from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: D2 routing and hot-switch", () => {
  it("covers D2 routing helpers: CLI args, provider availability, seat context, handoff truncation, and error classification", () => {
    expect(bbThreadUpdateModelArgs("thr_1", { model: "sonnet", effort: "medium" })).toEqual([
      "thread",
      "update",
      "thr_1",
      "--model",
      "sonnet",
      "--reasoning-level",
      "medium",
      "--json",
    ]);
    expect(bbThreadOutputArgs("thr_1")).toEqual(["thread", "output", "thr_1"]);
    expect(bbProviderListArgs()).toEqual(["provider", "list", "--all", "--json"]);
    expect(
      parseBbProviderAvailability(
        '[{"id":"acp-a","available":true},{"id":"acp-b","available":false}]',
      ),
    ).toEqual(
      new Map([
        ["acp-a", true],
        ["acp-b", false],
      ]),
    );
    expect(parseBbProviderAvailability("not-json")).toBeUndefined();
    expect(
      parseBbProviderInventory(
        JSON.stringify({
          providers: [
            {
              id: "acp-a",
              available: true,
              info: { capabilities: { supportsCompaction: false, supportsFork: true } },
            },
            {
              id: "acp-b",
              available: true,
              info: { capabilities: { supportsCompaction: true } },
            },
            {
              id: "acp-c",
              available: false,
              info: { capabilities: { supportsFork: true } },
            },
          ],
        }),
      ),
    ).toEqual({
      availability: new Map([
        ["acp-a", true],
        ["acp-b", true],
        ["acp-c", false],
      ]),
      capabilities: new Map([
        ["acp-a", { compaction: false }],
        ["acp-b", { compaction: true }],
      ]),
    });
    expect(parseBbProviderInventory("not-json")).toBeUndefined();

    // Seat context resolution across project, case, ancestor, conversation topicKind, and single-area default.
    const rules = readAdoptedRoutingRules(
      fakeRead({
        rules: {
          areas: ["web"],
          projects: { storefront: { area: "web", repos: [] } },
          accounts: [],
          routing: [],
        },
      }),
    );
    const readWithCases = fakeRead({
      cases: [
        makeCase("c-conv", "conversation", { area: "web", kind: "ritual" }),
        makeCase("c-area", "area", { area: "infra" }),
      ],
    });
    expect(
      resolveSeatRouteContext(
        {
          installation: "acme",
          seat: "s-1",
          role: "topic",
          binding: { kind: "case", case_id: "c-conv" },
        },
        rules,
        { read: readWithCases },
      ),
    ).toEqual({ role: "topic", area: "web", topicKind: "ritual" });
    expect(
      resolveSeatRouteContext(
        {
          installation: "acme",
          seat: "s-2",
          role: "area",
          binding: { kind: "ancestor", protocol: "area", case_id: "c-area" },
        },
        rules,
        { read: readWithCases },
      ),
    ).toEqual({ role: "area", area: "infra" });
    expect(
      resolveSeatRouteContext(
        { installation: "acme", seat: "s-3", role: "chief-of-staff", binding: { kind: "all" } },
        rules,
        { read: readWithCases },
      ),
    ).toEqual({ role: "chief-of-staff", area: "web" });

    // Truncation caps cleanly at 2500 chars without splitting UTF-16 surrogate pairs.
    const emojiLine = `${"line-content-".repeat(20)}🚀\n`;
    const huge = emojiLine.repeat(20);
    const truncated = truncateHandoffOutput(huge);
    expect(truncated).toBeDefined();
    expect((truncated ?? "").length).toBeLessThanOrEqual(HANDOFF_OUTPUT_MAX_CHARS);
    expect(truncated?.endsWith("\n…")).toBe(true);
    const surrogateEdge = `${"a".repeat(2497)}🚀tail`;
    const edgeOut = truncateHandoffOutput(surrogateEdge, 2500);
    expect(edgeOut).toBeDefined();
    expect((edgeOut ?? "").length).toBeLessThanOrEqual(2500);
    const beforeSuffix = (edgeOut ?? "").slice(0, -2);
    const lastCode = beforeSuffix.charCodeAt(beforeSuffix.length - 1);
    expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);

    // Provider-level error classification vs normal agent/tool errors.
    expect(isProviderLevelError("Error 429: quota exhausted for account")).toBe(true);
    expect(isProviderLevelError("rate_limit_exceeded: too many requests")).toBe(true);
    expect(isProviderLevelError("Your Claude session expired. Run claude to re-authenticate")).toBe(
      true,
    );
    expect(isProviderLevelError("HTTP 503 service temporarily unavailable")).toBe(true);
    expect(isProviderLevelError("vitest assertion failed: expected 1 to be 2")).toBe(false);
    expect(isProviderLevelError("git push rejected: non-fast-forward")).toBe(false);

    // Allowlisted compaction-unsupported refusals vs extra codes, busy conflicts, outages, and unrelated errors.
    expect(isCompactionUnsupportedError("compaction_unsupported")).toBe(true);
    expect(isCompactionUnsupportedError("HTTP 409 Conflict: compaction_unsupported")).toBe(true);
    expect(
      isCompactionUnsupportedError("Error: manual compaction is not supported by this provider"),
    ).toBe(true);
    expect(
      isCompactionUnsupportedError("HTTP 409 Conflict: manual context compaction is not supported"),
    ).toBe(true);
    expect(
      isCompactionUnsupportedError(
        "HTTP 409 Conflict: Provider does not support manual context compaction",
      ),
    ).toBe(true);
    expect(isCompactionUnsupportedError("Provider does not support manual compaction")).toBe(true);
    expect(isCompactionUnsupportedError("unsupported_compaction")).toBe(false);
    expect(isCompactionUnsupportedError("manual_compaction_unsupported")).toBe(false);
    expect(
      isCompactionUnsupportedError(
        "HTTP 409 Conflict: manual compaction is disabled while a turn is running",
      ),
    ).toBe(false);
    expect(
      isCompactionUnsupportedError("HTTP 409 Conflict: cannot compact while a turn is running"),
    ).toBe(false);
    expect(
      isCompactionUnsupportedError("Provider compaction endpoint temporarily unavailable"),
    ).toBe(false);
    expect(isProviderLevelError("Provider compaction endpoint temporarily unavailable")).toBe(true);
    expect(isCompactionUnsupportedError("HTTP 429: rate limit exceeded")).toBe(false);
    expect(isCompactionUnsupportedError("HTTP 429: manual compaction is not supported")).toBe(
      false,
    );
    expect(isCompactionUnsupportedError("HTTP 401: unauthorized")).toBe(false);
    expect(isCompactionUnsupportedError("HTTP 503 service temporarily unavailable")).toBe(false);
    expect(
      isCompactionUnsupportedError("compaction failed: HTTP 503 service temporarily unavailable"),
    ).toBe(false);
    expect(isCompactionUnsupportedError("Compaction unavailable: provider rate limited")).toBe(
      false,
    );
    expect(isCompactionUnsupportedError("Compaction unavailable: quota exceeded")).toBe(false);
    expect(isCompactionUnsupportedError("Unable to compact: unauthorized")).toBe(false);
    expect(isCompactionUnsupportedError("Compaction unavailable: provider offline")).toBe(false);
    expect(
      isCompactionUnsupportedError("Compaction unavailable: provider is currently unavailable"),
    ).toBe(false);
    expect(isCompactionUnsupportedError("HTTP 529 overloaded")).toBe(false);
    expect(isCompactionUnsupportedError("HTTP 404 thread not found")).toBe(false);
    expect(isCompactionUnsupportedError("HTTP 404: compaction unavailable")).toBe(false);
    expect(isCompactionUnsupportedError("404 Not Found: compaction unavailable")).toBe(false);
    expect(isCompactionUnsupportedError("HTTP 409 Conflict: branch already exists")).toBe(false);
    expect(isCompactionUnsupportedError(undefined)).toBe(false);
    expect(isCompactionUnsupportedError("   ")).toBe(false);

    expect(bbRunner.admitOptions({ failoverCooldownMs: 60_000 })).toEqual({
      ok: true,
      value: { failoverCooldownMs: 60_000 },
    });
    expect(bbRunner.admitOptions({ failoverCooldownMs: 0 })).toMatchObject({ ok: false });
  });

  it("D2 Test 1: hot-switches architect account/provider in-worktree with truncated output handoff and child reparenting", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const baseAccounts = [
        {
          id: "claude-1",
          provider: "acp-claude-1",
          defaultModel: "claude-opus-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
          enabled: true,
        },
        {
          id: "claude-2",
          provider: "acp-claude-2",
          defaultModel: "claude-opus-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
          enabled: true,
        },
      ];
      const rulesFor = (preferAccount: string) => ({
        areas: ["web"],
        projects: {
          storefront: { area: "web", repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
        accounts: baseAccounts,
        routing: [
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: preferAccount, model: "claude-opus-4-6", effort: "high" },
            fallback: [{ account: preferAccount === "claude-1" ? "claude-2" : "claude-1" }],
          },
        ],
      });
      const architectSeat = {
        installation: "acme",
        seat: "s-arch",
        role: "architect",
        binding: { kind: "field", field: "project", value: "storefront" } as const,
      };

      // Initial wake spawns on claude-1 and prepares worktree.
      const woke1 = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: architectSeat,
          prompt: "Initial architecture pass",
          options: { project: "p1" },
        },
        box.powers({ rules: rulesFor("claude-1") }),
      );
      expect(woke1.ref).toBe("thread-1");
      expect(woke1.holder).toMatchObject({
        account: "claude-1",
        routedPrefer: "claude-1",
        provider: "acp-claude-1",
        model: "claude-opus-4-6",
        effort: "high",
      });
      const worktreeDir = join(box.roots.workspaces, "s-arch", "app");
      writeFileSync(join(worktreeDir, "uncommitted-notes.md"), "keep-me-intact\n", "utf8");

      // Config reloads: architect prefer switches claude-1 -> claude-2.
      const calls2: WorldProcessRequest[] = [];
      const hugeOutput = "Architecture decision summary line.\n".repeat(120);
      const basePowers2 = box.powers({
        rules: rulesFor("claude-2"),
        seats: [
          {
            id: "s-arch",
            role: "architect",
            phase: "active",
            binding: { kind: "field", field: "project", value: "storefront" },
            eligibleFor: [],
            labels: {},
            holder: Object.fromEntries(
              Object.entries(woke1.holder ?? {}).filter(
                (e): e is [string, string] => typeof e[1] === "string",
              ),
            ),
          },
        ],
      });
      const powers2: WorldPowers = {
        ...basePowers2,
        process(req) {
          if (GIT_WORKSPACE_EXECUTABLES.has(req.executable)) {
            throw new Error("hot migration must NEVER invoke gitWorkspace prepare/remove");
          }
          if (req.executable === "telar") return processResult(1, "", "telar unavailable");
          calls2.push(req);
          const [group, sub] = req.args ?? [];
          if (group === "provider" && sub === "list") {
            return processResult(
              0,
              JSON.stringify([
                { id: "acp-claude-1", available: true },
                { id: "acp-claude-2", available: true },
              ]),
            );
          }
          if (group === "thread" && sub === "output") {
            return processResult(0, hugeOutput);
          }
          if (group === "thread" && sub === "spawn") {
            return processResult(0, JSON.stringify({ id: "thread-2" }));
          }
          if (group === "thread" && sub === "list") {
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "child-live",
                  parentThreadId: "thread-1",
                  status: "active",
                  archivedAt: null,
                },
                { id: "child-done", parentThreadId: "thread-1", archivedAt: 1796000000000 },
              ]),
            );
          }
          return processResult(0, '{"ok":true}');
        },
      };

      const woke2 = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: architectSeat,
          prompt: "Design new outcome",
          ref: "thread-1",
          options: { project: "p1" },
        },
        powers2,
      );
      expect(woke2.ref).toBe("thread-2");
      expect(woke2.state).toBe("working");
      expect(woke2.holder).toMatchObject({
        thread: "thread-2",
        account: "claude-2",
        routedPrefer: "claude-2",
        provider: "acp-claude-2",
        model: "claude-opus-4-6",
        effort: "high",
        rotations: "1",
        pollThread: "thread-2",
        pollLastSeq: "-1",
        pollUpdatedAt: "(none)",
      });

      const ops = calls2.map((c) => `${c.args?.[0]} ${c.args?.[1]}`);
      expect(ops).not.toContain("thread tell");
      expect(ops).toEqual([
        "provider list",
        "thread output",
        "thread list",
        "thread spawn",
        "thread update",
        "thread stop",
        "thread archive",
      ]);
      const spawnReq = calls2.find((c) => c.args?.[1] === "spawn");
      expect(flagArgOf(spawnReq?.args, "--provider")).toBe("acp-claude-2");
      expect(envArgOf(spawnReq?.args)).toBe(worktreeDir);
      expect(spawnReq?.stdin).toContain("Last reply from the previous thread:");
      expect(spawnReq?.stdin).toContain("Architecture decision summary line.");
      expect(spawnReq?.stdin).toContain("\n…");
      expect(spawnReq?.stdin).toContain("telar show");
      const reparentReq = calls2.find((c) => c.args?.[1] === "update");
      expect(reparentReq?.args).toEqual([
        "thread",
        "update",
        "child-live",
        "--parent-thread",
        "thread-2",
        "--json",
      ]);
      expect(readFileSync(join(worktreeDir, "uncommitted-notes.md"), "utf8")).toBe(
        "keep-me-intact\n",
      );
    } finally {
      box.cleanup();
    }
  });

  it("D2 Test 2: updates model and effort in-place via bb thread update with zero thread rotations", () => {
    const rules = {
      areas: ["web"],
      projects: { storefront: { area: "web", repos: [] } },
      accounts: [{ id: "claude-1", provider: "acp-claude-1", enabled: true }],
      routing: [
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "claude-1", model: "sonnet", effort: "medium" },
        },
      ],
    };
    const seat = {
      installation: "acme",
      seat: "s-arch",
      role: "architect",
      binding: { kind: "field", field: "project", value: "storefront" } as const,
    };
    const calls: WorldProcessRequest[] = [];
    const powers: WorldPowers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({
        rules,
        seats: [
          {
            id: "s-arch",
            role: "architect",
            phase: "active",
            binding: { kind: "field", field: "project", value: "storefront" },
            eligibleFor: [],
            labels: {},
            holder: {
              runner: "bb",
              thread: "thread-arch-1",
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
        return processResult(0, '{"ok":true}');
      },
    };

    const report = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat,
        prompt: "Review updated constraints",
        ref: "thread-arch-1",
        options: { project: "p1" },
      },
      powers,
    );
    expect(report.ref).toBe("thread-arch-1");
    expect(report.state).toBe("working");
    expect(report.holder).toMatchObject({
      account: "claude-1",
      provider: "acp-claude-1",
      model: "sonnet",
      effort: "medium",
      routedModel: "sonnet",
      routedEffort: "medium",
    });
    expect(calls.map((c) => c.args)).toEqual([
      [
        "thread",
        "update",
        "thread-arch-1",
        "--model",
        "sonnet",
        "--reasoning-level",
        "medium",
        "--json",
      ],
      ["thread", "tell", "thread-arch-1", "--mode", "queue", "--message-file", "-"],
    ]);
  });

  it("D2 Test 3: blind reviewer resolves updated routing from unfiltered powers.read.rules()", () => {
    const box = createWorkspaceBox();
    try {
      const remote = box.origin("app");
      const rules = {
        areas: ["web"],
        projects: {
          storefront: { area: "web", repos: [{ id: "app", remote, defaultBranch: "main" }] },
        },
        accounts: [
          { id: "claude-1", provider: "acp-claude-1", enabled: true },
          {
            id: "claude-2",
            provider: "acp-claude-2",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "high",
            enabled: true,
          },
        ],
        routing: [
          { match: {}, prefer: { account: "claude-1" } },
          { match: { role: "reviewer" }, prefer: { account: "claude-2" } },
        ],
      };
      // Blind reading case only exposes project/round/head (no parent outcome or sibling seats).
      const blindCase = makeCase("c-reading-1", "reading", {
        project: "storefront",
        reader: "reviewer",
        round: "r1",
        head: "deadbeef",
      });
      const reviewerSeat = {
        installation: "acme",
        seat: "s-rev-1",
        role: "reviewer",
        binding: { kind: "case", case_id: "c-reading-1" } as const,
      };
      const woke = bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: reviewerSeat,
          prompt: "Cold review",
          options: { project: "p1" },
        },
        box.powers({ rules, cases: [blindCase] }),
      );
      const spawnCall = box.bbCalls.find((c) => c.args?.[1] === "spawn");
      expect(flagArgOf(spawnCall?.args, "--provider")).toBe("acp-claude-2");
      expect(flagArgOf(spawnCall?.args, "--model")).toBe("claude-sonnet-4-6");
      expect(flagArgOf(spawnCall?.args, "--reasoning-level")).toBe("high");
      expect(woke.holder).toMatchObject({
        account: "claude-2",
        routedPrefer: "claude-2",
        provider: "acp-claude-2",
        model: "claude-sonnet-4-6",
        effort: "high",
      });
    } finally {
      box.cleanup();
    }
  });
});
