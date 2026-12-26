import { GO } from "./delivery-decisions.ts";
import type { AdmittedGuildConfig } from "../../config/index.ts";
import { gardenContext, retroWindow, vitalSigns } from "../../queries/index.ts";
import {
  FINDING,
  READY_BREAK_FIXED,
  REOPEN_BREAK,
  SIZE_REFERENCE,
  bindChildOn,
  buildResult,
  driveOutcome,
  outcomeConfig,
} from "./outcome-template.ts";
import { casesHashOf, measureTable } from "./measure-table.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

const work = (
  id: string,
  from: string,
  to: string,
  readings: Readonly<Record<string, number>>,
) => ({
  ref: "run",
  state: "idle" as const,
  work: [
    {
      id,
      startedAt: `2026-01-01T00:00:${from}Z`,
      endedAt: `2026-01-01T00:00:${to}Z`,
      evidence: { readings, readingsScope: "turn" as const },
    },
  ],
});

const outcomeData = (title: string) => ({
  project: "alpha",
  title,
  doneWhen: "Checks green and observed",
  subtraction: "Remove superseded code path",
});

const closeWith = (head: string, healthReadings: Readonly<Record<string, number>>) =>
  ({
    lead: "$lead",
    prefix: head,
    project: "alpha",
    head,
    from: "designing",
    to: "closed",
    healthReadings,
  }) as const;

const healthEvent = (head: string, ok: boolean, readings: Readonly<Record<string, number>>) => ({
  kind: "check" as const,
  check: "health.no-regression",
  args: { repo: "alpha-svc", head },
  ok,
  evidence: { readings },
});

/** O3 shipped while O2 failed: both later outcomes read as a regression of the shipped O1. */
const REGRESSED_MIDWAY_TABLE = `
  estimate-ratio      0.75  1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  estimate-ratio      0.75  1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  estimate-ratio      0.75  1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  first-pass-rate     1     1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  first-pass-rate     1     1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  first-pass-rate     1     1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  lines-pruned        60    1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  lines-pruned        60    1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  lines-pruned        60    1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  measures-regressed  1     1767225600000  c-000003  alpha  alpha-svc  -          -         -      -              -  -  -
  measures-regressed  1     1767225600000  c-000005  alpha  alpha-svc  -          -         -      -              -  -  -
  order-to-seen       0     1767225600000  c-000001  alpha  alpha-svc  -          -         -      -              -  -  -
  order-to-seen       0     1767225600000  c-000003  alpha  alpha-svc  -          -         -      -              -  -  -
  order-to-seen       0     1767225600000  c-000005  alpha  alpha-svc  -          -         -      -              -  -  -
  reopen-rate         0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  reopen-rate         0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  reopen-rate         0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  review-rounds       1     1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  review-rounds       1     1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  review-rounds       1     1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  seen-share          1     1767225600000  c-000001  alpha  alpha-svc  -          -         -      -              -  -  -
  seen-share          1     1767225600000  c-000005  alpha  alpha-svc  -          -         -      -              -  -  -
  user-touches        0     1767225600000  c-000001  alpha  alpha-svc  user       -         -      -              -  -  -
  user-touches        0     1767225600000  c-000003  alpha  alpha-svc  user       -         -      -              -  -  -
  user-touches        0     1767225600000  c-000005  alpha  alpha-svc  user       -         -      -              -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  architect  s-000003  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000002  alpha  alpha-svc  reviewer   s-000004  case   c-000002       -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  architect  s-000006  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000004  alpha  alpha-svc  reviewer   s-000007  case   c-000004       -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  architect  s-000009  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000006  alpha  alpha-svc  reviewer   s-000010  case   c-000006       -  -  -
  `;

