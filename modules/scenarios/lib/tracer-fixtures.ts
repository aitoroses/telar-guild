import type { TelarScenarioV1 } from "telar/scenario";
import type { JsonObject, TrailProof } from "telar/spec";
import { optionId } from "../../messages/index.ts";
import type { Partition } from "./stories.ts";

/** A scenario telar test runs: proved by its trail proofs, or a mutant that must fail with `failsWith`. */
export type NamedScenarioFile = {
  readonly fileName: string;
  readonly partition?: Partition;
  readonly scenario: TelarScenarioV1;
} & (
  | {
      readonly queryProofs?: readonly [TrailProof, ...TrailProof[]];
      readonly failsWith?: undefined;
    }
  | { readonly failsWith: string; readonly queryProofs?: undefined }
);

export const TRACER_VALID_BRIEF: JsonObject = Object.freeze<JsonObject>({
  headline: "Drop legacy v1 endpoint before launch",
  context: "Two integration suites still target v1 while v2 is green across all repos.",
  ask: "Approve dropping v1 now or keep a 30-day shim?",
  options: [
    {
      id: optionId("drop-v1"),
      label: "Drop v1 now",
      consequence: "Removes shim maintenance immediately.",
    },
    {
      id: optionId("keep-shim"),
      label: "Keep 30-day shim",
      consequence: "Delays cleanup by one cycle.",
    },
  ],
  recommendation: {
    optionId: optionId("drop-v1"),
    reason: "Zero live traffic on v1 for 14 days.",
  },
  evidence: [{ kind: "pr", id: "42", title: "Migrate integration tests to v2" }],
  urgency: "normal",
});

export const TRACER_VALID_BRIEF_MARKDOWN: string =
  "# Drop legacy v1 endpoint before launch\n\n" +
  "Two integration suites still target v1 while v2 is green across all repos.\n\n" +
  "## Ask\nApprove dropping v1 now or keep a 30-day shim?\n\n" +
  "## Options\n1. **Drop v1 now** - Removes shim maintenance immediately.\n" +
  "2. **Keep 30-day shim** - Delays cleanup by one cycle.\n\n" +
  "## Recommendation\n**Drop v1 now** - Zero live traffic on v1 for 14 days.\n\n" +
  "## Evidence\n- [Migrate integration tests to v2](telar:pr/42)\n\n" +
  "Urgency: normal";

export const TRACER_SPEND_BRIEF: JsonObject = Object.freeze<JsonObject>({
  headline: "Approve Q4 infrastructure spend",
  context: "Staging cluster hits memory ceiling under load tests.",
  ask: "Authorize $500 monthly increase?",
  options: [
    {
      id: optionId("approve"),
      label: "Approve increase",
      consequence: "Adds $500/mo to infra budget.",
    },
  ],
  recommendation: { optionId: optionId("approve"), reason: "Unblocks release verification." },
  evidence: [],
  urgency: "blocking",
});

export const CLARITY_CLEAR_ANSWER: Readonly<{
  readonly option: "yes";
  readonly probability: number;
  readonly cost: number;
  readonly rationale: string;
}> = Object.freeze({
  option: "yes",
  probability: 0.95,
  cost: 0.001,
  rationale: "Brief is clear and ready",
});

export const TRACER_SPEND_BRIEF_MARKDOWN: string =
  "# Approve Q4 infrastructure spend\n\n" +
  "Staging cluster hits memory ceiling under load tests.\n\n" +
  "## Ask\nAuthorize $500 monthly increase?\n\n" +
  "## Options\n1. **Approve increase** - Adds $500/mo to infra budget.\n\n" +
  "## Recommendation\n**Approve increase** - Unblocks release verification.\n\n" +
  "Urgency: blocking";
