import type { AdmittedGuildConfig } from "../../config/index.ts";
import {
  arrivesMeasures,
  convergesMeasures,
  costsMeasures,
  measuresRegressed,
  worksMeasures,
} from "../../queries/index.ts";
import {
  FINDING,
  PROOF_REF,
  READY_BREAK,
  READY_SHAPE,
  REOPEN_BREAK,
  bindChildOn,
  buildResult,
  driveOutcome,
  outcomeConfig,
} from "./outcome-template.ts";
import { buildEscapedDefectsScenario } from "./escaped-defects-pack.ts";
import { measureTable } from "./measure-table.ts";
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
    { id, startedAt: `2026-01-01T00:00:${from}Z`, endedAt: `2026-01-01T00:00:${to}Z`, readings },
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

/** The cases hash of the vital-signs configuration's spec, shared by every scenario in this pack. */
const VITAL_SIGNS_SPEC = "7339019be029dcb6526b91f2af57835fe83430e4a4ba7509264eca5065101e4f";

/** O3 shipped while O2 failed: both later outcomes read as a regression of the shipped O1. */
const REGRESSED_ROWS = measureTable(
  VITAL_SIGNS_SPEC,
  `
  measures-regressed  1  1767225600000  c-000007  alpha  alpha-svc  -  -  -  -  -  -  -
  measures-regressed  1  1767225600000  c-000013  alpha  alpha-svc  -  -  -  -  -  -  -
  `,
);

