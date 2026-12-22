import type { TrailProof } from "telar/spec";
import { deliveryBudget, investigationCost, type objectives } from "../../queries/index.ts";
import { finding } from "./improvement-fixtures.ts";

const project = "demo-app";

const budgetRow = {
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
const objectiveRow = (next: string) => ({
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
  unknownTurns: 0,
});
export const withdrawalProofs = (
  guildObjectives: ReturnType<typeof objectives>,
  next: string,
): readonly [TrailProof, TrailProof, TrailProof] =>
  [
    { view: deliveryBudget, args: { case: "all" }, rows: [budgetRow] },
    {
      view: investigationCost,
      args: { case: "c-000002" },
      rows: [
        {
          run: "c-000002",
          turns: 0,
          unknownTurns: 0,
          sharedTurns: 0,
          linkedUsd: null,
          wholeTurnsUsd: null,
        },
      ],
    },
    { view: guildObjectives, args: {}, rows: [objectiveRow(next)] },
  ] as const;
