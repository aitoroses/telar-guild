import type { TelarScenarioV1 } from "telar/scenario";
import { testConfig, testConfigInput } from "../../config/index.ts";
import { checkGateReleaseSpec } from "./check-gate-spec.ts";
import { configScenarioPack } from "./config-pack.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

function unknownProtocolRefused(): TelarScenarioV1 {
  const base = testConfigInput();
  const baseProj = base.projects[0];
  if (baseProj === undefined) {
    throw new Error("testConfigInput missing base project");
  }
  const spec = checkGateReleaseSpec();
  return storyScenario({
    id: scenarioId("config/unknown-protocol-refused"),
    title: "Story 49: admission refuses unknown project protocols with UnknownProtocol",
    stories: [storyId("story-49")],
    origin: { kind: "plugin-config", config: testConfig(), spec },
  })
    .extension(
      {
        kind: "guild.config-check",
        resolveFor: { projectId: baseProj.id, repoId: baseProj.repos[0].id },
      },
      {
        id: "admit-built-in-kind",
        note: "built-in kinds resolve only defined protocols",
        expect: {
          extensions: {
            "guild.config-errors": [],
            "guild.resolved-project": {
              id: baseProj.id,
              protocols: ["outcome"],
            },
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          projects: [{ ...baseProj, protocols: ["outcome", "health", "release"] }],
        },
      },
      {
        id: "refuse-unknown-protocols",
        note: "unknown protocols fail admission with valid names",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["projects", 0, "protocols", 1],
                code: "UnknownProtocol",
                fix: { $contains: "outcome" },
              },
              {
                stage: "semantic",
                path: ["projects", 0, "protocols", 2],
                code: "UnknownProtocol",
                fix: { $contains: "outcome" },
              },
            ],
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          projects: [{ ...baseProj, protocols: ["health"] }],
        },
      },
      {
        id: "refuse-unknown-without-outcome",
        note: "unknown protocol without outcome reports both UnknownProtocol and MissingOutcomeProtocol",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["projects", 0, "protocols", 0],
                code: "UnknownProtocol",
                fix: { $contains: "outcome" },
              },
              {
                stage: "semantic",
                path: ["projects", 0, "protocols"],
                code: "MissingOutcomeProtocol",
              },
            ],
          },
        },
      },
    )
    .build();
}

function missingAccount(role: string) {
  return { stage: "semantic", path: ["seating", role, "provider"], code: "MissingProviderAccount" };
}

function invalidAccountCapRefused(): TelarScenarioV1 {
  const base = testConfigInput();
  return storyScenario({
    id: scenarioId("config/invalid-account-cap-refused"),
    title: "Story 46: admission refuses an account cap above 1 and the seats it leaves unserved",
    stories: [storyId("story-46")],
    origin: { kind: "plugin-config", config: testConfig(), spec: checkGateReleaseSpec() },
  })
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          accounts: base.accounts.map((account, i) =>
            i === 0 ? { ...account, cap: 1.5 } : account,
          ),
        },
      },
      {
        id: "refuse-cap-above-one",
        note: "a cap outside (0, 1] fails the schema stage and its provider's seats lose their account",
        expect: {
          extensions: {
            "guild.config-errors": [
              { stage: "schema", path: ["accounts", 0, "cap"], code: "InvalidValue" },
              missingAccount("chief-of-staff"),
              missingAccount("lead"),
              missingAccount("builder"),
            ],
          },
        },
      },
    )
    .build();
}

function openingOutsideConfigRefused(): TelarScenarioV1 {
  const base = testConfigInput();
  const area = base.areas[0]?.id;
  const project = base.projects[0]?.id;
  if (area === undefined || project === undefined) {
    throw new Error("testConfigInput missing base area or project");
  }
  const outcome = { title: "Ship it", doneWhen: "It runs", subtraction: "Nothing to remove." };
  return storyScenario({
    id: scenarioId("config/opening-outside-config-refused"),
    title: "Story 49: admission refuses an opening whose area or project the configuration lacks",
    stories: [storyId("story-49")],
    origin: { kind: "plugin-config", config: testConfig(), spec: checkGateReleaseSpec() },
  })
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          initialCases: [
            { area, title: "Kickoff", question: "What ships first?" },
            { project, ...outcome },
          ],
        },
      },
      {
        id: "admit-declared-openings",
        note: "openings in a declared area and project admit",
        expect: { extensions: { "guild.config-errors": [] } },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          initialCases: [
            { area: "nowhere", title: "Kickoff", question: "What ships first?" },
            { project: "nowhere", ...outcome },
          ],
        },
      },
      {
        id: "refuse-undeclared-openings",
        note: "each opening outside the configuration fails with its path and the declared names",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["initialCases", 0, "area"],
                code: "UnknownArea",
                fix: { $contains: area },
              },
              {
                stage: "semantic",
                path: ["initialCases", 1, "project"],
                code: "UnknownProject",
                fix: { $contains: project },
              },
            ],
          },
        },
      },
    )
    .build();
}

