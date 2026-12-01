import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  kindId,
  projectId,
  repoId,
  secretRef,
  testConfigInput,
  type CiAccess,
  type RepoDraft,
} from "../../config/index.ts";
import { GUILD_RUNNERS, guildObservers, guildRosterGrants, guildWorld } from "../index.ts";

const githubRepo = (id: string, ciAccess: CiAccess): RepoDraft => ({
  id: repoId(id),
  remote: `git@github.com:acme/${id}.git`,
  defaultBranch: "main",
  idealPath: "IDEAL.md",
  ci: { _tag: "Checks", requiredChecks: ["ci"] },
  ciAccess,
  productionCheck: {
    _tag: "Endpoint",
    url: `https://${id}.example.com/health`,
    expectStatus: 200,
  },
});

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
                ciAccess: { _tag: "Public" },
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
    expect(world.observers.productionObserve?.observer).toBe("telar.std/observe/http-status/1");
    expect(world.observers.healthObserve?.observer).toBe("telar.std/observe/command/1");
    expect(world.grants).toEqual(guildRosterGrants(admitted.success));
    expect(world.runners).toBe(GUILD_RUNNERS);
  });

  it("binds a repo's ciAccess token to its ci.green entry and the GitHub grant only", () => {
    const token: CiAccess = { _tag: "Token", secretRef: secretRef("gh_token") };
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
              githubRepo("api", token),
              githubRepo("web", token),
              githubRepo("site", { _tag: "Public" }),
            ],
          },
        ],
      }),
    );
    if (Result.isFailure(admitted)) throw new Error(JSON.stringify(admitted.failure));

    const byRepo = guildObservers(admitted.success).ciObserve?.params["byRepo"];
    expect(byRepo).toMatchObject({
      api: { secretRef: "gh_token" },
      web: { secretRef: "gh_token" },
    });
    expect(byRepo).not.toHaveProperty("site.secretRef");

    const network = guildRosterGrants(admitted.success)["telar.std"]?.network ?? [];
    expect(network.filter((g) => g.secrets !== undefined)).toEqual([
      expect.objectContaining({
        authority: "api.github.com",
        pathPrefixes: ["/repos/"],
        secrets: ["gh_token"],
      }),
    ]);

    const overridden = guildRosterGrants(admitted.success, {
      githubApi: { authority: "api.github.com", methods: ["GET"], secrets: ["own"] },
    })["telar.std"]?.network?.[0];
    expect(overridden?.secrets).toEqual(["own", "gh_token"]);
  });
});
