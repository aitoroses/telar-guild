import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
} from "../../config/index.ts";
import * as Result from "effect/Result";
import { guildInstallation } from "../index.ts";

import { configWithRemote } from "./guild-spec-fixtures.ts";

describe("guildInstallation observers and GitHub remote classification", () => {
  it("emits std observers and derived roster grants from team config, excluding NotApplicable CI repos", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const epAndNaCfg = testConfig({
      projects: [
        {
          id: projectId("web"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Web checks pass",
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("api"),
              remote: "git@github.com:acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
              productionCheck: {
                _tag: "Endpoint",
                url: "https://api.acme.example/healthz",
                expectStatus: 200,
                versionField: "sha",
              },
              measureCommand: ["just", "measure", "--json"],
            },
            {
              ...baseRepo,
              id: repoId("batch"),
              remote: "git@github.com:acme/batch.git",
              ci: { _tag: "NotApplicable", reason: "manual batch scripts" },
              productionCheck: { _tag: "NotProductionReady", reason: "batch only" },
            },
          ],
        },
      ],
    });
    const epSpec = guildInstallation(epAndNaCfg);
    expect(epSpec.checks["ci.green"]?.observe).toEqual({
      observer: "telar.std/observe/github-checks/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        after: { $check: "after" },
        at: { $check: "at" },
        failOnMergeConflict: true,
        byRepo: {
          api: { owner: "acme", name: "api", base: "main", required: ["build", "test"] },
        },
      },
    });
    expect(epSpec.checks["ci.green"]?.guide).toContain("CI checks");
    const defaultAdmitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(defaultAdmitted)).toBe(true);
    if (Result.isSuccess(defaultAdmitted)) {
      const defaultOutcome = guildInstallation(defaultAdmitted.success).protocols["outcome"];
      expect(epSpec.protocols["outcome"]?.states).toEqual(defaultOutcome?.states);
      const epSteps = epSpec.protocols["outcome"]?.steps.map((s) => s.name) ?? [];
      const defaultSteps = defaultOutcome?.steps.map((s) => s.name) ?? [];
      expect(epSteps).toContain("auto-close-released");
      expect(defaultSteps).not.toContain("auto-close-released");
      expect(epSteps.filter((n) => n !== "auto-close-released")).toEqual(defaultSteps);
    }
    const mergeStep = epSpec.protocols["outcome"]?.steps.find((s) => s.name === "merge");
    expect(mergeStep?.needs).toContainEqual({
      kind: "any",
      of: [
        {
          kind: "check",
          check: "ci.green",
          args: {
            repo: { $field: "repo" },
            head: { $field: "head" },
            after: { $field: "ciAfter" },
            at: { $literal: "head" },
          },
        },
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "repo" },
            op: { $literal: "eq" },
            right: { $literal: "batch" },
          },
        },
      ],
    });
    expect(epSpec.checks["production.seen"]?.observe).toEqual({
      observer: "telar.std/observe/http-status/1",
      params: {
        project: { $check: "project" },
        head: { $check: "head" },
        byProject: {
          web: {
            url: "https://api.acme.example/healthz",
            expectStatus: 200,
            versionField: "sha",
          },
        },
      },
    });
    expect(epSpec.checks["health.no-regression"]?.observe).toEqual({
      observer: "telar.std/observe/command/1",
      params: {
        repo: { $check: "repo" },
        byRepo: {
          api: { executable: "just", args: ["measure", "--json"] },
        },
      },
    });
    expect(epSpec.roster.grants["telar.std"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
      {
        scheme: "https",
        authority: "api.acme.example",
        methods: ["GET"],
        pathPrefixes: ["/healthz"],
      },
    ]);
    expect(epSpec.roster.grants["telar.std"]?.process).toEqual([
      { executable: "just", args: ["measure", "--json"] },
    ]);

    const logCfg = testConfig({
      projects: [
        {
          id: projectId("worker"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Worker logs clean",
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("worker-repo"),
              remote: "https://github.com/acme/worker.git",
              ci: { _tag: "Checks", requiredChecks: ["ci"] },
              productionCheck: {
                _tag: "LogQuery",
                source: "loki",
                query: "level=error",
                command: ["loki-check", "--query", "level=error"],
              },
            },
          ],
        },
      ],
    });
    const logSpec = guildInstallation(logCfg);
    expect(logSpec.checks["production.seen"]?.observe).toEqual({
      observer: "telar.std/observe/command/1",
      params: {
        project: { $check: "project" },
        byProject: {
          worker: { executable: "loki-check", args: ["--query", "level=error"] },
        },
      },
    });
    expect(logSpec.roster.grants["telar.std"]?.process).toEqual([
      { executable: "loki-check", args: ["--query", "level=error"] },
    ]);

    const judgmentCfg = testConfig({
      projects: [
        {
          id: projectId("judged"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Seen by judgment",
          productionReady: true,
          repos: [
            {
              ...baseRepo,
              id: repoId("judged-repo"),
              productionCheck: { _tag: "AgentJudgment", instructions: "inspect prod" },
            },
          ],
        },
      ],
    });
    const judgmentSpec = guildInstallation(judgmentCfg);
    expect(judgmentSpec.checks["production.seen"]?.observe).toBeUndefined();
  });

  it("wires github.merged via guild/observe/github-merged/1, guides Merge, gates released on merge-requested, and drops PUT from the GitHub API grant", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const cfg = testConfig({
      projects: [
        {
          id: projectId("mix"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Mix checks pass",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("api"),
              remote: "git@github.com:acme/api.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("batch"),
              remote: "git@github.com:acme/batch.git",
              ci: { _tag: "NotApplicable", reason: "no ci" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("local-tool"),
              remote: "/local/path/local-tool",
              ci: { _tag: "NotApplicable", reason: "local repo" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const spec = guildInstallation(cfg);
    expect(spec.checks["github.merged"]?.observe).toEqual({
      observer: "guild/observe/github-merged/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        byRepo: {
          api: { owner: "acme", name: "api", base: "main" },
          batch: { owner: "acme", name: "batch", base: "main" },
        },
      },
    });
    const outcome = spec.protocols["outcome"];
    expect(outcome?.states).toContain("merge-requested");
    const mergeStep = outcome?.steps.find((s) => s.name === "merge");
    expect(mergeStep?.from).toBe("merging");
    expect(mergeStep?.to).toBe("merge-requested");
    const mergeCmd =
      "gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>";
    expect(mergeStep?.guide).toContain(mergeCmd);
    expect(mergeStep?.guide).toContain("non-GitHub");
    expect(mergeStep?.guide).toContain("github.merged");
    expect(spec.roles["lead"]?.guide).toContain("telar case <id>");
    expect(spec.roles["lead"]?.guide).not.toContain(".cases");
    expect(spec.roles["lead"]?.guide).toContain(mergeCmd);
    expect(spec.roles["lead"]?.guide).toContain("non-GitHub");
    expect(spec.roles["lead"]?.guide).toContain("github.merged");
    const mergedStep = outcome?.steps.find((s) => s.name === "merged");
    expect(mergedStep?.from).toBe("merge-requested");
    expect(mergedStep?.to).toBe("main-checking");
    const mainGreenStep = outcome?.steps.find((s) => s.name === "main-green");
    expect(mainGreenStep?.from).toBe("main-checking");
    expect(mainGreenStep?.to).toBe("release-waiting");
    const [mainGreenNeed] = mainGreenStep?.needs ?? [];
    expect(mainGreenNeed?.kind).toBe("any");
    if (mainGreenNeed?.kind === "any") {
      expect(mainGreenNeed.of).toContainEqual({
        kind: "check",
        check: "ci.green",
        args: {
          repo: { $field: "repo" },
          head: { $field: "mainTarget" },
          after: { $field: "ciAfter" },
          at: { $field: "mainAt" },
        },
      });
    }
    const releasedStep = outcome?.steps.find((s) => s.name === "released");
    expect(releasedStep?.from).toBe("release-waiting");
    expect(releasedStep?.to).toBe("released");
    expect(spec.checks["release.published"]?.observe?.observer).toBe(
      "guild/observe/github-release-contains/1",
    );
    expect(mergedStep?.needs).toEqual([
      {
        kind: "any",
        of: [
          {
            kind: "check",
            check: "github.merged",
            args: { repo: { $field: "repo" }, head: { $field: "head" } },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "local-tool" },
            },
          },
        ],
      },
    ]);
    const escStep = outcome?.steps.find((s) => s.name === "escalate-merge-requested");
    expect(escStep?.from).toBe("merge-requested");
    expect(escStep?.to).toBe("merge-requested");
    const leadSchema = spec.schemas["outcome-lead-answer"];
    expect(leadSchema?.kind).toBe("union");
    if (leadSchema?.kind === "union") {
      expect(leadSchema.variants["Merge"]?.guide).toContain(mergeCmd);
      expect(leadSchema.variants["Merge"]?.guide).toContain("non-GitHub");
      expect(leadSchema.variants["Merge"]?.guide).toContain("github.merged");
    }
    expect(spec.roster.grants["telar.std"]?.network).toEqual([
      {
        scheme: "https",
        authority: "api.github.com",
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      },
    ]);
  });

  it("classifies repos for github.merged, ci.green, and mergeNotApplicableRepos strictly by github.com host", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const cfg = testConfig({
      projects: [
        {
          id: projectId("hosts"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Host classification holds",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("gh-scp"),
              remote: "git@github.com:acme/scp-app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gh-https"),
              remote: "https://github.com/acme/https-app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gh-ssh"),
              remote: "ssh://git@github.com/acme/ssh-app.git",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gl-https"),
              remote: "https://gitlab.com/acme/app.git",
              ci: { _tag: "NotApplicable", reason: "gitlab" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("gl-scp"),
              remote: "git@gitlab.com:acme/app.git",
              ci: { _tag: "NotApplicable", reason: "gitlab" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("self-hosted"),
              remote: "https://git.example.com/acme/app.git",
              ci: { _tag: "NotApplicable", reason: "self-hosted" },
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const spec = guildInstallation(cfg);
    expect(spec.checks["github.merged"]?.observe).toEqual({
      observer: "guild/observe/github-merged/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        byRepo: {
          "gh-scp": { owner: "acme", name: "scp-app", base: "main" },
          "gh-https": { owner: "acme", name: "https-app", base: "main" },
          "gh-ssh": { owner: "acme", name: "ssh-app", base: "main" },
        },
      },
    });
    expect(spec.checks["ci.green"]?.observe).toEqual({
      observer: "telar.std/observe/github-checks/1",
      params: {
        repo: { $check: "repo" },
        head: { $check: "head" },
        after: { $check: "after" },
        at: { $check: "at" },
        failOnMergeConflict: true,
        byRepo: {
          "gh-scp": { owner: "acme", name: "scp-app", base: "main", required: ["build"] },
          "gh-https": { owner: "acme", name: "https-app", base: "main", required: ["build"] },
          "gh-ssh": { owner: "acme", name: "ssh-app", base: "main", required: ["build"] },
        },
      },
    });
    const mergedStep = spec.protocols["outcome"]?.steps.find((s) => s.name === "merged");
    expect(mergedStep?.needs).toEqual([
      {
        kind: "any",
        of: [
          {
            kind: "check",
            check: "github.merged",
            args: { repo: { $field: "repo" }, head: { $field: "head" } },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "gl-https" },
            },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "gl-scp" },
            },
          },
          {
            kind: "check",
            check: "guild.compare-string",
            args: {
              left: { $field: "repo" },
              op: { $literal: "eq" },
              right: { $literal: "self-hosted" },
            },
          },
        ],
      },
    ]);
  });

  describe("GitHub remote classification and admission table", () => {
    type RemoteExpectation =
      | { readonly kind: "github"; readonly owner: string; readonly name: string }
      | { readonly kind: "refused" }
      | { readonly kind: "non-github" };

    const REMOTE_TABLE: readonly (readonly [string, RemoteExpectation])[] = [
      ["https://github.com/acme/app/", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme/app.git/", { kind: "github", owner: "acme", name: "app" }],
      ["http://github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["git://github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["https://www.github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["git@www.github.com:acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["git@github.com:acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["ssh://git@github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["ssh://git@github.com:22/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["git+ssh://git@github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["ssh+git://git@github.com/acme/app.git", { kind: "github", owner: "acme", name: "app" }],
      ["git@GitHub.com:acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["https://user:tok@github.com/acme/app", { kind: "github", owner: "acme", name: "app" }],
      ["https://github.com/acme", { kind: "refused" }],
      ["git@github.com:acme/.git", { kind: "refused" }],
      ["https://gitlab.com/acme/app.git", { kind: "non-github" }],
      ["git@gitlab.com:acme/app.git", { kind: "non-github" }],
      ["https://git.example.com/acme/app.git", { kind: "non-github" }],
      ["https://github.com.example.com/acme/app.git", { kind: "non-github" }],
      ["https://github.com@example.com/acme/app.git", { kind: "non-github" }],
      ["/local/path/app", { kind: "non-github" }],
    ];

    it.each(REMOTE_TABLE)("%s", (remote, expected) => {
      const noCi = admitGuildConfig(
        configWithRemote(remote, { _tag: "NotApplicable", reason: "none" }),
      );
      const withCi = admitGuildConfig(
        configWithRemote(remote, { _tag: "Checks", requiredChecks: ["build"] }),
      );

      if (expected.kind === "github") {
        expect(Result.isSuccess(withCi)).toBe(true);
        expect(Result.isSuccess(noCi)).toBe(true);
        if (Result.isFailure(noCi)) return;
        const spec = guildInstallation(noCi.success);
        expect(spec.checks["github.merged"]?.observe).toEqual({
          observer: "guild/observe/github-merged/1",
          params: {
            repo: { $check: "repo" },
            head: { $check: "head" },
            byRepo: { app: { owner: expected.owner, name: expected.name, base: "main" } },
          },
        });
        const mergedStep = spec.protocols["outcome"]?.steps.find((s) => s.name === "merged");
        expect(mergedStep?.needs).toEqual([
          {
            kind: "check",
            check: "github.merged",
            args: { repo: { $field: "repo" }, head: { $field: "head" } },
          },
        ]);
        return;
      }

      if (expected.kind === "refused") {
        const expectedError = {
          stage: "semantic",
          path: ["projects", 0, "repos", 0, "remote"],
          code: "InvalidRepoRemote",
          reason: `remote ${remote} is on github.com but not <owner>/<name>`,
          fix: "write it as git@github.com:<owner>/<name>.git",
        };
        expect(Result.isFailure(noCi)).toBe(true);
        if (Result.isFailure(noCi)) {
          expect(noCi.failure).toContainEqual(expectedError);
        }
        expect(Result.isFailure(withCi)).toBe(true);
        if (Result.isFailure(withCi)) {
          expect(withCi.failure).toContainEqual(expectedError);
        }
        return;
      }

      expect(Result.isFailure(withCi)).toBe(true);
      if (Result.isFailure(withCi)) {
        expect(withCi.failure).toContainEqual(
          expect.objectContaining({
            stage: "semantic",
            path: ["projects", 0, "repos", 0, "remote"],
            code: "InvalidRepoRemote",
          }),
        );
      }
      expect(Result.isSuccess(noCi)).toBe(true);
      if (Result.isFailure(noCi)) return;
      const spec = guildInstallation(noCi.success);
      expect(spec.checks["github.merged"]?.observe).toBeUndefined();
      const mergedStep = spec.protocols["outcome"]?.steps.find((s) => s.name === "merged");
      expect(mergedStep?.needs).toEqual([
        {
          kind: "any",
          of: [
            {
              kind: "check",
              check: "github.merged",
              args: { repo: { $field: "repo" }, head: { $field: "head" } },
            },
            {
              kind: "check",
              check: "guild.compare-string",
              args: {
                left: { $field: "repo" },
                op: { $literal: "eq" },
                right: { $literal: "app" },
              },
            },
          ],
        },
      ]);
    });
  });
});
