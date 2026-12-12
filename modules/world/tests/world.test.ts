import * as Result from "effect/Result";
import { CLAUDE_CODE_RUNNER_ID } from "telar/std";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  kindId,
  projectId,
  repoId,
  testConfigInput,
} from "../../config/index.ts";
import {
  BB_RUNNER_ID,
  DEFAULT_GUILD_SEATING,
  GUILD_RUNNERS,
  GUILD_RUNNER_SURFACES,
  INTERACTIVE_GUILD_ROLES,
  admitRunnerSurfaces,
  decideRoutedFollowUp,
  guildObservers,
  guildRosterGrants,
  guildWorld,
  readBbSeatRoute,
  routedHolderFields,
  type AdoptedRoutingRules,
  type GuildRunnerId,
  type GuildRunners,
  type RunnerSurface,
  GUILD_ACP_RUNTIME_ID,
} from "../index.ts";

describe("guildWorld", () => {
  it("combines observers, grants, and runners from admitted config", () => {
    const admitted = admitGuildConfig(
      testConfigInput({
        projects: [
          {
            id: projectId("app"),
            area: areaId("core"),
            kinds: [kindId("service")],
            doneWhen: "App builds and passes checks",
            productionReady: true,
            repos: [
              {
                id: repoId("app-repo"),
                remote: "git@github.com:acme/app.git",
                defaultBranch: "main",
                idealPath: "IDEAL.md",
                ci: { _tag: "Checks", requiredChecks: ["ci"] },
                productionCheck: {
                  _tag: "Endpoint",
                  url: "https://app.example.com/health",
                  expectStatus: 200,
                },
                measureCommand: ["just", "measure"],
              },
            ],
          },
        ],
      }),
    );
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;

    const world = guildWorld(admitted.success);
    expect(world.observers).toEqual(guildObservers(admitted.success));
    expect(world.observers.ciObserve?.observer).toBe("telar.std/observe/github-checks/1");
    expect(world.observers.mergedObserve?.observer).toBe("telar.std/observe/github-pull/1");
    expect(world.observers.releaseObserve?.observer).toBe(
      "guild/observe/github-release-contains/1",
    );
    expect(world.observers.prodSizeObserve?.observer).toBe("guild/observe/github-pr-prod-size/1");
    expect(world.observers.productionObserve?.observer).toBe("telar.std/observe/http-status/1");
    expect(world.observers.healthObserve?.observer).toBe("telar.std/observe/command/1");
    expect(world.grants).toEqual(guildRosterGrants(admitted.success));
    expect(world.grants["guild"]?.read).toBe(true);
    expect(world.grants["guild"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET", "PATCH"],
        pathPrefixes: ["/repos/"],
        secrets: ["github:token"],
      },
    ]);
    // Loopback http test servers omit github:token and forward apiScheme/apiAuthority to observers
    const loopbackApi = {
      scheme: "http" as const,
      authority: "127.0.0.1:43210",
      methods: ["GET"] as const,
      pathPrefixes: ["/repos/"] as const,
    };
    const loopbackWorld = guildWorld(admitted.success, { grants: { githubApi: loopbackApi } });
    expect(loopbackWorld.grants["guild"]?.network).toEqual([
      {
        scheme: "http",
        authority: "127.0.0.1:43210",
        methods: ["GET", "PATCH"],
        pathPrefixes: ["/repos/"],
      },
    ]);
    expect(loopbackWorld.observers.prodSizeObserve?.params["apiScheme"]).toBe("http");
    expect(loopbackWorld.observers.prodSizeObserve?.params["apiAuthority"]).toBe("127.0.0.1:43210");
    expect(loopbackWorld.observers.releaseObserve?.params["apiScheme"]).toBe("http");
    expect(loopbackWorld.observers.releaseObserve?.params["apiAuthority"]).toBe("127.0.0.1:43210");
    expect(world.grants["telar.std"]?.network?.[0]?.methods).toEqual(["GET"]);
    // Even when every role is manual, guild keeps read and GitHub API GET+PATCH network grants
    const manualGrants = guildRosterGrants(admitted.success, undefined, {
      roles: {
        user: { manual: true },
        "chief-of-staff": { manual: true },
        area: { manual: true },
        "area-architect": { manual: true },
        topic: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        verifier: { manual: true },
        reviewer: { manual: true },
        architect: { manual: true },
        retro: { manual: true },
        gardener: { manual: true },
      },
    });
    expect(manualGrants["guild"]?.read).toBe(true);
    expect(manualGrants["guild"]?.network).toEqual(world.grants["guild"]?.network);
    expect(manualGrants["telar.std"]?.network?.[0]?.methods).toEqual(["GET"]);
    expect(world.runners).toBe(GUILD_RUNNERS);
  });

  it("forwards flexible RepoCiConfig fields to github-checks observer and wires telar.std repos root for measureCommand", () => {
    const withMeasure = admitGuildConfig(
      testConfigInput({
        projects: [
          {
            id: projectId("app"),
            area: areaId("core"),
            kinds: [kindId("service")],
            doneWhen: "App builds and passes checks",
            productionReady: false,
            repos: [
              {
                id: repoId("app-default"),
                remote: "git@github.com:acme/app-default.git",
                defaultBranch: "main",
                idealPath: "IDEAL.md",
                measureCommand: ["just", "measure"],
              },
              {
                id: repoId("app-matrix"),
                remote: "git@github.com:acme/app-matrix.git",
                defaultBranch: "trunk",
                idealPath: "IDEAL.md",
                ci: {
                  _tag: "Checks",
                  requiredChecks: ["lint"],
                  requiredPrefixes: ["test / "],
                  allReported: true,
                  minChecks: 2,
                  exclude: ["flaky"],
                },
              },
            ],
          },
        ],
      }),
    );
    expect(Result.isSuccess(withMeasure)).toBe(true);
    if (Result.isFailure(withMeasure)) return;

    const observers = guildObservers(withMeasure.success);
    expect(observers.ciObserve).toEqual({
      observer: "telar.std/observe/github-checks/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        after: { $check: "after" },
        at: { $check: "at" },
        failOnMergeConflict: true,
        byRepo: {
          "app-default": {
            owner: "acme",
            name: "app-default",
            base: "main",
            allReported: true,
            minChecks: 1,
          },
          "app-matrix": {
            owner: "acme",
            name: "app-matrix",
            base: "trunk",
            required: ["lint"],
            requiredPrefixes: ["test / "],
            allReported: true,
            minChecks: 2,
            exclude: ["flaky"],
          },
        },
      },
    });
    expect(observers.mergedObserve?.params["byRepo"]).toEqual({
      "app-default": { owner: "acme", name: "app-default", base: "main" },
      "app-matrix": { owner: "acme", name: "app-matrix", base: "trunk" },
    });
    expect(observers.releaseObserve?.params["byRepo"]).toEqual({
      "app-default": { owner: "acme", name: "app-default", base: "main" },
      "app-matrix": { owner: "acme", name: "app-matrix", base: "trunk" },
    });

    const grantsWithMeasure = guildRosterGrants(withMeasure.success);
    expect(grantsWithMeasure["telar.std"]?.roots).toEqual([{ root: "repos" }]);
    expect(grantsWithMeasure["guild"]?.roots).toEqual([
      { root: "home" },
      { root: "repos" },
      { root: "workspaces" },
      { root: "cache" },
    ]);
    expect(grantsWithMeasure["guild"]?.files).toEqual([
      { root: "workspaces", mode: "read-write" },
      { root: "cache", mode: "read-write" },
    ]);

    // Preserves telar.std repos root even when claude-code runner is also seated
    const grantsWithClaude = guildRosterGrants(withMeasure.success, undefined, {
      runner: BB_RUNNER_ID,
      roles: { builder: { runner: CLAUDE_CODE_RUNNER_ID } },
    });
    expect(grantsWithClaude["telar.std"]?.roots).toEqual([{ root: "repos" }]);

    // Omits telar.std repos root when no repo configures measureCommand
    const withoutMeasure = admitGuildConfig(
      testConfigInput({
        projects: [
          {
            id: projectId("app"),
            area: areaId("core"),
            kinds: [kindId("service")],
            doneWhen: "App builds and passes checks",
            productionReady: false,
            repos: [
              {
                id: repoId("app-only"),
                remote: "git@github.com:acme/app-only.git",
                defaultBranch: "main",
                idealPath: "IDEAL.md",
              },
            ],
          },
        ],
      }),
    );
    expect(Result.isSuccess(withoutMeasure)).toBe(true);
    if (Result.isFailure(withoutMeasure)) return;
    expect(guildRosterGrants(withoutMeasure.success)["telar.std"]?.roots).toBeUndefined();
  });
});

