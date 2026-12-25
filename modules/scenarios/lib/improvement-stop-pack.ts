import type { View } from "telar/spec";
import { improvementHistory } from "../../queries/index.ts";
import { project } from "./improvement-fixtures.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

type Rows = NonNullable<NamedScenarioFile["queryProofs"]>;
type HistoryRow = typeof improvementHistory extends View<infer T, infer _Args> ? T : never;

export const stopReasonProofs = (retroRow: Partial<HistoryRow>): Rows => [
  {
    view: improvementHistory,
    args: { project },
    rows: [
      {
        ...retroRow,
        case: "c-000004",
        improvement: "c-000004",
        outcome: "c-000005",
        outcomeState: "escalation-closed",
        outcomeClosedSeq: null,
        decision: "f-000041",
        proposal: "f-000026",
        reason: "Use the existing check. Stop if it requires a new tool.",
        disposition: "accepted",
        state: "undelivered",
        stopReason: "Check 39 to 42 s",
      },
      {
        ...retroRow,
        case: "c-000002",
        key: "review",
        title: "Add a second review",
        improvement: null,
        outcome: null,
        outcomeState: null,
        outcomeClosedSeq: null,
        decision: "f-000050",
        proposal: "f-000016",
        reason: "The compiler catches these",
        disposition: "declined",
      },
    ],
  },
];
