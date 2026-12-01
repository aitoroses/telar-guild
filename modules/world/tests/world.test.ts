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
  guildObservers,
  guildRosterGrants,
  guildWorld,
  type GuildRunnerId,
  type GuildRunners,
  type RunnerSurface,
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
    expect(world.observers.productionObserve?.observer).toBe("telar.std/observe/http-status/1");
    expect(world.observers.healthObserve?.observer).toBe("telar.std/observe/command/1");
    expect(world.grants).toEqual(guildRosterGrants(admitted.success));
    expect(world.runners).toBe(GUILD_RUNNERS);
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
