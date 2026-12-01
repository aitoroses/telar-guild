import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  kindId,
  projectId,
  repoId,
  testConfigInput,
} from "../../config/index.ts";
import { GUILD_RUNNERS, guildObservers, guildRosterGrants, guildWorld } from "../index.ts";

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