const REGRESSED_SHIPPED_TABLE = `
  estimate-ratio      0.75  1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  estimate-ratio      0.75  1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  estimate-ratio      0.75  1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  first-pass-rate     1     1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  first-pass-rate     1     1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  first-pass-rate     1     1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  lines-pruned        60    1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  lines-pruned        60    1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  lines-pruned        60    1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  measures-regressed  1     1767225600000  c-000003  alpha  alpha-svc  -          -         -      -              -  -  -
  measures-regressed  1     1767225600000  c-000005  alpha  alpha-svc  -          -         -      -              -  -  -
  order-to-seen       0     1767225600000  c-000001  alpha  alpha-svc  -          -         -      -              -  -  -
  order-to-seen       0     1767225600000  c-000003  alpha  alpha-svc  -          -         -      -              -  -  -
  order-to-seen       0     1767225600000  c-000005  alpha  alpha-svc  -          -         -      -              -  -  -
  reopen-rate         0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  reopen-rate         0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  reopen-rate         0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  review-rounds       1     1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  review-rounds       1     1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  review-rounds       1     1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  seen-share          1     1767225600000  c-000001  alpha  alpha-svc  -          -         -      -              -  -  -
  seen-share          1     1767225600000  c-000003  alpha  alpha-svc  -          -         -      -              -  -  -
  seen-share          1     1767225600000  c-000005  alpha  alpha-svc  -          -         -      -              -  -  -
  user-touches        0     1767225600000  c-000001  alpha  alpha-svc  user       -         -      -              -  -  -
  user-touches        0     1767225600000  c-000003  alpha  alpha-svc  user       -         -      -              -  -  -
  user-touches        0     1767225600000  c-000005  alpha  alpha-svc  user       -         -      -              -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  architect  s-000003  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000002  alpha  alpha-svc  reviewer   s-000004  case   c-000002       -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  architect  s-000006  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  builder    s-000005  case   c-000003       -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000003  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000004  alpha  alpha-svc  reviewer   s-000007  case   c-000004       -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  architect  s-000009  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  builder    s-000008  case   c-000005       -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000005  alpha  alpha-svc  lead       s-000001  field  project=alpha  -  -  -
  wait-by-role        0     1767225600000  c-000006  alpha  alpha-svc  reviewer   s-000010  case   c-000006       -  -  -
  `;

function o3ShippedWhileO2Fails(config: AdmittedGuildConfig, id: string, title: string) {
  const opened = storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-55")],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "alpha" })
    .open("$o1", { protocol: "outcome", scope: "alpha", data: outcomeData("First outcome") });
  const first = driveOutcome(opened, {
    case: "$o1",
    ...closeWith("head-r1", { "lint-warnings": 3, "test-duration": 1000 }),
  }).open("$o2", { protocol: "outcome", scope: "alpha", data: outcomeData("Reworked outcome") });
  const failing = driveOutcome(first, {
    case: "$o2",
    ...closeWith("head-r2", {}),
    to: "released",
  })
    .worldEvent({
      kind: "check",
      check: "production.seen",
      args: { project: "alpha", head: "head-r2" },
      ok: true,
    })
    .worldEvent(healthEvent("head-r2", false, { "lint-warnings": 6, "test-duration": 1000 }))
    .open("$o3", { protocol: "outcome", scope: "alpha", data: outcomeData("Third outcome") });
  return driveOutcome(failing, {
    case: "$o3",
    ...closeWith("head-r3", { "lint-warnings": 5, "test-duration": 900, coverage: 10 }),
  });
}

function buildMeasuresRegressedScenarios(
  config: AdmittedGuildConfig,
): readonly NamedScenarioFile[] {
  const midway = o3ShippedWhileO2Fails(
    config,
    "guild/w54-measures-regressed-midway",
    "measures-regressed never takes a failed reading as the baseline: o3 ships while o2 still fails",
  );
  const shipped = o3ShippedWhileO2Fails(
    config,
    "guild/w54-measures-regressed",
    "measures-regressed counts declared measures that moved the wrong way against the last reading another outcome shipped",
  )
    .worldEvent(healthEvent("head-r2", true, { "lint-warnings": 3, "test-duration": 1000 }))
    .answer(
      { case: "$o2", seat: "$lead", payload: { _tag: "Close", prune: "Removed legacy path" } },
      { expect: { states: { $o2: "closed" } } },
    );
  const context = {
    project: "alpha",
    repo: "alpha-svc",
    state: "closed",
    protocol: "outcome",
    at: 1767225600000,
    elapsedMs: 0,
    reviewRounds: 1,
    reopens: 0,
    merged: null,
    findings: [],
    decisions: [],
  };
  const midwayBuilt = midway.build();
  const shippedBuilt = shipped.build();
  return [
    {
      fileName: "77-w54-measures-regressed-midway.scenario.json",
      scenario: midwayBuilt,
      queryProofs: [
        {
          view: vitalSigns,
          rows: measureTable(casesHashOf(midwayBuilt.spec), REGRESSED_MIDWAY_TABLE),
        },
      ],
    },
    {
      fileName: "77-w54-measures-regressed.scenario.json",
      scenario: shippedBuilt,
      queryProofs: [
        {
          view: vitalSigns,
          rows: measureTable(casesHashOf(shippedBuilt.spec), REGRESSED_SHIPPED_TABLE),
        },
        {
          view: gardenContext,
          args: { project: "alpha", repo: "alpha-svc" },
          rows: [
            {
              ...context,
              case: "c-000003",
              title: "Reworked outcome",
              health: [
                {
                  fact: "f-000191",
                  ok: 0,
                  readings: { "lint-warnings": 6, "test-duration": 1000 },
                },
                {
                  fact: "f-000289",
                  ok: 1,
                  readings: { "lint-warnings": 3, "test-duration": 1000 },
                },
              ],
            },
            {
              ...context,
              case: "c-000005",
              title: "Third outcome",
              health: [
                {
                  fact: "f-000283",
                  ok: 1,
                  readings: { "lint-warnings": 5, "test-duration": 900, coverage: 10 },
                },
              ],
            },
            {
              ...context,
              case: "c-000001",
              title: "First outcome",
              health: [
                {
                  fact: "f-000094",
                  ok: 1,
                  readings: { "lint-warnings": 3, "test-duration": 1000 },
                },
              ],
            },
          ],
        },
      ],
    },
  ];
}