describe("admitRunnerSurfaces", () => {
  it("classifies guild runners and refuses headless runners on interactive roles", () => {
    expect(GUILD_RUNNER_SURFACES).toEqual({
      [BB_RUNNER_ID]: "interactive",
      [CLAUDE_CODE_RUNNER_ID]: "headless",
    });
    expect(INTERACTIVE_GUILD_ROLES).toEqual(["chief-of-staff", "area", "area-architect", "topic"]);

    expect(admitRunnerSurfaces(DEFAULT_GUILD_SEATING)).toEqual([]);
    expect(DEFAULT_GUILD_SEATING.onStuckRole).toBe("chief-of-staff");

    const headlessDefault = admitRunnerSurfaces({ runner: CLAUDE_CODE_RUNNER_ID });
    expect(headlessDefault).toEqual(
      INTERACTIVE_GUILD_ROLES.map((role) => ({
        path: "seating.runner",
        message: `HEADLESS_INTERACTIVE_ROLE: role "${role}" interacts with people and cannot use headless runner "${CLAUDE_CODE_RUNNER_ID}"`,
        fix: `Set seating.roles["${role}"].runner to an interactive runner (${BB_RUNNER_ID}) or set seating.roles["${role}"].manual = true.`,
      })),
    );

    const explicitOverride = admitRunnerSurfaces({
      runner: BB_RUNNER_ID,
      roles: {
        "chief-of-staff": { runner: CLAUDE_CODE_RUNNER_ID },
      },
    });
    expect(explicitOverride).toEqual([
      {
        path: "seating.roles.chief-of-staff.runner",
        message: `HEADLESS_INTERACTIVE_ROLE: role "chief-of-staff" interacts with people and cannot use headless runner "${CLAUDE_CODE_RUNNER_ID}"`,
        fix: `Set seating.roles["chief-of-staff"].runner to an interactive runner (${BB_RUNNER_ID}) or set seating.roles["chief-of-staff"].manual = true.`,
      },
    ]);

    const hybrid = admitRunnerSurfaces({
      runner: CLAUDE_CODE_RUNNER_ID,
      roles: {
        "chief-of-staff": { runner: BB_RUNNER_ID },
        area: { manual: true },
        "area-architect": { runner: BB_RUNNER_ID },
        topic: { manual: true },
        builder: { runner: CLAUDE_CODE_RUNNER_ID },
      },
    });
    expect(hybrid).toEqual([]);

    const profile = { runtime: GUILD_ACP_RUNTIME_ID, account: "primary", cfg: {} } as const;
    const onProfiles = admitRunnerSurfaces({
      runner: CLAUDE_CODE_RUNNER_ID,
      roles: {
        "chief-of-staff": { profile },
        area: { profiles: [profile] },
        "area-architect": { manual: true },
        topic: { manual: true },
      },
    });
    expect(onProfiles).toEqual([]);
  });

  it("classifies every runner in GUILD_RUNNERS with matching keys", () => {
    const surfaceKeys = Object.keys(GUILD_RUNNER_SURFACES).toSorted();
    const runnerIds = GUILD_RUNNERS.map((runner) => runner.id).toSorted();
    expect(surfaceKeys).toEqual(runnerIds);

    for (const runner of GUILD_RUNNERS) {
      const id: GuildRunnerId = runner.id;
      const surface: RunnerSurface = GUILD_RUNNER_SURFACES[id];
      expect(surface === "interactive" || surface === "headless").toBe(true);
    }

    type AssertExact<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : false;
    const surfacesMatchRunners: AssertExact<
      GuildRunners[number]["id"],
      keyof typeof GUILD_RUNNER_SURFACES
    > = true;
    const idMatchesRunners: AssertExact<GuildRunners[number]["id"], GuildRunnerId> = true;
    expect(surfacesMatchRunners).toBe(true);
    expect(idMatchesRunners).toBe(true);
  });
});

