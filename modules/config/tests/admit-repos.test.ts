import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import { admitGuildConfig, areaId, kindId, projectId, repoId, testConfigInput } from "../index.ts";

describe("admitGuildConfig repo, remote, CI, and docs admission", () => {
  it("refuses LogQuery without command with path and fix, and admits repo measureCommand", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");

    const missingCommand = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              productionCheck: { _tag: "LogQuery", source: "logs", query: "status=ok" },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(missingCommand)).toBe(true);
    if (Result.isFailure(missingCommand)) {
      expect(missingCommand.failure).toContainEqual(
        expect.objectContaining({
          stage: "schema",
          path: ["projects", 0, "repos", 0, "productionCheck", "command"],
          code: "MissingField",
        }),
      );
      const err = missingCommand.failure.find((e) => e.path.at(-1) === "command");
      expect(err?.fix).toContain("command");
    }

    const withMeasure = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              measureCommand: ["just", "measure"],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(withMeasure)).toBe(true);
    if (Result.isSuccess(withMeasure)) {
      expect(withMeasure.success.projects[0]?.repos[0]?.data.measureCommand).toEqual([
        "just",
        "measure",
      ]);
    }
  });

  it("refuses non-owner/name remote with CI checks, invalid Endpoint URL, and mixed Endpoint+LogQuery projects", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");

    const badRemote = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              remote: "/local/path/api",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(badRemote)).toBe(true);
    if (Result.isFailure(badRemote)) {
      expect(badRemote.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "remote"],
          code: "InvalidRepoRemote",
        }),
      );
      expect(badRemote.failure[0]?.fix).toContain("owner/repo");
    }

    const localNoCi = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              remote: "/local/path/api",
              ci: { _tag: "NotApplicable", reason: "local repo" },
              productionCheck: { _tag: "NotProductionReady", reason: "local" },
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(localNoCi)).toBe(true);

    const gitlabWithCi = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              remote: "https://gitlab.com/acme/app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(gitlabWithCi)).toBe(true);
    if (Result.isFailure(gitlabWithCi)) {
      expect(gitlabWithCi.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "remote"],
          code: "InvalidRepoRemote",
        }),
      );
    }

    const sshGithubWithCi = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              remote: "ssh://git@github.com/acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(sshGithubWithCi)).toBe(true);

    const badUrl = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              productionCheck: { _tag: "Endpoint", url: "not-a-url", expectStatus: 200 },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(badUrl)).toBe(true);
    if (Result.isFailure(badUrl)) {
      expect(badUrl.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "productionCheck", "url"],
          code: "InvalidEndpointUrl",
        }),
      );
      expect(badUrl.failure[0]?.fix).toContain("https://");
    }

    const mixedObservers = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("web"),
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("web-repo"),
              productionCheck: {
                _tag: "Endpoint",
                url: "https://web.example.invalid/health",
                expectStatus: 200,
              },
            },
          ],
        },
        {
          ...baseProj,
          id: projectId("worker"),
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("worker-repo"),
              productionCheck: {
                _tag: "LogQuery",
                source: "logs",
                query: "ok",
                command: ["log-check"],
              },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(mixedObservers)).toBe(true);
    if (Result.isFailure(mixedObservers)) {
      expect(mixedObservers.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 1, "repos", 0, "productionCheck"],
          code: "MixedProductionCheckObservers",
        }),
      );
      expect(mixedObservers.failure[0]?.fix).toContain("Endpoint");
    }
  });

  it("refuses one repo id naming different remotes across projects, and admits two projects sharing the same remote", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");

    const conflicting = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("alpha"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/alpha.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          ...baseProj,
          id: projectId("beta"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/beta.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(conflicting)).toBe(true);
    if (Result.isFailure(conflicting)) {
      expect(conflicting.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 1, "repos", 0, "id"],
          code: "DuplicateRepoId",
        }),
      );
      const err = conflicting.failure.find((e) => e.code === "DuplicateRepoId");
      expect(err?.fix.toLowerCase()).toContain("rename one of the repos");
    }

    const sharedRemote = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("alpha"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/shared.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          ...baseProj,
          id: projectId("beta"),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("app"),
              remote: "git@github.com:org/shared.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(sharedRemote)).toBe(true);
  });

  it("refuses a repo id shared across projects with different measureCommand settings", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing fixture");
    type Measure = readonly [string, ...string[]] | undefined;
    const admitShared = (alpha: Measure, beta: Measure) =>
      admitGuildConfig({
        ...base,
        projects: [
          { id: "alpha", measure: alpha },
          { id: "beta", measure: beta },
        ].map(({ id, measure }) => ({
          ...baseProj,
          id: projectId(id),
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("shared-lib"),
              remote: "git@github.com:org/shared-lib.git",
              productionCheck: { _tag: "NotProductionReady" as const, reason: "test" },
              ...(measure === undefined ? {} : { measureCommand: measure }),
            },
          ],
        })),
      });
    const expectConflict = (alpha: Measure, beta: Measure, reason: string) => {
      const admitted = admitShared(alpha, beta);
      expect(Result.isFailure(admitted)).toBe(true);
      if (Result.isFailure(admitted)) {
        expect(admitted.failure).toEqual([
          {
            stage: "semantic",
            path: ["projects", 1, "repos", 0, "measureCommand"],
            code: "ConflictingRepoMeasureCommand",
            reason,
            fix: 'Set the same measureCommand on repo "shared-lib" in projects "alpha" and "beta", or remove it from both',
          },
        ]);
      }
    };

    expectConflict(
      ["just", "measure"],
      undefined,
      'Repo "shared-lib" is declared by project "alpha" with measureCommand ["just","measure"] and by project "beta" with measureCommand none',
    );
    expectConflict(
      undefined,
      ["just", "measure"],
      'Repo "shared-lib" is declared by project "alpha" with measureCommand none and by project "beta" with measureCommand ["just","measure"]',
    );
    expectConflict(
      ["just", "measure"],
      ["just", "measure-fast"],
      'Repo "shared-lib" is declared by project "alpha" with measureCommand ["just","measure"] and by project "beta" with measureCommand ["just","measure-fast"]',
    );
    expect(Result.isSuccess(admitShared(["just", "measure"], ["just", "measure"]))).toBe(true);
    expect(Result.isSuccess(admitShared(undefined, undefined))).toBe(true);
  });

  it("defaults omitted project.area on single-area configs and requires it on multi-area configs", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    if (baseProj === undefined) throw new Error("missing base project");
    const { area: _omitted, ...projWithoutArea } = baseProj;

    const singleArea = admitGuildConfig({
      ...base,
      accounts: base.accounts.map(({ allowedAreas: _a, ...rest }) => rest),
      areas: [{ id: areaId("acme") }],
      projects: [projWithoutArea],
    });
    expect(Result.isSuccess(singleArea)).toBe(true);
    if (Result.isSuccess(singleArea)) {
      expect(singleArea.success.projects[0]?.data.area).toBe("acme");
    }

    const multiArea = admitGuildConfig({
      ...base,
      accounts: base.accounts.map(({ allowedAreas: _a, ...rest }) => rest),
      areas: [{ id: areaId("web") }, { id: areaId("infra") }],
      projects: [projWithoutArea],
    });
    expect(Result.isFailure(multiArea)).toBe(true);
    if (Result.isFailure(multiArea)) {
      expect(multiArea.failure).toContainEqual(
        expect.objectContaining({
          path: ["projects", 0, "area"],
          code: "MissingField",
        }),
      );
      const err = multiArea.failure.find((e) => e.path.join(".") === "projects.0.area");
      expect(err?.fix).toContain("infra");
      expect(err?.fix).toContain("web");
    }
  });

  it("admits flexible RepoCiConfig selectors and refuses empty selectors or minChecks without allReported", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    const withCi = (ci: unknown) =>
      admitGuildConfig({
        ...base,
        projects: [{ ...baseProj, repos: [{ ...baseRepo, ci }] }],
      });

    // Valid forms
    expect(Result.isSuccess(withCi({ _tag: "Checks", requiredPrefixes: ["test / "] }))).toBe(true);
    expect(Result.isSuccess(withCi({ _tag: "Checks", allReported: true }))).toBe(true);
    expect(
      Result.isSuccess(
        withCi({
          _tag: "Checks",
          requiredChecks: ["lint"],
          requiredPrefixes: ["build / "],
          allReported: true,
          minChecks: 2,
          exclude: ["flaky-job"],
        }),
      ),
    ).toBe(true);

    // Invalid: no selector at all
    const emptyChecks = withCi({ _tag: "Checks" });
    expect(Result.isFailure(emptyChecks)).toBe(true);
    if (Result.isFailure(emptyChecks)) {
      expect(emptyChecks.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "ci"],
          code: "InvalidValue",
        }),
      );
    }

    // Invalid: allReported: false with no other selector
    expect(Result.isFailure(withCi({ _tag: "Checks", allReported: false }))).toBe(true);

    // Invalid: minChecks without allReported: true
    const badMinChecks = withCi({ _tag: "Checks", requiredChecks: ["ci"], minChecks: 2 });
    expect(Result.isFailure(badMinChecks)).toBe(true);
    if (Result.isFailure(badMinChecks)) {
      expect(badMinChecks.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "ci", "minChecks"],
          code: "InvalidValue",
        }),
      );
    }

    // Invalid: minChecks < 1, empty requiredPrefixes, empty exclude entry
    expect(Result.isFailure(withCi({ _tag: "Checks", allReported: true, minChecks: 0 }))).toBe(
      true,
    );
    expect(Result.isFailure(withCi({ _tag: "Checks", requiredPrefixes: [] }))).toBe(true);
    expect(Result.isFailure(withCi({ _tag: "Checks", allReported: true, exclude: [""] }))).toBe(
      true,
    );
  });

  it("admits valid repo docsPath, defaults docs kind to 'docs', and rejects unsafe paths", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    // Opt-in docsPath on a service repo
    const explicit = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, docsPath: "docs" }] }],
    });
    expect(Result.isSuccess(explicit)).toBe(true);
    if (Result.isSuccess(explicit)) {
      expect(explicit.success.projects[0]?.repos[0]?.data.docsPath).toBe("docs");
    }

    // Nested docsPath
    const nested = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, docsPath: "packages/site/docs" }] }],
    });
    expect(Result.isSuccess(nested)).toBe(true);
    if (Result.isSuccess(nested)) {
      expect(nested.success.projects[0]?.repos[0]?.data.docsPath).toBe("packages/site/docs");
    }

    // docs project kind defaults docsPath to "docs"
    const docsKind = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          kinds: [kindId("docs")],
          productionReady: false,
          repos: [
            {
              id: baseRepo.id,
              remote: baseRepo.remote,
              defaultBranch: baseRepo.defaultBranch,
              idealPath: baseRepo.idealPath,
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(docsKind)).toBe(true);
    if (Result.isSuccess(docsKind)) {
      expect(docsKind.success.projects[0]?.repos[0]?.data.docsPath).toBe("docs");
    }

    // Unsafe paths rejected at schema stage
    for (const badPath of [
      "",
      "   ",
      " docs",
      "docs ",
      ".",
      "./docs",
      "docs/.",
      "..",
      "../docs",
      "docs/../other",
      "/docs",
      "docs/",
      "docs//api",
      "docs\\api",
      "docs\0api",
      "docs\napi",
      "docs\tapi",
      "docs\x7fapi",
      "docs\u0085api",
      "docs\u009fapi",
    ]) {
      const bad = admitGuildConfig({
        ...base,
        projects: [{ ...baseProj, repos: [{ ...baseRepo, docsPath: badPath }] }],
      });
      expect(Result.isFailure(bad), JSON.stringify(badPath)).toBe(true);
      if (Result.isFailure(bad)) {
        expect(bad.failure, JSON.stringify(badPath)).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["projects", 0, "repos", 0, "docsPath"],
            code: "InvalidValue",
          }),
        );
      }
    }
  });

  it("admits optional boolean repo.releases and refuses non-boolean values", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    const omitted = admitGuildConfig(base);
    expect(Result.isSuccess(omitted)).toBe(true);
    if (Result.isSuccess(omitted)) {
      expect(omitted.success.projects[0]?.repos[0]?.data.releases).toBeUndefined();
    }

    const optOut = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, releases: false }] }],
    });
    expect(Result.isSuccess(optOut)).toBe(true);
    if (Result.isSuccess(optOut)) {
      expect(optOut.success.projects[0]?.repos[0]?.data.releases).toBe(false);
    }

    const bad = admitGuildConfig({
      ...base,
      projects: [{ ...baseProj, repos: [{ ...baseRepo, releases: "false" }] }],
    });
    expect(Result.isFailure(bad)).toBe(true);
    if (Result.isFailure(bad)) {
      expect(bad.failure).toContainEqual(
        expect.objectContaining({
          stage: "schema",
          path: ["projects", 0, "repos", 0, "releases"],
          code: "InvalidType",
        }),
      );
    }
  });
});