function routingAndAccountsAdmission(): TelarScenarioV1 {
  const base = testConfigInput();
  const acct0 = base.accounts[0];
  const acct1 = base.accounts[1];
  if (acct0 === undefined || acct1 === undefined) {
    throw new Error("testConfigInput missing base accounts");
  }
  const restrictedAccounts = [
    { ...acct0, id: "core-only", allowedAreas: ["core"] },
    { ...acct1, id: "platform-only", allowedAreas: ["platform"] },
  ];
  return storyScenario({
    id: scenarioId("config/routing-and-accounts-admission"),
    title:
      "Story 45 & 46: admission accepts valid accounts[] + routing[] and refuses unknown accounts, duplicate scopes, allowedAreas breaches, and prototype-polluting providerOptions",
    stories: [storyId("story-45"), storyId("story-46")],
    origin: { kind: "plugin-config", config: testConfig(), spec: checkGateReleaseSpec() },
  })
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          accounts: [
            {
              ...acct0,
              defaultModel: "model-opus",
              defaultEffort: "xhigh",
              providerOptions: { mode: "bypassPermissions" },
              enabled: true,
            },
            {
              ...acct1,
              defaultModel: "model-sonnet",
              defaultEffort: "max",
              enabled: false,
            },
          ],
          routing: [
            {
              match: {},
              prefer: { account: acct0.id },
              fallback: [{ account: acct1.id, effort: "medium" }],
            },
            {
              match: { project: "demo-app", role: "architect" },
              prefer: { account: acct0.id, model: "model-opus", effort: "max" },
            },
          ],
        },
      },
      {
        id: "admit-valid-routing",
        note: "valid extended accounts[] and scoped routing[] admit cleanly",
        expect: { extensions: { "guild.config-errors": [] } },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          accounts: restrictedAccounts,
          routing: [
            {
              match: { area: "platform" },
              prefer: { account: "core-only" },
              fallback: [{ account: "ghost-account" }],
            },
            {
              match: { area: "platform" },
              prefer: { account: "platform-only" },
            },
            {
              match: { project: "demo-app" },
              prefer: { account: "platform-only" },
            },
            {
              match: { area: "missing-area", project: "missing-project" },
              prefer: { account: "core-only" },
            },
          ],
        },
      },
      {
        id: "refuse-routing-invariants",
        note: "unknown accounts, duplicate match scopes, undeclared areas/projects, and direct or project-inferred allowedAreas breaches fail with exact paths",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["routing", 0, "prefer", "account"],
                code: "DisallowedAccountArea",
              },
              {
                stage: "semantic",
                path: ["routing", 0, "fallback", 0, "account"],
                code: "UnknownAccount",
              },
              {
                stage: "semantic",
                path: ["routing", 1, "match"],
                code: "DuplicateRoutingScope",
              },
              {
                stage: "semantic",
                path: ["routing", 2, "prefer", "account"],
                code: "DisallowedAccountArea",
              },
              {
                stage: "semantic",
                path: ["routing", 3, "match", "area"],
                code: "UnknownArea",
              },
              {
                stage: "semantic",
                path: ["routing", 3, "match", "project"],
                code: "UnknownProject",
              },
            ],
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          accounts: [
            {
              ...acct0,
              providerOptions: { ["__proto__"]: "evil", mode: "ok" },
            },
            acct1,
          ],
        },
      },
      {
        id: "refuse-proto-provider-options",
        note: "own __proto__ key in accounts[].providerOptions fails schema validation with InvalidValue",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "schema",
                path: ["accounts", 0, "providerOptions"],
                code: "InvalidValue",
                fix: { $contains: "__proto__" },
              },
              missingAccount("chief-of-staff"),
              missingAccount("lead"),
              missingAccount("builder"),
            ],
          },
        },
      },
    )
    .build();
}

function badSizeBound(index: number, code: string) {
  return {
    stage: "schema",
    path: ["routing", index, "match", "maxEstimatedLines"],
    code,
    fix: "Set maxEstimatedLines to a non-negative integer",
  };
}