describe("federation opt-in", () => {
  it("omits instances grant and instanceCaseObserve by default and grants instances: ['*'] when federation: true", () => {
    const isolated = admitGuildConfig(testConfigInput());
    expect(Result.isSuccess(isolated)).toBe(true);
    if (Result.isFailure(isolated)) return;
    expect(isolated.success.data.federation).toBe(false);
    expect(guildRosterGrants(isolated.success)["telar.std"]?.instances).toBeUndefined();
    expect(guildObservers(isolated.success).instanceCaseObserve).toBeUndefined();

    const explicitFalse = admitGuildConfig(testConfigInput({ federation: false }));
    expect(Result.isSuccess(explicitFalse)).toBe(true);
    if (Result.isFailure(explicitFalse)) return;
    expect(explicitFalse.success.data.federation).toBe(false);
    expect(guildRosterGrants(explicitFalse.success)["telar.std"]?.instances).toBeUndefined();
    expect(guildObservers(explicitFalse.success).instanceCaseObserve).toBeUndefined();

    const federated = admitGuildConfig(testConfigInput({ federation: true }));
    expect(Result.isSuccess(federated)).toBe(true);
    if (Result.isFailure(federated)) return;
    expect(federated.success.data.federation).toBe(true);
    expect(guildRosterGrants(federated.success)["telar.std"]?.instances).toEqual(["*"]);
    expect(guildObservers(federated.success).instanceCaseObserve).toEqual({
      observer: "telar.std/observe/instance-case/1",
      params: {
        instance: { $check: "instance" },
        case: { $check: "case" },
        failStates: { $check: "failStates" },
      },
    });
  });
});

