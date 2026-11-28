import * as Schema from "effect/Schema";
import {
  ChangedLines,
  DesignPlanSchema,
  Head,
  LeadAnswerSchema,
  OutcomeBuildResultSchema,
  OutcomeDesignSchema,
  PersonText,
  RecordedDecisionSchema,
} from "../../messages/index.ts";
import * as B from "./builder.ts";
import { guildClassName } from "./classes.ts";
import { compareBoolNeed } from "./compare.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { OutcomeConfigProjection } from "./guild.ts";
import { lowerEffectSchema, type LowerSchemaOptions } from "./lower-schema.ts";
import { guildRoleName } from "./roles.ts";
import { DESIGN_SIZE_QUESTION, RESULT_SIZE_QUESTION, sizingStates } from "./sizing.ts";
import type {
  ArgValue,
  EffectDecl,
  NeedDecl,
  PositiveInt,
  ProtocolDecl,
  StepBoundDecl,
  StepDecl,
  TypeSchema,
} from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

const optEngine = (schema: Schema.Top) => ({
  owner: "engine" as const,
  schema,
  optional: true as const,
  allowFromParentEffect: false as const,
});
const setAns = (field: string): EffectDecl => ({
  kind: "record-data",
  mode: "set",
  targetField: field,
  fromAnswerField: field,
});
const setVal = (targetField: string, value: ArgValue): EffectDecl => ({
  kind: "record-data",
  mode: "set",
  targetField,
  value,
});
const openChild = (
  protocol: string,
  forRole: "chief-of-staff" | "lead" | "verifier" | "architect" | "reviewer",
  dataMap: Readonly<Record<string, ArgValue>>,
): EffectDecl => ({
  kind: "open-child",
  protocol: B.protocolName(protocol),
  forRole: guildRoleName(forRole),
  dataMap,
});
const stp = (
  name: string,
  from: string,
  to: string,
  needs: readonly NeedDecl[] = [],
  then: readonly EffectDecl[] = [],
  bound?: StepBoundDecl,
): StepDecl =>
  B.stepDecl({
    name: B.stepName(name),
    from: B.stateName(from),
    to: B.stateName(to),
    needs,
    [THEN]: then,
    ...(bound !== undefined ? { bound } : {}),
  });

function buildFullOutcomeFieldTable(proj: OutcomeConfigProjection): ProtocolFieldTable {
  return Object.freeze({
    project: { owner: "caller", schema: NE },
    title: { owner: "caller", schema: NE },
    doneWhen: { owner: "caller", schema: NE },
    subtraction: { owner: "caller", schema: PersonText },
    governingDecisions: {
      owner: "engine",
      schema: Schema.Array(RecordedDecisionSchema),
      default: [],
      allowFromParentEffect: true,
    },
    requireDesignReview: {
      owner: "engine",
      schema: Schema.Boolean,
      byField: { field: "project", values: proj.requireDesignReview },
      default: proj.defaultRequireDesignReview,
      allowFromParentEffect: false,
    },
    seenBy: {
      owner: "engine",
      schema: Schema.Literals(["check", "judgment", "none"]),
      byField: { field: "project", values: proj.seenBy },
      default: "none",
      allowFromParentEffect: false,
    },
    sizeLimit: {
      owner: "engine",
      schema: ChangedLines,
      default: 1000,
      allowFromParentEffect: false,
    },
    plan: optEngine(DesignPlanSchema),
    estimatedLines: optEngine(ChangedLines),
    repo: optEngine(NE),
    head: optEngine(Head),
    changedLines: optEngine(ChangedLines),
    round: optEngine(NE),
  });
}

export interface CompiledFullOutcomeSchemas {
  readonly fields: CompiledProtocolFields;
  readonly schemas: Readonly<Record<string, TypeSchema>>;
}

export function compileFullOutcomeSchemas(
  prefix: string,
  proj: OutcomeConfigProjection,
  options?: LowerSchemaOptions,
): CompiledFullOutcomeSchemas {
  const fields = compileProtocolFieldTable(buildFullOutcomeFieldTable(proj), options);
  return {
    fields,
    schemas: {
      [`${prefix}-open-data`]: fields.openData,
      [`${prefix}-data`]: fields.data,
      "outcome-design": lowerEffectSchema(OutcomeDesignSchema, options),
      "outcome-build-result": lowerEffectSchema(OutcomeBuildResultSchema, options),
      "outcome-lead-answer": lowerEffectSchema(LeadAnswerSchema, options),
    },
  };
}

const openReading = (
  reader: "architect" | "verifier" | "reviewer",
  includeHead: boolean,
): EffectDecl =>
  openChild("reading", reader, {
    reader: B.literalArg(reader),
    round: B.fieldArg("round"),
    ...(includeHead ? { head: B.fieldArg("head") } : {}),
  });

export interface FullOutcomeProtocolOptions {
  readonly name: string;
  readonly design: boolean;
  readonly defaultMaxExchanges: PositiveInt;
  readonly projectMaxExchanges: Readonly<Record<string, PositiveInt>>;
  readonly projection: OutcomeConfigProjection;
  readonly compiledFields: CompiledProtocolFields;
}