function o3ShippedWhileO2Fails(config: AdmittedGuildConfig, id: string, title: string) {
  const opened = storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-55")],
    origin: { kind: "compiled-from-config", config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "scope", value: "alpha" })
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
  return [
    {
      fileName: "77-w54-measures-regressed-midway.scenario.json",
      scenario: midway.build(),
      queryProofs: [{ query: measuresRegressed, rows: REGRESSED_ROWS }],
    },
    {
      fileName: "77-w54-measures-regressed.scenario.json",
      scenario: shipped.build(),
      queryProofs: [{ query: measuresRegressed, rows: REGRESSED_ROWS }],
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
    { id: "beta", productionReady: false },
  ]);

  const betaDesign = {
    summary: "Keep routing table internal",
    removes: "Removes dead branch in beta handler",
    plan: [{ title: "Simplify beta handler", estLines: 100 }] as const,
    estimatedLines: 100,
    changesShape: false,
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
    .bindSeat("$lead_a", { binding: "field", role: "lead", field: "scope", value: "alpha" })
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
    .bindSeat("$lead_b", { binding: "field", role: "lead", field: "scope", value: "beta" })
    .bindSeat("$builder_b", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$user", { binding: "all", role: "user" })
    .clock({ advanceMs: 20_000 })
    .answer(
      { case: "$o2", seat: "$builder_b", payload: { ...betaDesign } },
      { bind: { $dr2: bindChildOn("$o2", "reading", "architect") } },
    )
    .bindSeat("$arch2", { binding: "case", role: "architect", case: "$dr2" })
    .answer({ case: "$dr2", seat: "$arch2", payload: READY_SHAPE })
    .answer(
      { case: "$o2", seat: "$lead_b", payload: { _tag: "Go" } },
      { bind: { $proof2: bindChildOn("$o2", "proof") } },
    )
    .bindSeat("$ver2", { binding: "case", role: "verifier", case: "$proof2" })
    .answer({ case: "$proof2", seat: "$ver2", payload: { scenarios: [PROOF_REF] } })
    .answer(
      {
        case: "$o2",
        seat: "$builder_b",
        payload: { ...buildResult("beta-svc", "head-b1", 250), removedLines: 10 },
      },
      { bind: { $rr1: bindChildOn("$o2", "reading", "reviewer") } },
    )
    .bindSeat("$rev_b1", { binding: "case", role: "reviewer", case: "$rr1" })
    .answer({ case: "$rr1", seat: "$rev_b1", payload: REOPEN_BREAK })
    .answer({ case: "$o2", seat: "$lead_b", payload: { _tag: "Reopen", findings: [FINDING] } })
    .answer(
      {
        case: "$o2",
        seat: "$builder_b",
        payload: { ...buildResult("beta-svc", "head-b2", 260), removedLines: 25 },
      },
      { bind: { $rr2: bindChildOn("$o2", "reading", "reviewer") } },
    )
    .bindSeat("$rev_b2", { binding: "case", role: "reviewer", case: "$rr2" })
    .answer({ case: "$rr2", seat: "$rev_b2", payload: READY_BREAK })
    .answer({ case: "$o2", seat: "$lead_b", payload: { _tag: "Accept" } })
    .worldEvent({
      kind: "check",
      check: "ci.green",
      args: { repo: "beta-svc", head: "head-b2" },
      ok: true,
    })
    .answer({ case: "$o2", seat: "$lead_b", payload: { _tag: "Merge" } })
    .answer({
      case: "$o2",
      seat: "$lead_b",
      payload: { _tag: "EndAtReleased", reason: "Project not yet in production" },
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
          query: worksMeasures,
          rows: measureTable(
            VITAL_SIGNS_SPEC,
            `
            estimate-ratio   0.75  1767225610000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001     model-a  acct-a  rt-a
            estimate-ratio   2.5   1767225630000  c-000007  beta   beta-svc   builder  s-000009  case   c-000007     -        -       -
            first-pass-rate  1     1767225610000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001     model-a  acct-a  rt-a
            first-pass-rate  0     1767225630000  c-000007  beta   beta-svc   builder  s-000009  case   c-000007     -        -       -
            reopen-rate      0     1767225610000  c-000001  alpha  alpha-svc  lead     s-000001  field  scope=alpha  -        -       -
            reopen-rate      0     1767225630000  c-000007  beta   beta-svc   lead     s-000008  field  scope=beta   -        -       -
            reopen-rate      1     1767225630000  c-000007  beta   beta-svc   lead     s-000008  field  scope=beta   -        -       -
            `,
          ),
        },
        {
          query: convergesMeasures,
          rows: measureTable(
            VITAL_SIGNS_SPEC,
            `
            lines-pruned  60  1767225610000  c-000001  alpha  alpha-svc  builder  s-000002  case  c-000001  model-a  acct-a  rt-a
            lines-pruned  25  1767225630000  c-000007  beta   beta-svc   builder  s-000009  case  c-000007  -        -       -
            `,
          ),
        },
        {
          query: arrivesMeasures,
          rows: measureTable(
            VITAL_SIGNS_SPEC,
            `
            order-to-seen  10000  1767225610000  c-000001  alpha  alpha-svc  -          -         -      -            -        -       -
            seen-share     1      1767225610000  c-000001  alpha  alpha-svc  -          -         -      -            -        -       -
            time-to-ack    -      1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            time-to-read   5000   1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            user-touches   0      1767225610000  c-000001  alpha  alpha-svc  user       -         -      -            -        -       -
            user-touches   1      1767225630000  c-000007  beta   beta-svc   user       -         -      -            -        -       -
            wait-by-role   0      1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001     model-a  acct-a  rt-a
            wait-by-role   10000  1767225610000  c-000001  alpha  alpha-svc  builder    s-000002  case   c-000001     model-a  acct-a  rt-a
            wait-by-role   0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  scope=alpha  -        -       -
            wait-by-role   0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  scope=alpha  -        -       -
            wait-by-role   0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  scope=alpha  -        -       -
            wait-by-role   0      1767225610000  c-000001  alpha  alpha-svc  lead       s-000001  field  scope=alpha  -        -       -
            wait-by-role   0      1767225610000  c-000002  alpha  alpha-svc  architect  s-000003  case   c-000002     -        -       -
            wait-by-role   0      1767225610000  c-000003  alpha  alpha-svc  verifier   s-000004  case   c-000003     -        -       -
            wait-by-role   0      1767225610000  c-000004  alpha  alpha-svc  architect  s-000005  case   c-000004     -        -       -
            wait-by-role   0      1767225610000  c-000005  alpha  alpha-svc  verifier   s-000006  case   c-000005     -        -       -
            wait-by-role   0      1767225610000  c-000006  alpha  alpha-svc  reviewer   s-000007  case   c-000006     -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   builder    s-000009  case   c-000007     -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   builder    s-000009  case   c-000007     -        -       -
            wait-by-role   20000  1767225630000  c-000007  beta   beta-svc   builder    s-000009  case   c-000007     -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            wait-by-role   0      1767225630000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            wait-by-role   0      1767225630000  c-000008  beta   beta-svc   architect  s-000011  case   c-000008     -        -       -
            wait-by-role   0      1767225630000  c-000009  beta   beta-svc   verifier   s-000012  case   c-000009     -        -       -
            wait-by-role   0      1767225630000  c-000010  beta   beta-svc   reviewer   s-000013  case   c-000010     -        -       -
            wait-by-role   0      1767225630000  c-000011  beta   beta-svc   reviewer   s-000014  case   c-000011     -        -       -
            wait-by-role   5000   1767225635000  c-000007  beta   beta-svc   lead       s-000008  field  scope=beta   -        -       -
            `,
          ),
        },
        {
          query: costsMeasures,
          rows: measureTable(
            VITAL_SIGNS_SPEC,
            `
            idle-wakes          1     1767225655000  -         -      -          user     s-000010  all    -           -        -       -
            review-rounds       2     1767225610000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001    model-a  acct-a  rt-a
            review-rounds       3     1767225630000  c-000007  beta   beta-svc   builder  s-000009  case   c-000007    -        -       -
            tokens-cache-read   5000  1767225635000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001    model-a  acct-a  rt-a
            tokens-cache-write  300   1767225635000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001    model-a  acct-a  rt-a
            tokens-input        1000  1767225635000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001    model-a  acct-a  rt-a
            tokens-output       200   1767225635000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001    model-a  acct-a  rt-a
            usd                 0.25  1767225635000  -         -      -          lead     s-000008  field  scope=beta  -        -       -
            usd                 0.5   1767225635000  c-000001  alpha  alpha-svc  builder  s-000002  case   c-000001    model-a  acct-a  rt-a
            usd                 0.1   1767225655000  -         -      -          user     s-000010  all    -           -        -       -
            `,
          ),
        },
      ],
    },
    ...buildMeasuresRegressedScenarios(config),
    buildEscapedDefectsScenario(config, VITAL_SIGNS_SPEC),
  ];
}
