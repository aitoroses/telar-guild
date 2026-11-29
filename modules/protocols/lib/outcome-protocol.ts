import * as Schema from "effect/Schema";
import {
  ChangedLines,
  DesignPlanSchema,
  EngineeringText,
  Head,
  LeadAnswerSchema,
  OutcomeBuildResultSchema,
  OutcomeDesignSchema,
  RecordedDecisionSchema,
} from "../../messages/index.ts";
import * as B from "./builder.ts";
import { guildClassName } from "./classes.ts";
import { compareBoolNeed, compareStringNeed } from "./compare.ts";
import {
  byFieldEngine,
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import { judgmentOpenDataMap } from "./judgment.ts";
import { lowerEffectSchema, type LowerSchemaOptions } from "./lower-schema.ts";
import { defineQuestion, oneLine, questionId, questionText, type Question } from "./question.ts";
import { guildRoleName } from "./roles.ts";
import { DESIGN_SIZE_QUESTION, RESULT_SIZE_QUESTION, sizingStates } from "./sizing.ts";
import type {
  ArgValue,
  CheckDecl,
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

export const SEEN_QUESTION: Question<"yes" | "no", Head> = defineQuestion({
  id: questionId("seen"),
  text: questionText("Has this head been observed working in production with evidence?"),
  input: Head,
  options: [
    { id: "yes", description: oneLine("Observed working in production with concrete evidence") },
    { id: "no", description: oneLine("Not yet observed working in production") },
  ],
  requiresEvidence: true,
});

export const OUTCOME_WORLD_SCHEMAS: Readonly<Record<string, TypeSchema>> = Object.freeze({
  "repo-head-check": B.structSchema({
    repo: { schema: B.stringSchema({ nonEmpty: true }) },
    head: { schema: B.stringSchema({ nonEmpty: true }) },
  }),
  "project-head-check": B.structSchema({
    project: { schema: B.stringSchema({ nonEmpty: true }) },
    head: { schema: B.stringSchema({ nonEmpty: true }) },
  }),
});

export const OUTCOME_WORLD_CHECKS: Readonly<Record<string, CheckDecl>> = Object.freeze({
  "ci.green": B.checkDecl(B.schemaName("repo-head-check")),
  "production.seen": B.checkDecl(B.schemaName("project-head-check")),
  "health.no-regression": B.checkDecl(B.schemaName("repo-head-check")),
});

const optEngine = (schema: Schema.Top) => ({
  owner: "engine" as const,
  schema,
  optional: true as const,
  allowFromParentEffect: false as const,
});
const setAns = (targetField: string, fromAnswerField = targetField): EffectDecl => ({
  kind: "record-data",
  mode: "set",
  targetField,
  fromAnswerField,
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
  seatScopeFromField?: string,
): EffectDecl => ({
  kind: "open-child",
  protocol: B.protocolName(protocol),
  forRole: guildRoleName(forRole),
  ...(seatScopeFromField !== undefined ? { seatScopeFromField } : {}),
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

export interface OutcomeConfigProjection {
  readonly defaultMaxReopenRounds: PositiveInt;
  readonly maxReopenRounds: Readonly<Record<string, PositiveInt>>;
  readonly defaultRequireDesignReview: boolean;
  readonly requireDesignReview: Readonly<Record<string, boolean>>;
  readonly seenBy: Readonly<Record<string, "check" | "judgment" | "none">>;
  readonly defaultArea: string;
  readonly areaByProject: Readonly<Record<string, string>>;
  readonly defaultRegressionClass: "accept-regression" | "decide-as-user";
  readonly regressionClassByProject: Readonly<
    Record<string, "accept-regression" | "decide-as-user">
  >;
  readonly allowsLight: Readonly<Record<string, boolean>>;
  readonly allowsFull: Readonly<Record<string, boolean>>;
}

function buildFullOutcomeFieldTable(
  proj: OutcomeConfigProjection,
  design: boolean,
): ProtocolFieldTable {
  return Object.freeze({
    project: { owner: "caller", schema: NE },
    title: { owner: "caller", schema: NE },
    doneWhen: { owner: "caller", schema: NE },
    subtraction: { owner: "caller", schema: EngineeringText },
    governingDecisions: {
      owner: "engine",
      schema: Schema.Array(RecordedDecisionSchema),
      default: [],
      allowFromParentEffect: true,
    },
    area: byFieldEngine("project", NE, proj.areaByProject, proj.defaultArea),
    ...(design
      ? {
          requireDesignReview: byFieldEngine(
            "project",
            Schema.Boolean,
            proj.requireDesignReview,
            proj.defaultRequireDesignReview,
          ),
        }
      : {}),
    seenBy: byFieldEngine(
      "project",
      Schema.Literals(["check", "judgment", "none"]),
      proj.seenBy,
      "none",
    ),
    regressionClass: byFieldEngine(
      "project",
      Schema.Literals(["accept-regression", "decide-as-user"]),
      proj.regressionClassByProject,
      proj.defaultRegressionClass,
    ),
    sizeLimit: {
      owner: "engine",
      schema: ChangedLines,
      default: 1000,
      allowFromParentEffect: false,
    },
    ...(design
      ? { plan: optEngine(DesignPlanSchema), estimatedLines: optEngine(ChangedLines) }
      : {}),
    repo: optEngine(NE),
    head: optEngine(Head),
    changedLines: optEngine(ChangedLines),
    round: optEngine(NE),
    seenAttempt: optEngine(NE),
    endAtReleasedReason: optEngine(EngineeringText),
    prune: optEngine(EngineeringText),
    regressionMeasure: optEngine(NE),
    regressionReason: optEngine(EngineeringText),
    abandonedReason: optEngine(EngineeringText),
  });
}

export interface CompiledOutcomeSchemas {
  readonly outcomeFields: CompiledProtocolFields;
  readonly lightFields: CompiledProtocolFields;
  readonly schemas: Readonly<Record<string, TypeSchema>>;
}

export function compileOutcomeSchemas(
  proj: OutcomeConfigProjection,
  options?: LowerSchemaOptions,
): CompiledOutcomeSchemas {
  const outcomeFields = compileProtocolFieldTable(buildFullOutcomeFieldTable(proj, true), options);
  const lightFields = compileProtocolFieldTable(buildFullOutcomeFieldTable(proj, false), options);
  return {
    outcomeFields,
    lightFields,
    schemas: {
      "outcome-open-data": outcomeFields.openData,
      "outcome-data": outcomeFields.data,
      "outcome-light-open-data": lightFields.openData,
      "outcome-light-data": lightFields.data,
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
  const [convProto, readingProto, proofProto, seenProto, selfProto] = [
    B.protocolName("conversation"),
    B.protocolName("reading"),
    B.protocolName("proof"),
    B.protocolName(SEEN_QUESTION.id),
    B.protocolName(options.name),
  ];
  const roundWhere = { childField: "round", parentField: "round" } as const;
  const seenWhere = { childField: "subject", parentField: "seenAttempt" } as const;
  const leadNeed = (v: string) => B.answerNeed([lead], leadShape, [v]);
  const readingReady = B.childrenEndedInNeed({
    protocol: readingProto,
    state: s("ready"),
    where: roundWhere,
    allowEmpty: false,
  });
  const readingEnded = B.childrenEndedNeed({
    protocol: readingProto,
    where: roundWhere,
    allowEmpty: false,
  });
  const openProof = openChild("proof", "verifier", {
    project: B.fieldArg("project"),
    title: B.fieldArg("title"),
    doneWhen: B.fieldArg("doneWhen"),
    subtraction: B.fieldArg("subtraction"),
  });
  const openSeen = (attempt: ArgValue): readonly EffectDecl[] => [
    setVal("seenAttempt", attempt),
    openChild(
      SEEN_QUESTION.id,
      "reviewer",
      judgmentOpenDataMap(SEEN_QUESTION, B.fieldArg("head"), attempt),
    ),
  ];
  const escRef = B.boundRef(B.boundName("escalations"));
  const reopensRef = B.boundRef(B.boundName("reopens"));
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
  const loopEscalateEffect = openChild("conversation", "chief-of-staff", {
    kind: B.literalArg("subject"),
    title: B.fieldArg("title"),
    doneWhen: B.fieldArg("doneWhen"),
    area: B.fieldArg("area"),
    escalationQuestion: B.answerArg("question"),
    notes: B.literalArg([]),
  });
  const splitPart = (name: string, from: string): StepDecl =>
    stp(
      name,
      from,
      "parts-open",
      [leadNeed("SplitPart")],
      [
        openChild(
          options.name,
          "lead",
          {
            project: B.fieldArg("project"),
            title: B.answerArg("title"),
            doneWhen: B.answerArg("doneWhen"),
            subtraction: B.fieldArg("subtraction"),
            governingDecisions: B.fieldArg("governingDecisions"),
          },
          "project",
        ),
      ],
      B.boundRef(B.boundName("max-split-parts")),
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
        stp(
          "design-reopened",
          "design-review",
          "designing",
          [
            leadNeed("Reopen"),
            B.childrenEndedInNeed({
              protocol: readingProto,
              state: s("reopen"),
              where: roundWhere,
              allowEmpty: false,
            }),
          ],
          [],
          reopensRef,
        ),
        stp(
          "design-loop-escalation",
          "design-review",
          "escalated",
          [leadNeed("LoopEscalation"), B.boundReachedNeed(B.stepName("reopen"))],
          [loopEscalateEffect],
        ),
        escalateFrom("design-review"),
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
    stp("accept", "reading", "merging", [leadNeed("Accept"), readingReady]),
    stp("reopen", "reading", "building", [leadNeed("Reopen"), readingEnded], [], reopensRef),
    stp(
      "loop-escalation",
      "reading",
      "escalated",
      [leadNeed("LoopEscalation"), B.boundReachedNeed(B.stepName("reopen"))],
      [loopEscalateEffect],
    ),
    escalateFrom("reading"),
    stp("escalation-ended", "escalated", "escalation-closed", [
      B.childrenEndedNeed({ protocol: convProto, allowEmpty: false }),
    ]),
    stp("merge", "merging", "released", [
      leadNeed("Merge"),
      B.checkNeed(B.checkId("ci.green"), { repo: B.fieldArg("repo"), head: B.fieldArg("head") }),
      readingReady,
      B.authNeed(guildClassName("merge")),
    ]),
    escalateFrom("merging"),
    stp("await-seen-check", "released", "seen-checking", [
      compareStringNeed(B.fieldArg("seenBy"), "eq", B.literalArg("check")),
    ]),
    escalateFrom("seen-checking"),
    stp("seen-by-check", "seen-checking", "seen", [
      B.checkNeed(B.checkId("production.seen"), {
        project: B.fieldArg("project"),
        head: B.fieldArg("head"),
      }),
    ]),
    stp(
      "judge-seen",
      "released",
      "seen-judging",
      [compareStringNeed(B.fieldArg("seenBy"), "eq", B.literalArg("judgment"))],
      openSeen(B.fieldArg("round")),
    ),
    stp(
      "end-at-released",
      "released",
      "closing",
      [
        leadNeed("EndAtReleased"),
        compareStringNeed(B.fieldArg("seenBy"), "eq", B.literalArg("none")),
      ],
      [setAns("endAtReleasedReason", "reason")],
    ),
    escalateFrom("released"),
    stp("seen-by-judgment", "seen-judging", "seen", [
      B.childrenEndedInNeed({
        protocol: seenProto,
        state: s("settled-yes"),
        where: seenWhere,
        allowEmpty: false,
      }),
    ]),
    stp("seen-refused", "seen-judging", "seen-waiting", [
      B.childrenEndedInNeed({
        protocol: seenProto,
        state: s("settled-no"),
        where: seenWhere,
        allowEmpty: false,
      }),
    ]),
    stp(
      "retry-seen",
      "seen-waiting",
      "seen-judging",
      [leadNeed("RetrySeen")],
      openSeen(B.causeArg("fact")),
      { max: B.positiveInt(5), onLimit: lead },
    ),
    stp(
      "end-at-released-waiting",
      "seen-waiting",
      "closing",
      [leadNeed("EndAtReleased")],
      [setAns("endAtReleasedReason", "reason")],
    ),
    escalateFrom("seen-waiting"),
    stp("to-close", "seen", "closing"),
    stp(
      "close",
      "closing",
      "closed",
      [
        leadNeed("Close"),
        B.checkNeed(B.checkId("health.no-regression"), {
          repo: B.fieldArg("repo"),
          head: B.fieldArg("head"),
        }),
        B.childrenEndedNeed({ allowEmpty: true }),
      ],
      [setAns("prune")],
    ),
    stp(
      "close-despite-regression",
      "closing",
      "closed",
      [
        B.answerNeed([lead, guildRoleName("user"), guildRoleName("chief-of-staff")], leadShape, [
          "CloseDespiteRegression",
        ]),
        B.authFromFieldNeed("regressionClass", [
          guildClassName("accept-regression"),
          guildClassName("decide-as-user"),
        ]),
        B.childrenEndedNeed({ allowEmpty: true }),
      ],
      [setAns("regressionMeasure", "measure"), setAns("regressionReason", "reason")],
    ),
    escalateFrom("closing"),
    splitPart("split-first-part", "splitting"),
    splitPart("split-part", "parts-open"),
    stp("split-done", "parts-open", "waiting-parts", [leadNeed("SplitDone")]),
    escalateFrom("splitting"),
    escalateFrom("parts-open"),
    stp(
      "parts-done",
      "waiting-parts",
      "closed",
      [
        leadNeed("Close"),
        B.childrenEndedInNeed({ protocol: selfProto, state: s("closed"), allowEmpty: false }),
        B.childrenEndedNeed({ allowEmpty: true }),
      ],
      [setAns("prune")],
    ),
    stp(
      "parts-abandoned",
      "waiting-parts",
      "abandoned",
      [leadNeed("AbandonParts"), B.childrenEndedNeed({ allowEmpty: true })],
      [setAns("abandonedReason", "reason")],
    ),
    escalateFrom("waiting-parts"),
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
    "merging",
    "released",
    "seen-checking",
    "seen-judging",
    "seen-waiting",
    "seen",
    "closing",
    "escalated",
    "escalation-closed",
    "splitting",
    "parts-open",
    "waiting-parts",
    "abandoned",
  ];
  return B.protocolDecl({
    states: [s("ordered"), s("closed"), ...extraStates.map(s)],
    start: s("ordered"),
    final: [s("closed"), s("abandoned"), s("escalation-closed")],
    data: B.schemaName(`${options.name}-data`),
    openData: B.schemaName(`${options.name}-open-data`),
    engineManagedFields: options.compiledFields.engineManagedFields,
    children: [
      convProto,
      readingProto,
      proofProto,
      seenProto,
      selfProto,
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
      reopens: {
        max: options.projection.defaultMaxReopenRounds,
        ...(Object.keys(options.projection.maxReopenRounds).length > 0
          ? { byField: { field: "project", values: options.projection.maxReopenRounds } }
          : {}),
        onLimit: lead,
      },
      "max-split-parts": { max: B.positiveInt(10), onLimit: lead },
    },
    steps: [firstStep, ...restSteps],
  });
}
