import * as Schema from "effect/Schema";
import { ENGINEERING_TEXT_MAX, type StdTypedRef } from "telar/std";
import { engineeringText } from "./brief-legacy.ts";
import { LeadEscalationSchema, type LeadEscalation } from "./kinds.ts";
import { StdTypedRefSchema } from "./refs.ts";

const NE = Schema.NonEmptyString;
const tag = Schema.TaggedStruct;
const ann =
  (description: string, telarAudience: "person" | "agent") =>
  <S extends Schema.Top>(schema: S): S["Rebuild"] =>
    schema.annotate({ description, telarAudience });
const agentText = (description: string) => NE.pipe(ann(description, "agent"));

export const Head: Schema.brand<typeof Schema.NonEmptyString, "Head"> = Schema.NonEmptyString.pipe(
  Schema.brand("Head"),
  ann("Commit id of the outcome result", "agent"),
);
export type Head = typeof Head.Type;
export const head: (value: string) => Head = Schema.decodeUnknownSync(Head);

export const ChangedLines: typeof Schema.Int = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  ann("Non-negative count of changed lines", "agent"),
);
export type ChangedLines = typeof ChangedLines.Type;

export interface Finding {
  readonly title: string;
  readonly detail: string;
  readonly evidence: readonly StdTypedRef[];
}

export const FindingSchema: Schema.Decoder<Finding> = Schema.Struct({
  title: engineeringText(200, "Short title summarizing the finding"),
  detail: engineeringText(4000, "What the finding observed and why it matters"),
  evidence: Schema.Array(StdTypedRefSchema).pipe(
    ann("Typed references supporting the finding", "person"),
  ),
}).pipe(Schema.annotate({ description: "One concrete finding from a reading" }));

export type TestFindingKind = "duplicate" | "forbidden-state";

export interface TestFinding {
  readonly test: StdTypedRef;
  readonly kind: TestFindingKind;
  readonly reason: string;
}

export const TestFindingSchema: Schema.Decoder<TestFinding> = Schema.Struct({
  test: StdTypedRefSchema,
  kind: Schema.Literals(["duplicate", "forbidden-state"]).pipe(
    ann("Why the test is flagged as unjustified", "agent"),
  ),
  reason: engineeringText(
    ENGINEERING_TEXT_MAX,
    "Why the test duplicates another or tests an impossible state",
  ),
}).pipe(Schema.annotate({ description: "One unjustified test flagged by the reviewer" }));

export interface ProofWritten {
  readonly scenarios: readonly [StdTypedRef, ...StdTypedRef[]];
}

export const ProofWrittenSchema: Schema.Decoder<ProofWritten> = Schema.Struct({
  scenarios: Schema.NonEmptyArray(StdTypedRefSchema).pipe(
    ann("Typed references to proof scenarios written from the order", "person"),
  ),
}).pipe(Schema.annotate({ description: "Proof scenarios authored from the order" }));

const readyFindings = Schema.Array(FindingSchema).pipe(
  ann("Non-blocking findings noted during the reading", "person"),
);
const reopenFindings = Schema.NonEmptyArray(FindingSchema).pipe(
  ann("Blocking findings explaining why the outcome must reopen", "person"),
);
const ranProofs = Schema.NonEmptyArray(StdTypedRefSchema).pipe(
  ann("Typed references to proof scenarios run during verification", "person"),
);
const reviewerTests = Schema.Array(TestFindingSchema).pipe(
  ann("Tests flagged as duplicate or impossible-state; empty when all are justified", "person"),
);

export type ShapeReading =
  | { readonly _tag: "Ready"; readonly findings: readonly Finding[] }
  | { readonly _tag: "Reopen"; readonly findings: readonly [Finding, ...Finding[]] };

export const ShapeReadingSchema: Schema.Decoder<ShapeReading> = Schema.Union([
  tag("Ready", { findings: readyFindings }),
  tag("Reopen", { findings: reopenFindings }),
]).pipe(Schema.annotate({ description: "Architect shape reading verdict" }));

export type ProofReading =
  | {
      readonly _tag: "Ready";
      readonly findings: readonly Finding[];
      readonly ran: readonly [StdTypedRef, ...StdTypedRef[]];
    }
  | {
      readonly _tag: "Reopen";
      readonly findings: readonly [Finding, ...Finding[]];
      readonly ran: readonly [StdTypedRef, ...StdTypedRef[]];
    };

export const ProofReadingSchema: Schema.Decoder<ProofReading> = Schema.Union([
  tag("Ready", { findings: readyFindings, ran: ranProofs }),
  tag("Reopen", { findings: reopenFindings, ran: ranProofs }),
]).pipe(Schema.annotate({ description: "Verifier proof reading verdict" }));

