import { readFileSync } from "node:fs";
import path from "node:path";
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
import { guildWorld } from "../../world/index.ts";
import { delegationTargetEvaluator, guildInstallation } from "../index.ts";

describe("guildInstallation display, briefs, federation, and repo gates", () => {
  it("projects repo docsPath into rules and carries multi-instance and perfect-docs guidance in roles and skill", () => {
    const base = testConfigInput();
    const baseProj = base.projects[0];
    const baseRepo = baseProj?.repos[0];
    if (baseProj === undefined || baseRepo === undefined) throw new Error("missing base project");

    const specWithDocs = guildInstallation(
      testConfig({
        projects: [
          {
            ...baseProj,
            id: projectId("lib-proj"),
            kinds: [kindId("library")],
            productionReady: false,
            repos: [
              { ...baseRepo, id: repoId("with-docs"), docsPath: "docs" },
              {
                ...baseRepo,
                id: repoId("no-docs"),
                remote: "git@github.com:org/no-docs.git",
              },
            ],
          },
          {
            ...baseProj,
            id: projectId("docs-proj"),
            kinds: [kindId("docs")],
            productionReady: false,
            repos: [
              {
                id: repoId("site-docs"),
                remote: "git@github.com:org/site-docs.git",
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
              },
            ],
          },
        ],
      }),
    );

    expect(specWithDocs.rules).toMatchObject({
      projects: {
        "lib-proj": {
          repos: [{ id: "with-docs", docsPath: "docs" }, { id: "no-docs" }],
        },
        "docs-proj": {
          repos: [{ id: "site-docs", docsPath: "docs" }],
        },
      },
    });
    const projectsRule: unknown =
      specWithDocs.rules !== undefined ? Reflect.get(specWithDocs.rules, "projects") : undefined;
    const libProjRule: unknown =
      typeof projectsRule === "object" && projectsRule !== null
        ? Reflect.get(projectsRule, "lib-proj")
        : undefined;
    const libRepos: unknown =
      typeof libProjRule === "object" && libProjRule !== null
        ? Reflect.get(libProjRule, "repos")
        : undefined;
    expect(Array.isArray(libRepos)).toBe(true);
    if (Array.isArray(libRepos)) {
      expect(libRepos[1]).not.toHaveProperty("docsPath");
    }

    // Multi-instance chief-of-staff guidance
    expect(specWithDocs.roles["chief-of-staff"]?.guide).toContain("telar status --all");
    expect(specWithDocs.roles["chief-of-staff"]?.guide).not.toContain("--since 1d");
    expect(specWithDocs.roles["chief-of-staff"]?.guide).toContain("telar pause <instance>");
    expect(specWithDocs.roles["chief-of-staff"]?.guide).toContain("telar resume <instance>");

    // perfect-docs guidance on architect, builder, reviewer (exempt on move, explicit docsPaths lookup, no contradiction on reviewer)
    for (const roleName of ["architect", "builder", "reviewer"] as const) {
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain("docsPaths");
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain("docsPath");
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain("perfect-docs");
      expect(specWithDocs.roles[roleName]?.guide, roleName).toContain('"move"');
    }
    expect(specWithDocs.roles["reviewer"]?.guide).toContain("repo and docsPaths");
    expect(specWithDocs.roles["reviewer"]?.guide).not.toContain("cases[]");
    expect(specWithDocs.roles["reviewer"]?.guide).toContain("ignore unrelated global skill packs");
    expect(specWithDocs.roles["reviewer"]?.guide).not.toContain("repo-local skills only");

    // outcome engine-managed docsPaths by project + reading forwarding of repo and docsPaths
    expect(specWithDocs.protocols["outcome"]?.engineManagedFields?.["docsPaths"]).toEqual({
      allowFromParentEffect: false,
      byField: {
        field: "project",
        values: {
          "lib-proj": [{ repo: "with-docs", docsPath: "docs" }],
          "docs-proj": [{ repo: "site-docs", docsPath: "docs" }],
        },
      },
      default: [],
    });
    const openRevReading = specWithDocs.protocols["outcome"]?.steps.find(
      (s) => s.name === "open-reviewer-reading",
    );
    const readingChildEffect = openRevReading?.then?.find(
      (e) => e.kind === "open-child" && e.protocol === "reading",
    );
    expect(readingChildEffect?.kind).toBe("open-child");
    if (readingChildEffect?.kind === "open-child") {
      expect(readingChildEffect.dataMap["repo"]).toEqual({ $field: "repo" });
      expect(readingChildEffect.dataMap["docsPaths"]).toEqual({ $field: "docsPaths" });
    }

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain("`telar status --all`");
    expect(skillText).not.toContain("--since 1d");
    expect(skillText).toContain("`telar pause <instance>`");
    expect(skillText).toContain("`telar resume <instance>`");
    expect(skillText).toContain("`perfect-docs`");
    expect(skillText).toContain("`docsPath`");
    expect(skillText).toContain("`docsPaths`");
    expect(skillText).toContain("`telar case <id>`");
    expect(skillText).not.toContain(".cases");
    expect(skillText).not.toContain("cases[]");
    expect(skillText).not.toContain("repo-local skills only");
  });

  it("wires delegation protocol, Delegate variant, and instance.case observer only when federation: true", () => {
    const isolatedSpec = guildInstallation(testConfig());
    expect(isolatedSpec.protocols["delegation"]).toBeUndefined();
    expect(isolatedSpec.checks["instance.case"]).toBeUndefined();
    expect(isolatedSpec.roster.grants["telar.std"]?.instances).toBeUndefined();
    expect(isolatedSpec.protocols["conversation"]?.children).not.toContain("delegation");

    const fedSpec = guildInstallation(testConfig({ federation: true }));
    expect(fedSpec.roster.grants["telar.std"]?.instances).toEqual(["*"]);
    expect(fedSpec.protocols["conversation"]?.children).toContain("delegation");
    expect(fedSpec.protocols["escalation"]?.children).not.toContain("delegation");
    expect(fedSpec.checks["instance.case"]?.observe).toEqual({
      observer: "telar.std/observe/instance-case/1",
      params: {
        instance: { $check: "instance" },
        case: { $check: "case" },
        failStates: { $check: "failStates" },
      },
    });
    const delegation = fedSpec.protocols["delegation"];
    expect(delegation).toBeDefined();
    expect(delegation?.states).toEqual(["tracking", "attention", "done"]);
    expect(delegation?.start).toBe("tracking");
    expect(delegation?.final).toEqual(["done"]);
    expect(delegation?.bounds?.["resume-tracking"]).toEqual({
      max: 5,
      onLimit: "chief-of-staff",
    });
    expect(fedSpec.roles["chief-of-staff"]?.guide).toContain("telar check --all");
    expect(fedSpec.roles["chief-of-staff"]?.guide).not.toContain("holder.thread");
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "telar", targetCase: "c-000001" }),
    ).toEqual({ holds: true });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "home", targetCase: "c-9999999" }),
    ).toEqual({ holds: true });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "../foo", targetCase: "c-000001" }),
    ).toEqual({ holds: false });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "Bad_Name", targetCase: "c-000001" }),
    ).toEqual({ holds: false });
    expect(
      delegationTargetEvaluator.evaluate({ targetInstance: "telar", targetCase: "not-a-case" }),
    ).toEqual({ holds: false });
  });

  it("compiles mutually exclusive auto-close-released and lead/chief-of-staff guide parity", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const measuredOnlyCfg = testConfig({
      projects: [
        {
          id: projectId("measured"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Measured repo",
          productionReady: false,
          repos: [{ ...baseRepo, id: repoId("m-repo"), measureCommand: ["just", "measure"] }],
        },
      ],
    });
    const measuredOutcome = guildInstallation(measuredOnlyCfg).protocols["outcome"];
    expect(measuredOutcome?.steps.find((s) => s.name === "auto-close-released")).toBeUndefined();

    const mixedCfg = testConfig({
      projects: [
        {
          id: projectId("mixed"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Mixed repos",
          productionReady: false,
          repos: [
            { ...baseRepo, id: repoId("m-repo"), measureCommand: ["just", "measure"] },
            { ...baseRepo, id: repoId("na-repo-a") },
            { ...baseRepo, id: repoId("na-repo-b") },
          ],
        },
      ],
    });
    const spec = guildInstallation(mixedCfg);
    const outcome = spec.protocols["outcome"];
    expect(outcome).toBeDefined();
    if (outcome === undefined) return;

    const autoClose = outcome.steps.find((s) => s.name === "auto-close-released");
    expect(autoClose?.from).toBe("released");
    expect(autoClose?.to).toBe("closed");
    expect(autoClose?.needs).toContainEqual({
      kind: "check",
      check: "guild.compare-string",
      args: { left: { $field: "seenBy" }, op: { $literal: "eq" }, right: { $literal: "none" } },
    });
    expect(autoClose?.needs).toContainEqual({
      kind: "any",
      of: [
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "repo" },
            op: { $literal: "eq" },
            right: { $literal: "na-repo-a" },
          },
        },
        {
          kind: "check",
          check: "guild.compare-string",
          args: {
            left: { $field: "repo" },
            op: { $literal: "eq" },
            right: { $literal: "na-repo-b" },
          },
        },
      ],
    });
    const endAtReleased = outcome.steps.find((s) => s.name === "end-at-released");
    for (const naRepo of ["na-repo-a", "na-repo-b"] as const) {
      expect(endAtReleased?.needs).toContainEqual({
        kind: "check",
        check: "guild.compare-string",
        args: { left: { $field: "repo" }, op: { $literal: "ne" }, right: { $literal: naRepo } },
      });
    }

    expect(spec.roles["lead"]?.guide).toContain('Reopen(recheck: "reviewer")');
    expect(spec.roles["lead"]?.guide).toContain("merge conflicts");
    expect(spec.roles["lead"]?.guide).toContain('seenBy == "none"');
    expect(spec.roles["lead"]?.guide).toContain("measureCommand");
    expect(spec.roles["chief-of-staff"]?.guide).toContain(
      "Reserve GrantExtraReopen for genuine blocking defects",
    );
    expect(spec.roles["chief-of-staff"]?.guide).toContain("prefer AcceptWithWaiver");

    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    expect(skillText).toContain('`Reopen(recheck: "reviewer")`');
    expect(skillText).toContain("merge conflicts");
    expect(skillText).toContain('`seenBy == "none"`');
    expect(skillText).toContain("`measureCommand`");
    expect(skillText).toContain("Reserve `GrantExtraReopen` for genuine blocking defects");
    expect(skillText).toContain("prefer `AcceptWithWaiver`");
  });

  it("declares display titles/fields, one-line guides, and the build slot with reopen priority", () => {
    const spec = guildInstallation(testConfig({ federation: true, slots: { build: 2 } }));
    for (const name of [
      "area",
      "conversation",
      "escalation",
      "delegation",
      "hold",
      "outcome",
      "consult",
      "reading",
    ] as const) {
      const proto = spec.protocols[name];
      expect(proto, name).toBeDefined();
      expect(proto?.display?.title, `${name}.display.title`).toBeTruthy();
      expect(proto?.display?.fields?.length ?? 0, `${name}.display.fields`).toBeGreaterThan(0);
      expect(proto?.guide, `${name}.guide`).toBeTruthy();
      expect(proto?.guide, `${name}.guide single-line`).not.toContain("\n");
    }

    const outcome = spec.protocols["outcome"];
    expect(outcome?.slots).toEqual({ build: ["proving", "building", "consulting"] });
    expect(spec.roster.slots).toEqual({ build: 2 });
    expect(guildInstallation(testConfig()).roster.slots).toBeUndefined();

    for (const stepName of [
      "build",
      "prove-before-build",
      "resume-reopened",
      "extra-reopen-resume-build",
      "extra-reopen-round",
    ] as const) {
      const s = outcome?.steps.find((st) => st.name === stepName);
      expect(s?.needs, stepName).toContainEqual({ kind: "slot", slot: "build" });
    }
    for (const reopenStep of [
      "reopen",
      "reopen-merging",
      "reopen-ci-failed",
      "reopen-merge-requested",
      "reopen-main-failed",
    ] as const) {
      expect(outcome?.steps.find((st) => st.name === reopenStep)?.to, reopenStep).toBe("reopening");
    }
  });

  it("declares protocol display sections on decision protocols and RoleBriefMap briefs on every role (delegation only when federated)", () => {
    const decisionProtocols = new Set(["conversation", "escalation", "outcome", "consult"]);
    for (const federation of [false, true] as const) {
      const spec = guildInstallation(testConfig({ federation }));
      const expectedProtocols = [
        "area",
        "conversation",
        "escalation",
        "outcome",
        "reading",
        "consult",
        "hold",
        ...(federation ? ["delegation"] : []),
      ];
      for (const pname of expectedProtocols) {
        const display = spec.protocols[pname]?.display;
        expect(display?.title, `${pname} display.title`).toBeTruthy();
        expect(display?.fields?.length, `${pname} display.fields`).toBeGreaterThan(0);
        if (decisionProtocols.has(pname)) {
          expect(display?.sections, `${pname} display.sections`).toEqual([
            {
              view: "decisions",
              args: { case: "$case" },
              show: ["ts", "role", "decision"],
              limit: 3,
            },
          ]);
        }
      }

      const roleNames = Object.keys(spec.roles);
      expect(roleNames).toHaveLength(12);
      for (const rname of roleNames) {
        const brief = spec.roles[rname]?.brief;
        expect(brief, `${rname} brief`).toBeDefined();
        expect(Array.isArray(brief), `${rname} brief is RoleBriefMap`).toBe(false);
        expect(JSON.stringify(brief), `${rname} brief includes decisions`).toContain("decisions");
        const hasDelegation =
          brief !== undefined && !Array.isArray(brief) && Object.hasOwn(brief, "delegation");
        const shouldHaveDelegation = federation && (rname === "user" || rname === "chief-of-staff");
        expect(hasDelegation, `${rname} federation=${String(federation)}`).toBe(
          shouldHaveDelegation,
        );
        expect(spec.roles[rname]?.guide ?? "", `${rname} guide has no .cases`).not.toMatch(
          /\.cases|cases\[\]/,
        );
      }
    }
  });

  it("guides lead to answer Go once shaped, rely on the build slot, and never hold Go with telar wait for the build limit", () => {
    const spec = guildInstallation(testConfig({ federation: true, slots: { build: 2 } }));
    const leadGuide = spec.roles["lead"]?.guide ?? "";
    const goStepGuide = spec.protocols["outcome"]?.steps.find((s) => s.name === "go")?.guide ?? "";
    const skillPath = path.resolve(import.meta.dirname, "../../../skills/guild/SKILL.md");
    const skillText = readFileSync(skillPath, "utf8");
    const leadSkillMatch = /### lead\n([\s\S]*?)\n### /.exec(skillText);
    const leadSkillSection = leadSkillMatch?.[1] ?? "";
    expect(leadSkillSection.length).toBeGreaterThan(0);

    for (const [label, text] of [
      ["lead.guide", leadGuide],
      ["outcome.step(go).guide", goStepGuide],
      ["skills/guild/SKILL.md#lead", leadSkillSection],
    ] as const) {
      expect(text, `${label} shaped Go`).toMatch(/shaped.*Go|Go.*shaped/i);
      expect(text, `${label} build slot holds in going`).toMatch(
        /build`?\s+slot holds it in `?going`? until a slot frees/i,
      );
      expect(text, `${label} never count or hold Go`).toMatch(
        /never count slots or hold `?Go`? back with `?telar wait`? for the build limit/i,
      );
    }

    for (const [label, text] of [
      ["lead.guide", leadGuide],
      ["skills/guild/SKILL.md#lead", leadSkillSection],
    ] as const) {
      expect(text, `${label} keeps telar wait for real dependencies`).toMatch(
        /Keep `?telar wait`? for real dependencies on another open case ending or an observed check passing, never to hold `?Go`? back for the build limit/i,
      );
    }

    const allGuides: readonly (readonly [string, string])[] = [
      ...Object.entries(spec.roles).map(
        ([name, decl]) => [`role:${name}`, decl.guide ?? ""] as const,
      ),
      ...Object.entries(spec.protocols).flatMap(([protoName, proto]) => [
        [`protocol:${protoName}`, proto.guide ?? ""] as const,
        ...proto.steps.map((s) => [`step:${protoName}.${s.name}`, s.guide ?? ""] as const),
      ]),
      ["skills/guild/SKILL.md", skillText],
    ];

    for (const [source, text] of allGuides) {
      expect(text, `${source} must not tell seats to Go the moment a slot frees`).not.toMatch(
        /\bthe moment\s+a\s+(?:build\s+)?slot\s+frees?\b|\bgo\s+(?:the moment|as soon as|when)\s+a\s+(?:build\s+)?slot\s+frees?\b/i,
      );
      for (const match of text.matchAll(/\bhold\s+`?go`?\b/gi)) {
        const prefix = text.slice(Math.max(0, (match.index ?? 0) - 40), match.index ?? 0);
        expect(prefix, `${source} hold Go must be negated`).toMatch(/\bnever\b/i);
      }
    }
  });

  it("enforces github:token on HTTPS guild GitHub observers at admission and permits loopback HTTP", () => {
    const cfg = testConfig();
    const world = guildWorld(cfg);
    const spec = guildInstallation(cfg, { world });
    expect(spec.roster.grants["guild"]?.network?.[0]?.secrets).toEqual(["github:token"]);

    const stripSecrets = (secrets: readonly string[] | undefined) => {
      const guildGrant = world.grants["guild"];
      if (guildGrant === undefined) throw new Error("missing guild grant");
      return {
        ...world,
        grants: {
          ...world.grants,
          guild: {
            ...guildGrant,
            network: (guildGrant.network ?? []).map((n) => {
              const { secrets: _old, ...rest } = n;
              return secrets === undefined ? rest : { ...rest, secrets };
            }),
          },
        },
      };
    };

    expect(() => guildInstallation(cfg, { world: stripSecrets(undefined) })).toThrow(
      /github:token/,
    );
    expect(() =>
      guildInstallation(cfg, { world: stripSecrets(["env:GH_TOKEN", "env:GITHUB_TOKEN"]) }),
    ).toThrow(/github:token/);

    // Wrong-path grants must fail admission even when carrying github:token
    const wrongPathWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET"],
          pathPrefixes: ["/user"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: wrongPathWorld })).toThrow(/\/repos\//);

    // Partial-segment prefix confusion and overly narrow sub-path grants must fail admission
    const partialSegmentWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team/api-servic", "/repos/team/shared-lib/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: partialSegmentWorld })).toThrow(
      /\/repos\/team\/api-service\//,
    );

    const subEndpointWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team/api-service/pulls/", "/repos/team/shared-lib/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: subEndpointWorld })).toThrow(
      /\/repos\/team\/api-service\//,
    );

    // Valid repo-scoped and per-endpoint grants covering all declared endpoints must stay admitted
    const repoScopedWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team/api-service/", "/repos/team/shared-lib/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: repoScopedWorld })).not.toThrow();

    const ownerScopedWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "https",
          authority: "api.github.com",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/team"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: ownerScopedWorld })).not.toThrow();

    const perEndpointGetPrefixes = [
      "/repos/team/api-service/commits",
      "/repos/team/api-service/pulls",
      "/repos/team/api-service/branches",
      "/repos/team/api-service/contents",
      "/repos/team/api-service/releases/latest",
      "/repos/team/api-service/compare",
      "/repos/team/shared-lib/commits",
      "/repos/team/shared-lib/pulls",
      "/repos/team/shared-lib/branches",
      "/repos/team/shared-lib/contents",
      "/repos/team/shared-lib/releases/latest",
      "/repos/team/shared-lib/compare",
    ] as const;
    const perEndpointPatchPrefixes = [
      "/repos/team/api-service/pulls/",
      "/repos/team/shared-lib/pulls/",
    ] as const;
    const perEndpointWorld = {
      ...world,
      grants: {
        ...world.grants,
        guild: {
          ...world.grants["guild"],
          network: [
            {
              scheme: "https" as const,
              authority: "api.github.com",
              methods: ["GET"] as const,
              pathPrefixes: perEndpointGetPrefixes,
              secrets: ["github:token"] as const,
            },
            {
              scheme: "https" as const,
              authority: "api.github.com",
              methods: ["PATCH"] as const,
              pathPrefixes: perEndpointPatchPrefixes,
              secrets: ["github:token"] as const,
            },
          ],
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: perEndpointWorld })).not.toThrow();

    // Missing any single required endpoint (e.g. releases/latest or exact GET /pulls) must fail admission
    const missingReleasePrefixes: readonly [string, ...string[]] = [
      perEndpointGetPrefixes[0],
      ...perEndpointGetPrefixes.slice(1).filter((p) => !p.endsWith("/releases/latest")),
    ];
    const missingReleaseWorld = {
      ...perEndpointWorld,
      grants: {
        ...perEndpointWorld.grants,
        guild: {
          ...perEndpointWorld.grants["guild"],
          network: perEndpointWorld.grants["guild"].network.map((grant, idx) =>
            idx === 0 ? { ...grant, pathPrefixes: missingReleasePrefixes } : grant,
          ),
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: missingReleaseWorld })).toThrow(
      /\/releases\/latest/,
    );

    const trailingSlashPullsPrefixes: readonly [string, ...string[]] = [
      perEndpointGetPrefixes[0],
      ...perEndpointGetPrefixes.slice(1).map((p) => (p.endsWith("/pulls") ? `${p}/` : p)),
    ];
    const trailingSlashPullsGetWorld = {
      ...perEndpointWorld,
      grants: {
        ...perEndpointWorld.grants,
        guild: {
          ...perEndpointWorld.grants["guild"],
          network: perEndpointWorld.grants["guild"].network.map((grant, idx) =>
            idx === 0 ? { ...grant, pathPrefixes: trailingSlashPullsPrefixes } : grant,
          ),
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: trailingSlashPullsGetWorld })).toThrow(
      /GET https:\/\/api\.github\.com\/repos\/team\/api-service\/pulls /,
    );

    // Missing PATCH method for github-close-outcome-prs action must fail admission
    const getOnlyWorld = {
      ...world,
      grants: {
        ...world.grants,
        guild: {
          ...world.grants["guild"],
          network: (world.grants["guild"]?.network ?? []).map((n) => ({
            ...n,
            methods: ["GET"] as const,
          })),
        },
      },
    };
    expect(() => guildInstallation(cfg, { world: getOnlyWorld })).toThrow(/PATCH/);

    const loopbackWorld = guildWorld(cfg, {
      grants: {
        githubApi: {
          scheme: "http",
          authority: "127.0.0.1:43210",
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/"],
        },
      },
    });
    expect(() => guildInstallation(cfg, { world: loopbackWorld })).not.toThrow();
  });

  it("formats reading display.title as <reader> reading of <outcome> · <outcomeTitle> without head and passes {$case: id} and title from every open-*-reading step", () => {
    const spec = guildInstallation(testConfig());
    const reading = spec.protocols["reading"];
    expect(reading?.display?.title).toBe("{{reader}} reading of {{outcome}} · {{outcomeTitle}}");
    expect(reading?.display?.title).not.toContain("head");
    expect(reading?.display?.fields?.slice(0, 2)).toEqual(["outcome", "outcomeTitle"]);
    expect(reading?.display?.fields).toContain("head");

    const outcome = spec.protocols["outcome"];
    for (const stepName of [
      "open-reviewer-reading",
      "open-verifier-reviewer-readings",
      "open-full-readings",
    ] as const) {
      const s = outcome?.steps.find((st) => st.name === stepName);
      expect(s, stepName).toBeDefined();
      const opens = (s?.then ?? []).filter((eff) => eff.kind === "open-child");
      expect(opens.length, `${stepName} open effects`).toBeGreaterThan(0);
      for (const eff of opens) {
        expect(eff.protocol, stepName).toBe("reading");
        expect(eff.dataMap["outcome"], `${stepName} outcome`).toEqual({ $case: "id" });
        expect(eff.dataMap["outcomeTitle"], `${stepName} outcomeTitle`).toEqual({
          $field: "title",
        });
      }
    }
  });

  it("constrains Built.repo, AlreadyMet.repo, and all four repo-head-* check schemas to sorted unique repos[].id enum with string fallback on zero-project configs", () => {
    const base = testConfigInput();
    const baseRepo = base.projects[0]?.repos[0];
    if (baseRepo === undefined) throw new Error("missing fixture repo");

    const multiRepoCfg = testConfig({
      projects: [
        {
          id: projectId("web"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Web checks pass",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("zebra-svc"),
              remote: "git@github.com:acme/zebra.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("alpha-svc"),
              remote: "git@github.com:acme/alpha.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
        {
          id: projectId("ops"),
          area: areaId("core"),
          kinds: [kindId("service")],
          doneWhen: "Ops checks pass",
          productionReady: false,
          repos: [
            {
              ...baseRepo,
              id: repoId("alpha-svc"),
              remote: "git@github.com:acme/alpha.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
            {
              ...baseRepo,
              id: repoId("mid-svc"),
              remote: "git@github.com:acme/mid.git",
              productionCheck: { _tag: "NotProductionReady", reason: "test" },
            },
          ],
        },
      ],
    });
    const spec = guildInstallation(multiRepoCfg);
    const expectedRepoIds = ["alpha-svc", "mid-svc", "zebra-svc"];

    const buildResult = spec.schemas["outcome-build-result"];
    expect(buildResult?.kind).toBe("union");
    if (buildResult?.kind === "union") {
      for (const variantName of ["Built", "AlreadyMet"] as const) {
        const variant = buildResult.variants[variantName];
        expect(variant?.kind, variantName).toBe("struct");
        if (variant?.kind === "struct") {
          expect(variant.fields["repo"]?.schema, variantName).toMatchObject({
            kind: "enum",
            values: expectedRepoIds,
            audience: "agent",
          });
        }
      }
    }

    for (const checkSchemaName of [
      "repo-head-check",
      "repo-head-release-check",
      "repo-head-prod-size-check",
      "repo-head-ci-check",
    ] as const) {
      const checkSchema = spec.schemas[checkSchemaName];
      expect(checkSchema?.kind, checkSchemaName).toBe("struct");
      if (checkSchema?.kind === "struct") {
        expect(checkSchema.fields["repo"]?.schema, checkSchemaName).toMatchObject({
          kind: "enum",
          values: expectedRepoIds,
          audience: "agent",
        });
      }
    }

    const outcomeData = spec.schemas["outcome-data"];
    expect(outcomeData?.kind).toBe("struct");
    if (outcomeData?.kind === "struct") {
      expect(outcomeData.fields["repo"]).toEqual({
        optional: true,
        schema: { kind: "string", nonEmpty: true },
      });
    }

    expect(spec.roles["builder"]?.guide).toContain("repos[].id");

    const zeroAdmitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(zeroAdmitted)).toBe(true);
    if (Result.isFailure(zeroAdmitted)) return;
    const zeroSpec = guildInstallation(zeroAdmitted.success);

    const zeroBuildResult = zeroSpec.schemas["outcome-build-result"];
    expect(zeroBuildResult?.kind).toBe("union");
    if (zeroBuildResult?.kind === "union") {
      for (const variantName of ["Built", "AlreadyMet"] as const) {
        const variant = zeroBuildResult.variants[variantName];
        expect(variant?.kind, variantName).toBe("struct");
        if (variant?.kind === "struct") {
          expect(variant.fields["repo"]?.schema, variantName).toMatchObject({
            kind: "string",
            nonEmpty: true,
            audience: "agent",
          });
        }
      }
    }
    for (const checkSchemaName of [
      "repo-head-check",
      "repo-head-release-check",
      "repo-head-prod-size-check",
      "repo-head-ci-check",
    ] as const) {
      const checkSchema = zeroSpec.schemas[checkSchemaName];
      expect(checkSchema?.kind, checkSchemaName).toBe("struct");
      if (checkSchema?.kind === "struct") {
        expect(checkSchema.fields["repo"]?.schema, checkSchemaName).toMatchObject({
          kind: "string",
          nonEmpty: true,
          audience: "agent",
        });
      }
    }
  });
});
