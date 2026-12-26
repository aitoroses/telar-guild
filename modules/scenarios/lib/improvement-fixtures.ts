import type { View } from "telar/spec";
import type { deliveryBudget, improvementHistory, objectives } from "../../queries/index.ts";

type Row<V> = V extends View<infer T, infer _Args> ? T : never;

export const finding = {
  _tag: "Propose",
  key: "duplicate-import",
  title: "Reject duplicate imports",
  target: "api-service",
  change: "Run the existing duplicate check in the standard verification command",
  doneWhen:
    "A new contributor can find the command in AGENTS.md and catch both past failures before review",
  subtraction: "Remove the manual review reminder and the separate command",
  risk: "hygiene",
  evidence: [{ kind: "pr", id: "42", title: "Second duplicate" }],
  baseline: "Two reviews reopened for duplicate imports in ten changes",
  signal: "Reviews reopened for duplicate imports",
  criterion: "No duplicate import reopens in the next ten comparable changes",
} as const;
export const approved = {
  _tag: "Accept",
  reason: "Use the existing check. Stop if it requires a new tool.",
  decisions: [
    {
      decision: "Enable the check",
      why: "A repeated failure justifies a small guard",
      evidence: [{ kind: "user-message", id: "msg-9", title: "User requested the check" }],
    },
  ],
} as const;

export const builderTurn = {
  seat: "$builder",
  report: {
    ref: "run",
    state: "idle",
    work: [
      {
        id: "w1",
        startedAt: "2026-01-01T00:00:00Z",
        endedAt: "2026-01-01T00:00:01Z",
        evidence: { readingsScope: "turn", readings: { usd: 1 } },
      },
    ],
  },
} as const;

export const interviewTurn = {
  seat: "$retro",
  report: {
    ref: "analysis",
    state: "idle",
    work: [
      {
        id: "interview",
        startedAt: "2026-01-01T00:00:02Z",
        endedAt: "2026-01-01T00:00:03Z",
        evidence: { readingsScope: "turn", readings: { "analyst.usd": 0.25 } },
      },
    ],
  },
} as const;

export const project = "demo-app";
export const budgetRow: Row<typeof deliveryBudget> = {
  elapsedMs: 120_000,
  knownUsd: null,
  limitReason: "",
  maxCostUsd: null,
  maxElapsedMinutes: null,
  maxReopenRounds: null,
  mode: "unconfigured",
  project,
  reopens: 0,
  root: "c-000005",
  state: "designing",
  turns: 0,
  unknownTurns: 0,
};
export const objectiveRow = (
  next: string,
  stopCase: string | null = null,
): Row<ReturnType<typeof objectives>> => ({
  acceptance: finding.doneWhen,
  at: 1_767_225_720_000,
  attempts: 2,
  elapsedMs: 120_000,
  evidence: "f-000072",
  interrupted: 0,
  knownUsd: null,
  maxCostUsd: null,
  maxElapsedMinutes: null,
  maxReopenRounds: null,
  next,
  objective: finding.title,
  project,
  reopens: 0,
  risk: "stopped attempt",
  root: "c-000005",
  spec: null,
  state: "designing",
  stopCase,
  unknownTurns: 0,
});

export const comparison = {
  revision: "abc1234",
  task: "Review a duplicate import",
  change: "Point to the duplicate check",
  expected: "Reject and cite the offending import",
  baseline: { grade: "miss", reason: "Accepted without checking", elapsedMs: 200 },
  candidate: { grade: "match", reason: "Cited both lines and rejected", usd: 0.01 },
} as const;

const { _tag, ...details } = finding;
const expected = {
  ...details,
  after: [],
  cancelledOutcomes: [],
  assessments: [],
  observations: [],
  observationReason: null,
  at: 1767225600000,
  category: null,
  project,
  result: null,
  ritual: "c-000003",
  run: "c-000002",
};
const retroRow = {
  ...expected,
  action: null,
  state: "closed",
  outcome: null,
  outcomeState: null,
  outcomeClosedSeq: null,
  category: "process",
  empiricalEvidence: null,
  layerShift: null,
  mode: "retro",
  repo: null,
};
export const acceptedRow: Row<typeof improvementHistory> = {
  ...retroRow,
  case: "c-000004",
  improvement: "c-000004",
  decision: "f-000041",
  proposal: "f-000026",
  reason: approved.reason,
  disposition: "accepted",
};
export const declinedRow: Row<typeof improvementHistory> = {
  ...retroRow,
  case: "c-000002",
  key: "review",
  title: "Add a second review",
  improvement: null,
  decision: "f-000050",
  proposal: "f-000016",
  reason: "The compiler catches these",
  disposition: "declined",
};
export const gardenRow: Row<typeof improvementHistory> = {
  ...expected,
  action: "deliver",
  case: "c-000005",
  decision: "f-000035",
  disposition: "accepted",
  empiricalEvidence: "Two past duplicates rejected and the clean sample passed",
  improvement: "c-000004",
  layerShift: "Review to type check",
  mode: "weeds",
  outcome: "c-000005",
  outcomeState: "designing",
  outcomeClosedSeq: null,
  proposal: "f-000018",
  reason: approved.decisions[0].why,
  repo: finding.target,
  state: "delivering",
};
