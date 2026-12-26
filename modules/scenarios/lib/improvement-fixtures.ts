import type { View } from "telar/spec";
import type { closedInvestigationCosts, deliveryBudget, objectives } from "../../queries/index.ts";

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

const closedCost = (run: string, role: "retro" | "gardener", mode: string, directed: 0 | 1) => ({
  run,
  project,
  role,
  mode,
  directed,
  proposalCount: 0,
  turns: 0,
  unknownTurns: 0,
  sharedTurns: 0,
  linkedUsd: null,
  wholeTurnsUsd: null,
  investigatorUsd: null,
  chiefUsd: null,
  otherUsd: null,
});
export const closedRows: readonly Row<typeof closedInvestigationCosts>[] = [
  closedCost("c-000006", "gardener", "challenge", 1),
  closedCost("c-000005", "retro", "retro", 1),
  closedCost("c-000004", "gardener", "garden", 0),
  closedCost("c-000003", "gardener", "no-prose", 0),
  closedCost("c-000002", "retro", "retro", 0),
];