export type BreakReading =
  | {
      readonly _tag: "Ready";
      readonly findings: readonly Finding[];
      readonly testFindings: readonly TestFinding[];
    }
  | {
      readonly _tag: "Reopen";
      readonly findings: readonly [Finding, ...Finding[]];
      readonly testFindings: readonly TestFinding[];
    };

export const BreakReadingSchema: Schema.Decoder<BreakReading> = Schema.Union([
  tag("Ready", { findings: readyFindings, testFindings: reviewerTests }),
  tag("Reopen", { findings: reopenFindings, testFindings: reviewerTests }),
]).pipe(Schema.annotate({ description: "Reviewer break reading verdict" }));

export interface DesignPlanItem {
  readonly title: string;
  readonly estLines: ChangedLines;
}

export const DesignPlanItemSchema: Schema.Decoder<DesignPlanItem> = Schema.Struct({
  title: engineeringText(200, "Short title for one planned PR or slice"),
  estLines: ChangedLines,
}).pipe(Schema.annotate({ description: "One planned slice in an outcome design" }));

export const DesignPlanSchema: Schema.Decoder<readonly [DesignPlanItem, ...DesignPlanItem[]]> =
  Schema.NonEmptyArray(DesignPlanItemSchema).pipe(
    ann("Ordered plan of slices and line estimates for this design", "person"),
  );

export const OutcomeDesignSchema: Schema.Struct<{
  readonly summary: Schema.Codec<string>;
  readonly removes: Schema.Codec<string>;
  readonly plan: typeof DesignPlanSchema;
  readonly estimatedLines: typeof ChangedLines;
  readonly changesShape: typeof Schema.Boolean;
}> = Schema.Struct({
  summary: engineeringText(4000, "What the change builds and how it fits the codebase"),
  removes: engineeringText(ENGINEERING_TEXT_MAX, "What this design removes or simplifies"),
  plan: DesignPlanSchema,
  estimatedLines: ChangedLines,
  changesShape: Schema.Boolean.pipe(
    ann("Whether the design adds or changes a boundary, state or contract", "person"),
  ),
}).pipe(Schema.annotate({ description: "Builder design for an outcome" }));

export type OutcomeDesign = typeof OutcomeDesignSchema.Type;

export interface OutcomeBuildResult {
  readonly repo: string;
  readonly head: Head;
  readonly changedLines: ChangedLines;
  readonly removedLines: ChangedLines;
}

export const OutcomeBuildResultSchema: Schema.Decoder<OutcomeBuildResult> = Schema.Struct({
  repo: agentText("Repository id where the change was built"),
  head: Head,
  changedLines: ChangedLines,
  removedLines: ChangedLines,
}).pipe(Schema.annotate({ description: "Builder result pointing to one commit head" }));

export type LeadAnswer =
  | { readonly _tag: "Accept" }
  | { readonly _tag: "Reopen"; readonly findings: readonly [Finding, ...Finding[]] }
  | { readonly _tag: "LoopEscalation"; readonly question: string }
  | { readonly _tag: "Go" }
  | { readonly _tag: "Merge" }
  | { readonly _tag: "EndAtReleased"; readonly reason: string }
  | { readonly _tag: "Close"; readonly prune: string }
  | {
      readonly _tag: "CloseDespiteRegression";
      readonly measure: string;
      readonly reason: string;
    }
  | { readonly _tag: "RetrySeen" }
  | { readonly _tag: "SplitPart"; readonly title: string; readonly doneWhen: string }
  | { readonly _tag: "SplitDone" }
  | { readonly _tag: "AbandonParts"; readonly reason: string }
  | LeadEscalation;

export const LeadAnswerSchema: Schema.Decoder<LeadAnswer> = Schema.Union([
  tag("Accept", {}),
  tag("Reopen", { findings: reopenFindings }),
  tag("LoopEscalation", {
    question: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Question for the conversation after hitting the reopen limit",
    ),
  }),
  tag("Go", {}),
  tag("Merge", {}),
  tag("EndAtReleased", {
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why this outcome ends at released without a seen proof",
    ),
  }),
  tag("Close", {
    prune: engineeringText(
      ENGINEERING_TEXT_MAX,
      "What was pruned or simplified while closing this outcome",
    ),
  }),
  tag("CloseDespiteRegression", {
    measure: agentText("Name of the regressed measure"),
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why closing despite this regression is accepted",
    ),
  }),
  tag("RetrySeen", {}),
  tag("SplitPart", {
    title: engineeringText(200, "Short title for one split child outcome"),
    doneWhen: engineeringText(ENGINEERING_TEXT_MAX, "Done criteria for this split child outcome"),
  }),
  tag("SplitDone", {}),
  tag("AbandonParts", {
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why the split parent is abandoned after parts ended without closing",
    ),
  }),
  LeadEscalationSchema,
]).pipe(Schema.annotate({ description: "Lead decision on an outcome" }));
