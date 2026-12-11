import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import * as configApi from "../index.ts";
import {
  accountId,
  admitGuildConfig,
  areaId,
  projectId,
  providerId,
  repoId,
  testConfigInput,
} from "../index.ts";

function boundedBuilderRule(maxEstimatedLines: unknown) {
  return {
    match: { role: "builder", maxEstimatedLines },
    prefer: { account: accountId("account-primary") },
  };
}

describe("admitGuildConfig accounts, routing, and workspace cache admission", () => {
  it("admits extended accounts[] (5-level effort, providerOptions, enabled) and scoped routing[]", () => {
    const base = testConfigInput();
    const res = admitGuildConfig({
      ...base,
      accounts: [
        {
          id: accountId("account-primary"),
          provider: providerId("provider-a"),
          defaultModel: "model-opus",
          defaultEffort: "xhigh",
          providerOptions: { mode: "bypassPermissions", profile: "strict" },
          cap: 0.9,
          allowedAreas: [areaId("core"), areaId("platform")],
          enabled: true,
        },
        {
          id: accountId("account-backup"),
          provider: providerId("provider-b"),
          defaultModel: "model-sonnet",
          defaultEffort: "max",
          cap: 0.5,
          enabled: false,
        },
      ],
      routing: [
        {
          match: {},
          prefer: { account: accountId("account-primary") },
          fallback: [{ account: accountId("account-backup"), model: "model-fast", effort: "low" }],
        },
        {
          match: { area: areaId("core"), role: "architect" },
          prefer: { account: accountId("account-primary"), model: "model-opus", effort: "max" },
        },
        {
          match: { project: projectId("demo-app"), topicKind: "subject", role: "builder" },
          prefer: { account: accountId("account-primary"), effort: "xhigh" },
          fallback: [{ account: accountId("account-backup") }],
        },
      ],
    });
    expect(Result.isSuccess(res)).toBe(true);
    if (Result.isSuccess(res)) {
      expect(res.success.data.accounts[0]?.providerOptions).toEqual({
        mode: "bypassPermissions",
        profile: "strict",
      });
      expect(res.success.data.accounts[0]?.defaultEffort).toBe("xhigh");
      expect(res.success.data.accounts[1]?.defaultEffort).toBe("max");
      expect(res.success.data.accounts[1]?.enabled).toBe(false);
      expect(res.success.data.routing).toHaveLength(3);
    }
  });

  it("rejects prototype-polluting and invalid keys in accounts[].providerOptions with InvalidValue", () => {
    const base = testConfigInput();
    const acct0 = base.accounts[0];
    if (acct0 === undefined) throw new Error("missing base account");

    const nonEnumProto: Record<string, string> = {};
    Object.defineProperty(nonEnumProto, "__proto__", { value: "x" });
    const nonEnumCtor: Record<string, string> = {};
    Object.defineProperty(nonEnumCtor, "constructor", { value: "x" });
    const nonEnumPrototype: Record<string, string> = {};
    Object.defineProperty(nonEnumPrototype, "prototype", { value: "x" });

    const cases: readonly (readonly [string, unknown])[] = [
      ["__proto__ via JSON.parse", JSON.parse('{"__proto__":"evil","mode":"ok"}')],
      ["__proto__ via computed key", { ["__proto__"]: "evil" }],
      ["non-enumerable __proto__", nonEnumProto],
      ["non-enumerable constructor", nonEnumCtor],
      ["non-enumerable prototype", nonEnumPrototype],
      ["constructor", { constructor: "evil" }],
      ["prototype", { prototype: "evil" }],
      ["key with =", { "bad=key": "val" }],
      ["key with whitespace", { "bad key": "val" }],
    ];

    for (const [label, providerOptions] of cases) {
      const res = admitGuildConfig({
        ...base,
        accounts: [{ ...acct0, providerOptions }, ...base.accounts.slice(1)],
      });
      expect(Result.isFailure(res), label).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure, label).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["accounts", 0, "providerOptions"],
            code: "InvalidValue",
          }),
        );
        const err = res.failure.find(
          (e) => e.path.join(".") === "accounts.0.providerOptions" && e.code === "InvalidValue",
        );
        expect(err?.fix, label).toContain("__proto__");
      }
    }
  });

  it("rejects unknown routing accounts, undeclared scopes, duplicate match scopes, and allowedAreas violations with exact paths", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    if (baseProj === undefined) throw new Error("missing base project");

    // 1. Unknown accounts (prefer and fallback), undeclared area and project, duplicate match scope
    const badRefs = admitGuildConfig({
      ...base,
      routing: [
        {
          match: {},
          prefer: { account: accountId("ghost-primary") },
          fallback: [
            { account: accountId("account-backup") },
            { account: accountId("ghost-fallback") },
          ],
        },
        {
          match: {},
          prefer: { account: accountId("account-primary") },
        },
        {
          match: { area: areaId("missing-area"), project: projectId("missing-project") },
          prefer: { account: accountId("account-primary") },
        },
      ],
    });
    expect(Result.isFailure(badRefs)).toBe(true);
    if (Result.isFailure(badRefs)) {
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "prefer", "account"],
          code: "UnknownAccount",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "fallback", 1, "account"],
          code: "UnknownAccount",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "match"],
          code: "DuplicateRoutingScope",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 2, "match", "area"],
          code: "UnknownArea",
        }),
      );
      expect(badRefs.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 2, "match", "project"],
          code: "UnknownProject",
        }),
      );
    }

    // 2. Duplicate partial scope independent of property order
    const dupOrder = admitGuildConfig({
      ...base,
      routing: [
        {
          match: { area: areaId("core"), role: "architect" },
          prefer: { account: accountId("account-primary") },
        },
        {
          match: { role: "architect", area: areaId("core") },
          prefer: { account: accountId("account-backup") },
        },
      ],
    });
    expect(Result.isFailure(dupOrder)).toBe(true);
    if (Result.isFailure(dupOrder)) {
      expect(dupOrder.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "match"],
          code: "DuplicateRoutingScope",
        }),
      );
    }

    // 3. allowedAreas boundary check: direct match.area and inferred from match.project (explicit + single-area default)
    const restrictedAccounts = [
      {
        id: accountId("core-only"),
        provider: providerId("provider-a"),
        cap: 0.9,
        allowedAreas: [areaId("core")],
      },
      {
        id: accountId("platform-only"),
        provider: providerId("provider-b"),
        cap: 0.5,
        allowedAreas: [areaId("platform")],
      },
    ];
    const areaViolations = admitGuildConfig({
      ...base,
      accounts: restrictedAccounts,
      routing: [
        {
          // Direct match.area violation on prefer and fallback
          match: { area: areaId("platform") },
          prefer: { account: accountId("core-only") },
          fallback: [{ account: accountId("platform-only") }, { account: accountId("core-only") }],
        },
        {
          // Inferred from match.project ("demo-app" belongs to "core")
          match: { project: projectId("demo-app") },
          prefer: { account: accountId("platform-only") },
          fallback: [{ account: accountId("platform-only") }],
        },
      ],
    });
    expect(Result.isFailure(areaViolations)).toBe(true);
    if (Result.isFailure(areaViolations)) {
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "prefer", "account"],
          code: "DisallowedAccountArea",
        }),
      );
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "fallback", 1, "account"],
          code: "DisallowedAccountArea",
        }),
      );
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "prefer", "account"],
          code: "DisallowedAccountArea",
        }),
      );
      expect(areaViolations.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 1, "fallback", 0, "account"],
          code: "DisallowedAccountArea",
        }),
      );
    }

    // 4. Single-area default project.area inferred for allowedAreas check (allowedAreas: [] blocks single area)
    const { area: _omitted, ...projWithoutArea } = baseProj;
    const singleAreaViolation = admitGuildConfig({
      ...base,
      areas: [{ id: areaId("acme") }],
      accounts: [
        {
          id: accountId("locked"),
          provider: providerId("provider-a"),
          cap: 0.8,
          allowedAreas: [],
        },
        {
          id: accountId("open"),
          provider: providerId("provider-b"),
          cap: 0.5,
        },
      ],
      projects: [projWithoutArea],
      routing: [
        {
          match: { project: projectId("demo-app") },
          prefer: { account: accountId("locked") },
        },
      ],
    });
    expect(Result.isFailure(singleAreaViolation)).toBe(true);
    if (Result.isFailure(singleAreaViolation)) {
      expect(singleAreaViolation.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["routing", 0, "prefer", "account"],
          code: "DisallowedAccountArea",
        }),
      );
    }
  });

  it("admits a size-bounded builder rule beside the unbounded one and refuses a duplicate or invalid bound", () => {
    const base = testConfigInput();
    const unbounded = {
      match: { role: "builder" },
      prefer: { account: accountId("account-primary") },
    };

    const both = admitGuildConfig({ ...base, routing: [unbounded, boundedBuilderRule(150)] });
    expect(Result.isSuccess(both)).toBe(true);
    if (Result.isSuccess(both)) {
      expect(both.success.data.routing?.[1]?.match.maxEstimatedLines).toBe(150);
    }

    const dup = admitGuildConfig({
      ...base,
      routing: [unbounded, boundedBuilderRule(150), boundedBuilderRule(150)],
    });
    expect(Result.isFailure(dup)).toBe(true);
    if (Result.isFailure(dup)) {
      expect(dup.failure).toContainEqual(
        expect.objectContaining({ path: ["routing", 2, "match"], code: "DuplicateRoutingScope" }),
      );
    }

    for (const [label, value, code] of [
      ["negative", -1, "InvalidValue"],
      ["fractional", 1.5, "InvalidValue"],
      ["non-numeric", "150", "InvalidType"],
    ] as const) {
      const res = admitGuildConfig({ ...base, routing: [boundedBuilderRule(value)] });
      expect(Result.isFailure(res), label).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure, label).toContainEqual(
          expect.objectContaining({
            path: ["routing", 0, "match", "maxEstimatedLines"],
            code,
            fix: "Set maxEstimatedLines to a non-negative integer",
          }),
        );
      }
    }
  });

  it("admits workspaceCacheFiles, rejects unsafe paths, seat-dir overlaps, and prefix/content conflicts", () => {
    expect("pnpmStoreCache" in configApi).toBe(false);

    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    // Valid custom cache files on one repo
    const tomlCache = {
      path: ".tool-cache.toml",
      content: '[cache]\ndir = "{{cache}}/tool"\n',
    };
    const customCache = { path: ".tool-cache.json", content: '{"dir":"{{cache}}/tool"}\n' };
    const valid = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              workspaceCacheFiles: [tomlCache, customCache],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(valid)).toBe(true);
    if (Result.isSuccess(valid)) {
      expect(valid.success.projects[0]?.repos[0]?.data.workspaceCacheFiles).toEqual([
        tomlCache,
        customCache,
      ]);
    }

    // Unsafe paths refused at schema stage
    for (const badPath of [
      "",
      ".",
      "./foo",
      "../outside.toml",
      "a/../b",
      "/etc/passwd",
      ".cargo/",
      ".cargo\\config.toml",
      ".cargo/\0config.toml",
      ".cargo/\nconfig.toml",
      ".cargo/\u0085config.toml",
      " .cargo/config.toml",
    ]) {
      const bad = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                workspaceCacheFiles: [{ path: badPath, content: "x=1\n" }],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(bad), JSON.stringify(badPath)).toBe(true);
      if (Result.isFailure(bad)) {
        expect(bad.failure, JSON.stringify(badPath)).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 0, "path"],
            code: "InvalidValue",
          }),
        );
      }
    }

    // Managed seat directory paths refused at semantic stage
    for (const seatPath of ["s-000001", "s-000001/repo/.cargo/config.toml"]) {
      const seatOverlap = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                workspaceCacheFiles: [{ path: seatPath, content: "x=1\n" }],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(seatOverlap), seatPath).toBe(true);
      if (Result.isFailure(seatOverlap)) {
        expect(seatOverlap.failure, seatPath).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 0, "path"],
            code: "InvalidValue",
          }),
        );
      }
    }

    // Conflict within the same repo (same path, different content)
    const intraConflict = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              workspaceCacheFiles: [
                { path: ".tool-cache.json", content: '{"dir":"/a"}\n' },
                { path: ".tool-cache.json", content: '{"dir":"/b"}\n' },
              ],
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(intraConflict)).toBe(true);
    if (Result.isFailure(intraConflict)) {
      expect(intraConflict.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 1, "path"],
          code: "ConflictingWorkspaceCacheFile",
        }),
      );
    }

    // Structural file/directory prefix conflicts in both orders (intra-repo and cross-repo)
    for (const pair of [
      [".cargo", ".cargo/config.toml"],
      [".cargo/config.toml", ".cargo"],
    ] as const) {
      const intraPrefix = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                workspaceCacheFiles: [
                  { path: pair[0], content: "a\n" },
                  { path: pair[1], content: "b\n" },
                ],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(intraPrefix), `intra ${pair.join(" -> ")}`).toBe(true);
      if (Result.isFailure(intraPrefix)) {
        expect(intraPrefix.failure).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 0, "workspaceCacheFiles", 1, "path"],
            code: "ConflictingWorkspaceCacheFile",
          }),
        );
      }

      const crossPrefix = admitGuildConfig({
        ...base,
        projects: [
          {
            ...baseProj,
            repos: [
              {
                ...baseRepo,
                id: repoId("repo-a"),
                remote: "git@github.com:org/repo-a.git",
                workspaceCacheFiles: [{ path: pair[0], content: "a\n" }],
              },
              {
                ...baseRepo,
                id: repoId("repo-b"),
                remote: "git@github.com:org/repo-b.git",
                workspaceCacheFiles: [{ path: pair[1], content: "b\n" }],
              },
            ],
          },
        ],
      });
      expect(Result.isFailure(crossPrefix), `cross ${pair.join(" -> ")}`).toBe(true);
      if (Result.isFailure(crossPrefix)) {
        expect(crossPrefix.failure).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 1, "workspaceCacheFiles", 0, "path"],
            code: "ConflictingWorkspaceCacheFile",
          }),
        );
      }
    }

    // Non-segment prefix (.cargo vs .cargo-other/config.toml) is allowed
    const nonSegmentPrefix = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              workspaceCacheFiles: [
                { path: ".cargo", content: "a\n" },
                { path: ".cargo-other/config.toml", content: "b\n" },
              ],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(nonSegmentPrefix)).toBe(true);

    // Conflict across two distinct repos both using {{cache}} for the same path
    const crossRepoCacheConflict = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              id: repoId("rust-a"),
              remote: "git@github.com:org/rust-a.git",
              workspaceCacheFiles: [tomlCache],
            },
            {
              ...baseRepo,
              id: repoId("rust-b"),
              remote: "git@github.com:org/rust-b.git",
              workspaceCacheFiles: [tomlCache],
            },
          ],
        },
      ],
    });
    expect(Result.isFailure(crossRepoCacheConflict)).toBe(true);
    if (Result.isFailure(crossRepoCacheConflict)) {
      expect(crossRepoCacheConflict.failure).toContainEqual(
        expect.objectContaining({
          stage: "semantic",
          path: ["projects", 0, "repos", 1, "workspaceCacheFiles", 0, "path"],
          code: "ConflictingWorkspaceCacheFile",
        }),
      );
    }

    // Allowed: two distinct repos with identical repo-independent template (no {{cache}})
    const sharedStatic = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          repos: [
            {
              ...baseRepo,
              id: repoId("web-a"),
              remote: "git@github.com:org/web-a.git",
              workspaceCacheFiles: [{ path: ".tool-cache.json", content: '{"offline":true}\n' }],
            },
            {
              ...baseRepo,
              id: repoId("web-b"),
              remote: "git@github.com:org/web-b.git",
              workspaceCacheFiles: [{ path: ".tool-cache.json", content: '{"offline":true}\n' }],
            },
          ],
        },
      ],
    });
    expect(Result.isSuccess(sharedStatic)).toBe(true);

    // Allowed: same repo.id shared across two projects with identical cache file entry
    const sharedSameRepo = admitGuildConfig({
      ...base,
      projects: [
        {
          ...baseProj,
          id: projectId("proj-a"),
          repos: [{ ...baseRepo, workspaceCacheFiles: [tomlCache] }],
        },
        {
          ...baseProj,
          id: projectId("proj-b"),
          repos: [{ ...baseRepo, workspaceCacheFiles: [tomlCache] }],
        },
      ],
    });
    expect(Result.isSuccess(sharedSameRepo)).toBe(true);
  });
});