export function fullOutcomeProtocol(options: FullOutcomeProtocolOptions): ProtocolDecl {
  const [lead, builder] = [guildRoleName("lead"), guildRoleName("builder")];
  const s = B.stateName;
  const leadShape = B.schemaName("outcome-lead-answer");
  const [readingProto, proofProto] = [B.protocolName("reading"), B.protocolName("proof")];
  const roundWhere = { childField: "round", parentField: "round" } as const;
  const leadNeed = (v: string) => B.answerNeed([lead], leadShape, [v]);
  const readingReady = B.childrenEndedInNeed({
    protocol: readingProto,
    state: s("ready"),
    where: roundWhere,
    allowEmpty: false,
  });
  const openProof = openChild("proof", "verifier", {
    project: B.fieldArg("project"),
    title: B.fieldArg("title"),
    doneWhen: B.fieldArg("doneWhen"),
    subtraction: B.fieldArg("subtraction"),
  });
  const escRef = B.boundRef(B.boundName("escalations"));
  const goFrom = options.design ? "shaped" : "ordered";
  const escalateFrom = (from: string): StepDecl =>
    stp(
      `escalate-${from}`,
      from,
      from,
      [leadNeed("LeadEscalation")],
      [
        openChild("conversation", "chief-of-staff", {
          kind: B.literalArg("subject"),
          title: B.answerArg("title"),
          doneWhen: B.answerArg("doneWhen"),
          area: B.answerArg("area"),
          escalationQuestion: B.answerArg("question"),
          notes: B.literalArg([]),
        }),
      ],
      escRef,
    );
  const designSteps: readonly StepDecl[] = options.design
    ? [
        stp("start", "ordered", "designing"),
        stp(
          "design",
          "designing",
          "design-sizing",
          [B.answerNeed([builder], B.schemaName("outcome-design"))],
          [setAns("plan"), setAns("estimatedLines"), setVal("round", B.causeArg("fact"))],
        ),
        ...sizingStates({
          sizingState: s("design-sizing"),
          judgingState: s("design-size-judging"),
          fitsStep: "design-fits",
          tooBigStep: "design-too-big",
          oneStep: "design-one",
          splitStep: "design-split",
          linesField: "estimatedLines",
          inputField: "plan",
          question: DESIGN_SIZE_QUESTION,
          onProceedState: s("design-gate"),
          onSplitState: s("splitting"),
        }),
        stp(
          "review-design",
          "design-gate",
          "design-review",
          [compareBoolNeed(B.fieldArg("requireDesignReview"), "eq", B.literalArg(true))],
          [openReading("architect", false)],
        ),
        stp("skip-design-review", "design-gate", "shaped", [
          compareBoolNeed(B.fieldArg("requireDesignReview"), "eq", B.literalArg(false)),
        ]),
        stp("design-reviewed", "design-review", "shaped", [readingReady]),
      ]
    : [];
  const steps: readonly StepDecl[] = [
    ...designSteps,
    stp("go", goFrom, "building", [leadNeed("Go"), B.authNeed(guildClassName("go"))], [openProof]),
    escalateFrom(goFrom),
    stp(
      "result",
      "building",
      "result-sizing",
      [
        B.answerNeed([builder], B.schemaName("outcome-build-result")),
        B.childrenEndedInNeed({ protocol: proofProto, state: s("written"), allowEmpty: false }),
      ],
      [setAns("repo"), setAns("head"), setAns("changedLines"), setVal("round", B.causeArg("fact"))],
    ),
    ...sizingStates({
      sizingState: s("result-sizing"),
      judgingState: s("size-judging"),
      fitsStep: "fits",
      tooBigStep: "too-big",
      oneStep: "review-as-one",
      splitStep: "split",
      linesField: "changedLines",
      inputField: "head",
      question: RESULT_SIZE_QUESTION,
      onProceedState: s("reading"),
      onProceedEffects: [
        openReading("architect", true),
        openReading("verifier", true),
        openReading("reviewer", true),
      ],
      onSplitState: s("splitting"),
    }),
    stp("accept", "reading", "closed", [leadNeed("Accept"), readingReady]),
    stp("split-done", "splitting", "closed", [leadNeed("SplitDone")]),
  ];
  const [firstStep, ...restSteps] = steps;
  if (firstStep === undefined) throw new Error("fullOutcomeProtocol has no steps");
  const extraStates = [
    ...(options.design
      ? [
          "designing",
          "design-sizing",
          "design-size-judging",
          "design-gate",
          "design-review",
          "shaped",
        ]
      : []),
    "building",
    "result-sizing",
    "size-judging",
    "reading",
    "splitting",
  ];
  return B.protocolDecl({
    states: [s("ordered"), s("closed"), ...extraStates.map(s)],
    start: s("ordered"),
    final: [s("closed")],
    data: B.schemaName(`${options.name}-data`),
    openData: B.schemaName(`${options.name}-open-data`),
    engineManagedFields: options.compiledFields.engineManagedFields,
    children: [
      B.protocolName("conversation"),
      readingProto,
      proofProto,
      B.protocolName(RESULT_SIZE_QUESTION.id),
      ...(options.design ? [B.protocolName(DESIGN_SIZE_QUESTION.id)] : []),
    ],
    bounds: {
      escalations: {
        max: options.defaultMaxExchanges,
        ...(Object.keys(options.projectMaxExchanges).length > 0
          ? { byField: { field: "project", values: options.projectMaxExchanges } }
          : {}),
        onLimit: lead,
      },
    },
    steps: [firstStep, ...restSteps],
  });
}