describe("routing policy boundary", () => {
  it("decides follow-up wakes from typed CurrentSeatRoute and decodes/encodes bb holder fields at the bb boundary", () => {
    const rule = {
      match: { role: "builder" },
      prefer: { account: "primary", model: "claude-opus-5-5", effort: "high" as const },
      fallback: [{ account: "backup", model: "claude-sonnet-5-5", effort: "medium" as const }],
    };
    const rules: AdoptedRoutingRules = {
      projectAreas: { app: "core" },
      accounts: new Map([
        ["primary", { id: "primary", provider: "anthropic", enabled: true }],
        ["backup", { id: "backup", provider: "anthropic", enabled: true }],
      ]),
      routing: [rule],
    };
    const seat = {
      installation: "demo",
      seat: "s-000001",
      role: "builder",
      binding: { kind: "case" as const, case_id: "c-000001" },
    };

    const holder = routedHolderFields(
      { account: "primary", provider: "anthropic", model: "claude-sonnet-5-5" },
      "primary",
      { backup: "2026-12-11T20:00:00Z" },
      true,
    );
    expect(holder).toEqual({
      account: "primary",
      routedAccount: "primary",
      routedPrefer: "primary",
      routedModel: "claude-sonnet-5-5",
      routedEffort: "(none)",
      effort: "(none)",
      failedAccounts: '{"backup":"2026-12-11T20:00:00Z"}',
    });

    const decoded = readBbSeatRoute({ ...holder, provider: "anthropic" });
    expect(decoded).toEqual({
      account: "primary",
      provider: "anthropic",
      prefer: "primary",
      model: "claude-sonnet-5-5",
    });

    const stay = decideRoutedFollowUp({
      seat,
      rule,
      rules,
      context: { role: "builder", project: "app", area: "core" },
      current: decoded,
      failedAccounts: {},
      previousFailedAccounts: { backup: "2026-12-11T20:00:00Z" },
    });
    expect(stay).toEqual({
      kind: "stay",
      candidate: {
        account: "primary",
        provider: "anthropic",
        model: "claude-opus-5-5",
        effort: "high",
      },
      routedPrefer: "primary",
      modelChanged: true,
      effortChanged: true,
      failedAccounts: {},
      failedAccountsChanged: true,
    });

    const migrate = decideRoutedFollowUp({
      seat,
      rule,
      rules,
      context: { role: "builder", project: "app", area: "core" },
      current: decoded,
      failedAccounts: { primary: "2026-12-11T21:00:00Z" },
    });
    expect(migrate).toEqual({
      kind: "migrate",
      candidate: {
        account: "backup",
        provider: "anthropic",
        model: "claude-sonnet-5-5",
        effort: "medium",
      },
      routedPrefer: "primary",
      reason: "account-failover:primary->backup",
      failedAccounts: { primary: "2026-12-11T21:00:00Z" },
    });
  });
});
