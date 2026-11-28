import type { StdBrief } from "../../messages/index.ts";
import type { ScenarioQueryProof } from "./trail-runner.ts";
import type { ScenarioV1 } from "./types.ts";

export interface NamedScenarioFile {
  readonly fileName: string;
  readonly scenario: ScenarioV1;
  readonly queryProofs?: readonly [ScenarioQueryProof, ...ScenarioQueryProof[]];
}

export const TRACER_VALID_BRIEF: StdBrief = Object.freeze<StdBrief>({
  headline: "Drop legacy v1 endpoint before launch",
  context: "Two integration suites still target v1 while v2 is green across all repos.",
  ask: "Approve dropping v1 now or keep a 30-day shim?",
  options: [
    { id: "drop-v1", label: "Drop v1 now", consequence: "Removes shim maintenance immediately." },
    { id: "keep-shim", label: "Keep 30-day shim", consequence: "Delays cleanup by one cycle." },
  ],
  recommendation: { optionId: "drop-v1", reason: "Zero live traffic on v1 for 14 days." },
  evidence: [{ kind: "pr", id: "42", title: "Migrate integration tests to v2" }],
  urgency: "normal",
});

export const TRACER_SPEND_BRIEF: StdBrief = Object.freeze<StdBrief>({
  headline: "Approve Q4 infrastructure spend",
  context: "Staging cluster hits memory ceiling under load tests.",
  ask: "Authorize $500 monthly increase?",
  options: [
    { id: "approve", label: "Approve increase", consequence: "Adds $500/mo to infra budget." },
  ],
  recommendation: { optionId: "approve", reason: "Unblocks release verification." },
  evidence: [],
  urgency: "blocking",
});