export function buildVitalSignsScenarios(): readonly NamedScenarioFile[] {
  const config = outcomeConfig([
    {
      id: "alpha",
      productionCheck: {
        _tag: "Endpoint",
        url: "https://alpha.example.invalid/health",
        expectStatus: 200,
      },
    },
    { id: "beta", productionReady: false, measureCommand: ["just", "measure"] },
  ]);

  const betaDesign = {
    _tag: "Design",
    decisions: [],
    summary: "Keep routing table internal",
    removes: "Removes dead branch in beta handler",
    plan: [{ title: "Simplify beta handler", estLines: 100 }] as const,
    estimatedLines: 100,
    sizeReference: SIZE_REFERENCE,
    changeKind: "same-shape",
    invariants: ["Routing stays internal"],
    outOfScope: [],
  } as const;

  const builtScenario = storyScenario({
    id: scenarioId("guild/story-55-vital-signs"),
    title: "Stories 54-55: vital-signs query reads all 10 ready measures from a real trail",
    stories: [storyId("story-54"), storyId("story-55")],
    origin: {
      kind: "compiled-from-config",
      config,
    },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", {
      protocol: "outcome",
      scope: "alpha",
      data: {
        project: "alpha",
        title: "Alpha seen outcome",
        doneWhen: "Checks green and observed",
        subtraction: "Remove superseded code path",
      },
    })
    .bindSeat("$lead_a", { binding: "field", role: "lead", field: "project", value: "alpha" })
    .bindSeat("$builder_a", {
      binding: "case",
      role: "builder",
      case: "$o1",
    })
    .runnerReport({
      seat: "$builder_a",
      report: {
        ref: "run-a",
        state: "working",
        holder: { model: "model-a", account: "acct-a", runtime: "rt-a" },
      },
    })
    .clock({ advanceMs: 10_000 })
    .withScope(
      "a",
      { cases: { $o1: "$o1" }, seats: { $lead_a: "$lead_a", $builder_a: "$builder_a" } },
      (sub) =>
        driveOutcome(sub, {
          case: "$o1",
          lead: "$lead_a",
          builder: "$builder_a",
          prefix: "alpha",
          project: "alpha",
          head: "head-a1",
          from: "designing",
          to: "closed",
        }),
    )
    .open("$o2", {
      protocol: "outcome",
      scope: "beta",
      data: {
        project: "beta",
        title: "Beta reopened outcome",
        doneWhen: "Checks green",
        subtraction: "Remove dead branch",
      },
    })
    .bindSeat("$lead_b", { binding: "field", role: "lead", field: "project", value: "beta" })
    .bindSeat("$builder_b", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .clock({ advanceMs: 20_000 })
    .bindSeat("$arch2", { binding: "field", role: "architect", field: "project", value: "beta" })
    .answer({ case: "$o2", seat: "$arch2", payload: { ...betaDesign } })
    .answer({ case: "$o2", seat: "$lead_b", payload: GO })
    .answer(
      {
        case: "$o2",
        seat: "$builder_b",
        payload: { ...buildResult("beta-svc", "head-b1", 250), removedLines: 10 },
      },
      {
        bind: { $rr1: bindChildOn("$o2", "reading", "reviewer") },
      },
    )
    .bindSeat("$rev_b1", { binding: "case", role: "reviewer", case: "$rr1" })
    .answer({ case: "$rr1", seat: "$rev_b1", payload: REOPEN_BREAK })
    .answer({
      case: "$o2",
      seat: "$lead_b",
      payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
    })
    .answer(
      {
        case: "$o2",
        seat: "$builder_b",
        payload: { ...buildResult("beta-svc", "head-b2", 260), removedLines: 25 },
      },
      {
        bind: { $rr2: bindChildOn("$o2", "reading", "reviewer") },
      },
    )
    .bindSeat("$rev_b2", { binding: "case", role: "reviewer", case: "$rr2" })
    .answer({ case: "$rr2", seat: "$rev_b2", payload: READY_BREAK_FIXED })
    .answer({ case: "$o2", seat: "$lead_b", payload: { _tag: "Accept", decisions: [] } })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "beta-svc", head: "head-b2", after: "", at: "head" },
      ok: true,
    })
    .answer({ case: "$o2", seat: "$lead_b", payload: { _tag: "Merge", decisions: [] } })
    .worldEvent({
      kind: "check",
      check: "github.merged",
      args: { repo: "beta-svc", head: "head-b2" },
      ok: true,
    })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "beta-svc", head: "head-b2", after: "", at: "merge-commit" },
      ok: true,
    })
    .worldEvent({
      kind: "check",
      check: "release.published",
      args: { repo: "beta-svc", head: "head-b2", attempt: "" },
      ok: true,
    })
    .answer({
      case: "$o2",
      seat: "$lead_b",
      payload: { _tag: "EndAtReleased", decisions: [], reason: "Project not yet in production" },
    })
    .message(
      {
        case: "$o2",
        seat: "$user",
        toRole: "lead",
        messageKind: "ask-brief",
        payload: { brief: TRACER_VALID_BRIEF },
      },
      { bind: { $m1: { kind: "message", messageKind: "ask-brief", case: "$o2" } } },
    )
    .clock({ advanceMs: 5_000 })
    .read({ seat: "$lead_b", message: "$m1" })
    .worldEvent({
      kind: "check",
      check: "health.no-regression",
      args: { repo: "beta-svc", head: "head-b2" },
      ok: true,
    })
    .answer({
      case: "$o2",
      seat: "$lead_b",
      payload: { _tag: "Close", prune: "Removed dead branch" },
    })
    .runnerReport({
      seat: "$builder_a",
      report: work("w-a1", "00", "10", {
        usd: 0.5,
        "tokens.input": 1000,
        "tokens.output": 200,
        "tokens.cacheRead": 5000,
        "tokens.cacheWrite": 300,
      }),
    })
    .runnerReport({ seat: "$lead_b", report: work("w-lb1", "30", "35", { usd: 0.25 }) })
    .clock({ advanceMs: 20_000 })
    .runnerReport({ seat: "$user", report: work("w-u1", "40", "50", { usd: 0.1 }) })
    .runnerReport({ seat: "$user", report: work("w-u1", "40", "50", { usd: 0.1 }) })
    .build();

  return [
    {
      fileName: "57-story-55-vital-signs.scenario.json",
      scenario: builtScenario,
      queryProofs: [
        {
          view: retroWindow,
          args: { project: "alpha", outcome: "all" },
          rows: [
            {
              case: "c-000001",
              project: "alpha",
              repo: "alpha-svc",
              protocol: "outcome",
              state: "closed",
              title: "Alpha seen outcome",
              at: 1767225610000,
              elapsedMs: 10000,
              openedSeq: 2,
              reviewRounds: 1,
              reopens: 0,
              consults: [],
              escalations: [],
              escalationClosures: [],
              findings: [],
              verdicts: [
                {
                  case: "c-000002",
                  fact: "f-000062",
                  reader: "reviewer",
                  round: "f-000029",
                  verdict: "Ready",
                },
              ],
              health: [],
              decisions: [],
              usd: 0.5,
              cancellation: null,
              merged: null,
              targetOutcome: null,
              targetWork: null,
              summary: null,
              conclusion: null,
              report: null,
              turns: [
                {
                  fact: "f-000257",
                  seat: "s-000002",
                  role: "builder",
                  profile: null,
                  session: null,
                  result: null,
                  usd: 0.5,
                  input: 1000,
                  output: 200,
                  cacheRead: 5000,
                  cacheWrite: 300,
                },
              ],
            },
          ],
        },
        {
          view: retroWindow,
          args: { project: "beta", outcome: "c-000003" },
          rows: [
            {
              case: "c-000003",
              project: "beta",
              repo: "beta-svc",
              protocol: "outcome",
              state: "closed",
              title: "Beta reopened outcome",
              at: 1767225635000,
              elapsedMs: 25000,
              openedSeq: 102,
              reviewRounds: 2,
              reopens: 1,
              consults: [],
              escalations: [],
              escalationClosures: [],
              findings: [{ case: "c-000004", title: FINDING.title }],
              verdicts: [
                {
                  case: "c-000004",
                  fact: "f-000162",
                  reader: "reviewer",
                  round: "f-000129",
                  verdict: "Reopen",
                },
                {
                  case: "c-000005",
                  fact: "f-000210",
                  reader: "reviewer",
                  round: "f-000178",
                  verdict: "Ready",
                },
              ],
              health: [],
              decisions: [],
              usd: 0.25,
              cancellation: null,
              merged: null,
              targetOutcome: null,
              targetWork: null,
              summary: null,
              conclusion: null,
              report: null,
              turns: [
                {
                  fact: "f-000259",
                  seat: "s-000005",
                  role: "lead",
                  profile: null,
                  session: null,
                  result: null,
                  usd: 0.25,
                  input: null,
                  output: null,
                  cacheRead: null,
                  cacheWrite: null,
                },
              ],
            },
          ],
        },
        {
          view: vitalSigns,
          rows: measureTable(
            casesHashOf(builtScenario.spec),
            `
            estimate-ratio      0.75   1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            estimate-ratio      2.5    1767225630000  c-000003  beta   beta-svc   builder    s-000006  case   c-000003       -        -       -
            first-pass-rate     1      1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            first-pass-rate     0      1767225630000  c-000003  beta   beta-svc   builder    s-000006  case   c-000003       -        -       -
            idle-wakes          1      1767225655000  -         -      -          user       s-000007  all    -              -        -       -
            lines-pruned        60     1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            lines-pruned        25     1767225630000  c-000003  beta   beta-svc   builder    s-000006  case   c-000003       -        -       -
            order-to-seen       10000  1767225610000  c-000001  alpha  alpha-svc  -          -         -      -              -        -       -
            reopen-rate         0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -        -       -
            reopen-rate         0      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            reopen-rate         1      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            review-rounds       1      1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            review-rounds       2      1767225630000  c-000003  beta   beta-svc   builder    s-000006  case   c-000003       -        -       -
            seen-share          1      1767225610000  c-000001  alpha  alpha-svc  -          -         -      -              -        -       -
            time-to-ack         -      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            time-to-read        5000   1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            tokens-cache-read   5000   1767225635000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            tokens-cache-write  300    1767225635000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            tokens-input        1000   1767225635000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            tokens-output       200    1767225635000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            usd                 0.25   1767225635000  -         -      -          lead       s-000005  field  project=beta   -        -       -
            usd                 0.5    1767225635000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            usd                 0.1    1767225655000  -         -      -          user       s-000007  all    -              -        -       -
            user-touches        0      1767225610000  c-000001  alpha  alpha-svc  user       -         -      -              -        -       -
            user-touches        1      1767225630000  c-000003  beta   beta-svc   user       -         -      -              -        -       -
            wait-by-role        10000  1767225610000  c-000001  alpha  alpha-svc  architect  s-000003  field  project=alpha  -        -       -
            wait-by-role        0      1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001       model-a  acct-a  rt-a
            wait-by-role        0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -        -       -
            wait-by-role        0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -        -       -
            wait-by-role        0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -        -       -
            wait-by-role        0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  project=alpha  -        -       -
            wait-by-role        0      1767225610000  c-000002  alpha  alpha-svc  reviewer   s-000004  case   c-000002       -        -       -
            wait-by-role        20000  1767225630000  c-000003  beta   beta-svc   architect  s-000008  field  project=beta   -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   builder    s-000006  case   c-000003       -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   builder    s-000006  case   c-000003       -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            wait-by-role        0      1767225630000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            wait-by-role        0      1767225630000  c-000004  beta   beta-svc   reviewer   s-000009  case   c-000004       -        -       -
            wait-by-role        0      1767225630000  c-000005  beta   beta-svc   reviewer   s-000010  case   c-000005       -        -       -
            wait-by-role        5000   1767225635000  c-000003  beta   beta-svc   lead       s-000005  field  project=beta   -        -       -
            `,
          ),
        },
      ],
    },
    ...buildMeasuresRegressedScenarios(config),
  ];
}
