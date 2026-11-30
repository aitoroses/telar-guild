import type { AdmittedGuildConfig } from "../../config/index.ts";
import { vitalSigns } from "../../queries/index.ts";
import {
  FINDING,
  PROOF_REF,
  READY_BREAK,
  READY_SHAPE,
  REOPEN_BREAK,
  SMALL_DESIGN,
  bindChildOn,
  buildResult,
  driveOutcome,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { TRACER_VALID_BRIEF, type NamedScenarioFile } from "./tracer-fixtures.ts";

const COLS = [
  "measure",
  "value",
  "at",
  "case",
  "project",
  "repo",
  "role",
  "seat",
  "model",
  "account",
  "runtime",
] as const;

type VitalCell = string | number | null;

const vitalRows = (cells: readonly (readonly VitalCell[])[]) =>
  cells.map((row) => Object.fromEntries(COLS.map((key, i) => [key, row[i] ?? null])));

const WORK_MEASURES = `'usd', 'tokens-input', 'tokens-output', 'tokens-cache-read', 'tokens-cache-write', 'idle-wakes'`;

const WORK_COLS = [
  "measure",
  "value",
  "at",
  "case",
  "project",
  "role",
  "seat",
  "keyKind",
  "key",
  "model",
  "account",
] as const;

const workRows = (cells: readonly (readonly VitalCell[])[]) =>
  cells.map((row) => Object.fromEntries(WORK_COLS.map((key, i) => [key, row[i] ?? null])));

const VITAL_SIGNS_PROOF_SQL = `SELECT measure, value, at, "case", project, repo, role, seat, model, account, runtime FROM (${vitalSigns.sql}) WHERE measure != 'wait-by-role' AND measure NOT IN (${WORK_MEASURES}) ORDER BY measure, at, "case", role, seat, value`;

const WORK_PROOF_SQL = `SELECT measure, value, at, "case", project, role, seat, keyKind, "key", model, account FROM (${vitalSigns.sql}) WHERE measure IN (${WORK_MEASURES}) ORDER BY measure, seat`;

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

const WAIT_SUMMARY_SQL = `SELECT measure, role, COUNT(*) AS answers, SUM(value) AS total_ms FROM (${vitalSigns.sql}) WHERE measure = 'wait-by-role' GROUP BY measure, role ORDER BY role`;

const REGRESSED_SQL = `SELECT measure, value, "case", project, repo FROM (${vitalSigns.sql}) WHERE measure = 'measures-regressed'`;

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

const regressedRow = (value: number, caseId: string) => ({
  measure: "measures-regressed",
  value,
  case: caseId,
  project: "alpha",
  repo: "alpha-svc",
});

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
      queryProofs: [
        {
          name: "measures-regressed-midway",
          sql: REGRESSED_SQL,
          rows: [regressedRow(1, "c-000007"), regressedRow(1, "c-000013")],
        },
      ],
    },
    {
      fileName: "77-w54-measures-regressed.scenario.json",
      scenario: shipped.build(),
      queryProofs: [
        {
          name: "measures-regressed",
          sql: REGRESSED_SQL,
          rows: [regressedRow(1, "c-000007"), regressedRow(1, "c-000013")],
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

  const t0 = 1767225600000;
  const t1 = t0 + 10_000;
  const t2 = t1 + 20_000;
  const expectedRows = vitalRows([
    [
      "estimate-ratio",
      180 / SMALL_DESIGN.estimatedLines,
      t1,
      "c-000001",
      "alpha",
      "alpha-svc",
      "builder",
      "s-000002",
      "model-a",
      "acct-a",
      "rt-a",
    ],
    [
      "estimate-ratio",
      2.5,
      t2,
      "c-000007",
      "beta",
      "beta-svc",
      "builder",
      "s-000009",
      null,
      null,
      null,
    ],
    [
      "first-pass-rate",
      1,
      t1,
      "c-000001",
      "alpha",
      "alpha-svc",
      "builder",
      "s-000002",
      "model-a",
      "acct-a",
      "rt-a",
    ],
    [
      "first-pass-rate",
      0,
      t2,
      "c-000007",
      "beta",
      "beta-svc",
      "builder",
      "s-000009",
      null,
      null,
      null,
    ],
    [
      "lines-pruned",
      60,
      t1,
      "c-000001",
      "alpha",
      "alpha-svc",
      "builder",
      "s-000002",
      "model-a",
      "acct-a",
      "rt-a",
    ],
    [
      "lines-pruned",
      25,
      t2,
      "c-000007",
      "beta",
      "beta-svc",
      "builder",
      "s-000009",
      null,
      null,
      null,
    ],
    ["order-to-seen", 10_000, t1, "c-000001", "alpha", "alpha-svc", null, null, null, null, null],
    ["reopen-rate", 0, t1, "c-000001", "alpha", "alpha-svc", "lead", "s-000001", null, null, null],
    ["reopen-rate", 0, t2, "c-000007", "beta", "beta-svc", "lead", "s-000008", null, null, null],
    ["reopen-rate", 1, t2, "c-000007", "beta", "beta-svc", "lead", "s-000008", null, null, null],
    [
      "review-rounds",
      2,
      t1,
      "c-000001",
      "alpha",
      "alpha-svc",
      "builder",
      "s-000002",
      "model-a",
      "acct-a",
      "rt-a",
    ],
    [
      "review-rounds",
      3,
      t2,
      "c-000007",
      "beta",
      "beta-svc",
      "builder",
      "s-000009",
      null,
      null,
      null,
    ],
    ["seen-share", 1, t1, "c-000001", "alpha", "alpha-svc", null, null, null, null, null],
    ["time-to-ack", null, t2, "c-000007", "beta", "beta-svc", "lead", "s-000008", null, null, null],
    [
      "time-to-read",
      5_000,
      t2,
      "c-000007",
      "beta",
      "beta-svc",
      "lead",
      "s-000008",
      null,
      null,
      null,
    ],
    ["user-touches", 0, t1, "c-000001", "alpha", "alpha-svc", "user", null, null, null, null],
    ["user-touches", 1, t2, "c-000007", "beta", "beta-svc", "user", null, null, null, null],
  ]);

  const expectedWaits = [
    { measure: "wait-by-role", role: "architect", answers: 3, total_ms: 0 },
    { measure: "wait-by-role", role: "builder", answers: 5, total_ms: 30_000 },
    { measure: "wait-by-role", role: "lead", answers: 10, total_ms: 5_000 },
    { measure: "wait-by-role", role: "reviewer", answers: 3, total_ms: 0 },
    { measure: "wait-by-role", role: "verifier", answers: 3, total_ms: 0 },
  ];

  const t3 = t2 + 5_000;
  const t4 = t3 + 20_000;
  const caseA = [
    "c-000001",
    "alpha",
    "builder",
    "s-000002",
    "case",
    "c-000001",
    "model-a",
    "acct-a",
  ];
  const leadB = [null, null, "lead", "s-000008", "field", "scope=beta", null, null];
  const user = [null, null, "user", "s-000010", "all", null, null, null];
  const expectedWork = workRows([
    ["idle-wakes", 1, t4, ...user],
    ["tokens-cache-read", 5000, t3, ...caseA],
    ["tokens-cache-write", 300, t3, ...caseA],
    ["tokens-input", 1000, t3, ...caseA],
    ["tokens-output", 200, t3, ...caseA],
    ["usd", 0.5, t3, ...caseA],
    ["usd", 0.25, t3, ...leadB],
    ["usd", 0.1, t4, ...user],
  ]);

  return [
    {
      fileName: "57-story-55-vital-signs.scenario.json",
      scenario: builtScenario,
      queryProofs: [
        { name: "vital-signs", sql: VITAL_SIGNS_PROOF_SQL, rows: expectedRows },
        { name: "vital-signs-wait", sql: WAIT_SUMMARY_SQL, rows: expectedWaits },
        { name: "vital-signs-work", sql: WORK_PROOF_SQL, rows: expectedWork },
      ],
    },
    ...buildMeasuresRegressedScenarios(config),
  ];
}
