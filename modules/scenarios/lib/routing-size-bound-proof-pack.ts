import type { TelarScenarioV1 } from "telar/scenario";
import { testConfig, testConfigInput } from "../../config/index.ts";
import { checkGateReleaseSpec } from "./check-gate-spec.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a builder on a small design routes to a cheaper model", written from its
// doneWhen, invariants and outOfScope alone. A routing rule's match carries an optional
// `maxEstimatedLines`; the team configuration, not guild code, names the bound and the model.
// Admission accepts a bounded rule beside the unbounded rule of the same role, refuses a second
// rule with the same bound as a duplicate scope, and refuses a bound that is not a non-negative
// integer.

function sizeBoundAdmission(): TelarScenarioV1 {
  const base = testConfigInput();
  const acct0 = base.accounts[0];
  const acct1 = base.accounts[1];
  if (acct0 === undefined || acct1 === undefined) {
    throw new Error("testConfigInput missing base accounts");
  }
  const small = {
    match: { role: "builder", maxEstimatedLines: 150 },
    prefer: { account: acct1.id },
  };
  const large = { match: { role: "builder" }, prefer: { account: acct0.id } };
  const bounded = (maxEstimatedLines: unknown) => ({
    match: { role: "builder", maxEstimatedLines },
    prefer: { account: acct0.id },
  });
  return storyScenario({
    id: scenarioId("config/routing-size-bound-admission"),
    title:
      "Story 45 & 46: admission accepts routing[].match.maxEstimatedLines beside the unbounded rule, refuses a duplicate bound and refuses a bound that is not a non-negative integer",
    stories: [storyId("story-45"), storyId("story-46")],
    origin: { kind: "plugin-config", config: testConfig(), spec: checkGateReleaseSpec() },
  })
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: {
          ...base,
          routing: [large, small, bounded(400), bounded(0)],
        },
      },
      {
        id: "admit-bounded-rules",
        note: "one unbounded builder rule and builder rules with bounds 150, 400 and 0 are different scopes and admit cleanly",
        expect: { extensions: { "guild.config-errors": [] } },
      },
    )
    .extension(
      {
        kind: "guild.config-check",
        rawConfig: { ...base, routing: [small, large, bounded(150)] },
      },
      {
        id: "refuse-duplicate-bound",
        note: "a second builder rule with bound 150 repeats a scope, whatever its account",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "semantic",
                path: ["routing", 2, "match"],
                code: "DuplicateRoutingScope",
              },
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
        id: "refuse-invalid-bound",
        note: "a negative, fractional or non-numeric bound fails the schema stage at the bound's own path",
        expect: {
          extensions: {
            "guild.config-errors": [
              {
                stage: "schema",
                path: ["routing", 0, "match", "maxEstimatedLines"],
                code: "InvalidValue",
              },
              {
                stage: "schema",
                path: ["routing", 1, "match", "maxEstimatedLines"],
                code: "InvalidValue",
              },
              {
                stage: "schema",
                path: ["routing", 2, "match", "maxEstimatedLines"],
                code: "InvalidType",
              },
            ],
          },
        },
      },
    )
    .build();
}

export function buildRoutingSizeBoundProofScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "14-routing-size-bound-admission.scenario.json",
      scenario: sizeBoundAdmission(),
    },
  ];
}
