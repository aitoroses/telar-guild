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
export const counted = (
  observationCount: number,
): { observationCount: number; riskAndObservations: string } => ({
  observationCount: observationCount,
  riskAndObservations: `${finding.risk} · observations ${observationCount}`,
});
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