function routingSizeBoundAdmission(): TelarScenarioV1 {
  const base = testConfigInput();
  const acct0 = base.accounts[0];
  const acct1 = base.accounts[1];
  if (acct0 === undefined || acct1 === undefined) {
    throw new Error("testConfigInput missing base accounts");
  }
  const unbounded = { match: { role: "builder" }, prefer: { account: acct0.id } };
  const bounded = (maxEstimatedLines: unknown) => ({
    match: { role: "builder", maxEstimatedLines },
    prefer: { account: acct1.id, effort: "high" },
  });
  return storyScenario({
    id: scenarioId("config/routing-size-bound-admission"),
    title:
      "Story 45: admission accepts routing match maxEstimatedLines beside the unbounded rule, refuses a duplicate bound and refuses a negative, fractional or non-numeric bound",
    stories: [storyId("story-45")],
    origin: { kind: "plugin-config", config: testConfig(), spec: checkGateReleaseSpec() },
  })
    .extension(
      { kind: "guild.config-check", rawConfig: { ...base, routing: [unbounded, bounded(150)] } },
      {
        id: "admit-size-bound-beside-unbounded",
        note: "a builder rule bounded at 150 lines and the unbounded builder rule are distinct scopes",
        expect: { extensions: { "guild.config-errors": [] } },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: { ...base, routing: [unbounded, bounded(150), bounded(150)] },
      },
      {
        id: "refuse-duplicate-size-bound",
        note: "two builder rules with the same bound are one scope declared twice",
        expect: {
          extensions: {
            "guild.config-errors": [
              { stage: "semantic", path: ["routing", 2, "match"], code: "DuplicateRoutingScope" },
            ],
          },
        },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: { ...base, routing: [bounded(-1), bounded(1.5), bounded("150")] },
      },
      {
        id: "refuse-invalid-size-bound",
        note: "a negative, fractional or non-numeric bound fails schema validation",
        expect: {
          extensions: {
            "guild.config-errors": [
              badSizeBound(0, "InvalidValue"),
              badSizeBound(1, "InvalidValue"),
              badSizeBound(2, "InvalidType"),
            ],
          },
        },
      },
    )
    .build();
}

function sharedRepoHealthMeasureRefused(): TelarScenarioV1 {
  const base = testConfigInput();
  const baseProj = base.projects[0];
  const sharedRepo = baseProj?.repos[1];
  if (baseProj === undefined || sharedRepo === undefined) {
    throw new Error("testConfigInput missing base project or shared repo");
  }
  type Measure = readonly [string, ...string[]] | undefined;
  const measure: Measure = ["just", "measure"];
  const twoProjects = (alpha: Measure, beta: Measure) => ({
    ...base,
    projects: [alpha, beta].map((measureCommand, i) => ({
      ...baseProj,
      id: i === 0 ? "alpha" : "beta",
      productionReady: false,
      repos: [measureCommand === undefined ? sharedRepo : { ...sharedRepo, measureCommand }],
    })),
  });
  const cases: readonly {
    readonly id: string;
    readonly note: string;
    readonly alpha: Measure;
    readonly beta: Measure;
    readonly refused: boolean;
  }[] = [
    {
      id: "first-project-measures",
      note: "alpha measures shared-lib and beta does not",
      alpha: measure,
      beta: undefined,
      refused: true,
    },
    {
      id: "second-project-measures",
      note: "beta measures shared-lib and alpha does not",
      alpha: undefined,
      beta: measure,
      refused: true,
    },
    {
      id: "both-measure-alike",
      note: "both projects measure shared-lib with the same command",
      alpha: measure,
      beta: measure,
      refused: false,
    },
    {
      id: "neither-measures",
      note: "neither project measures shared-lib",
      alpha: undefined,
      beta: undefined,
      refused: false,
    },
  ];
  let builder = storyScenario({
    id: scenarioId("config/shared-repo-health-measure-refused"),
    title:
      "Story 48: admission refuses a repo shared by two projects when only one measures its health",
    stories: [storyId("story-48")],
    origin: { kind: "plugin-config", config: testConfig(), spec: checkGateReleaseSpec() },
  });
  for (const c of cases) {
    const input = { kind: "guild.config-check" as const, rawConfig: twoProjects(c.alpha, c.beta) };
    if (!c.refused) {
      builder = builder.extension(input, {
        id: `admit-${c.id}`,
        note: `${c.note}, so admission passes`,
        expect: { extensions: { "guild.config-errors": [] } },
      });
      continue;
    }
    for (const name of [sharedRepo.id, "alpha", "beta"]) {
      builder = builder.extension(input, {
        id: `refuse-${c.id}-names-${name}`,
        note: `${c.note}, so admission refuses with one error naming ${name}`,
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                code: "ConflictingRepoMeasureCommand",
                reason: { $contains: `"${name}"` },
              },
            ],
          },
        },
      });
    }
  }
  return builder.build();
}

export function buildConfigAdmissionScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "07-unknown-protocol-refused.scenario.json",
      scenario: unknownProtocolRefused(),
    },
    {
      fileName: "08-invalid-account-cap-refused.scenario.json",
      scenario: invalidAccountCapRefused(),
    },
    {
      fileName: "10-opening-outside-config-refused.scenario.json",
      scenario: openingOutsideConfigRefused(),
    },
    {
      fileName: "11-routing-and-accounts-admission.scenario.json",
      scenario: routingAndAccountsAdmission(),
    },
    {
      fileName: "11-routing-size-bound-admission.scenario.json",
      scenario: routingSizeBoundAdmission(),
    },
    {
      fileName: "13-shared-repo-health-measure-refused.scenario.json",
      scenario: sharedRepoHealthMeasureRefused(),
    },
    ...configScenarioPack(testConfig()).map((scenario, i) => ({
      fileName: `09-team-config-pack-${i}.scenario.json`,
      scenario,
    })),
  ];
}
