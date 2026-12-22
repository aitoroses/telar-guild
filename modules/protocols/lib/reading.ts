import {
  EvaluatorError,
  answer,
  append,
  bound,
  checkFailed,
  contract,
  defineEvaluator,
  engine,
  fields,
  fromAnswer,
  guide,
  literal,
  parentField,
  set,
  step,
  t,
  type AnyProtocol,
  type AnyStep,
  type AnyTypeDef,
  type Evaluator,
  type FieldSchemaMap,
} from "telar/spec";
import {
  engineeringText,
  readingProtocol as stdReadingProtocol,
  stdCompareChecks,
  typedRef,
} from "telar/std";
import { guildCheck } from "./checks.ts";
import { consultFields, consultRef, consultSteps, consultVariants } from "./consult.ts";
import { proofCheck, proofFinding, proofScenario } from "./outcome-contracts.ts";
import { architect, lead, reviewer, verifier } from "./roles.ts";
import { readingUpcaster } from "./upcasters.ts";

const nonEmpty = t.string({ nonEmpty: true });
const personArray = <S extends AnyTypeDef>(item: S, description: string, required?: true) =>
  t.array(item, { ...(required ? { nonEmpty: true } : {}), description, audience: "person" });

const compareString = stdCompareChecks("guild").string;

const head = t.string({
  nonEmpty: true,
  brand: "Head",
  description: "Commit id of the outcome result",
  audience: "agent",
});
const findingFields = {
  title: engineeringText(200, "Short title summarizing the finding"),
  detail: engineeringText(
    4000,
    "Reproduction or other concrete evidence, expected behavior and observed result",
  ),
  evidence: personArray(typedRef, "Typed references supporting the finding"),
};
const basis = engineeringText(
  500,
  "Acceptance criterion, existing guarantee or repository rule at issue",
);
const impact = engineeringText(500, "Observable consequence of shipping this change");
const finding = contract(
  "finding",
  {
    ...findingFields,
    kind: t.optional(
      t.enum(["contract-violation", "regression", "improvement"], {
        audience: "person",
        description: "What is at stake, including non-blocking improvements",
      }),
    ),
    basis: t.optional(basis),
    impact: t.optional(impact),
  },
  { description: "One concrete finding from a reading" },
);
const blockingFinding = contract("blocking-finding", {
  ...findingFields,
  kind: t.enum(["contract-violation", "regression"], {
    audience: "agent",
    description: "Improvements belong in Ready notes",
  }),
  basis,
  impact,
});
const testFinding = contract(
  "test-finding",
  {
    test: typedRef,
    kind: t.enum(["duplicate", "forbidden-state", "padding"], {
      description:
        'Why the test is flagged as unjustified: "duplicate" repeats another test, "forbidden-state" tests an impossible state, "padding" guards no behavior',
      audience: "agent",
    }),
    reason: engineeringText(
      2000,
      "Why the test duplicates another, tests an impossible state, or guards no behavior",
    ),
  },
  { description: "One unjustified test flagged by the reviewer" },
);
const priorResolution = t.struct(
  {
    title: engineeringText(200, "Title of the prior finding this resolution answers"),
    status: t.enum(["fixed", "still-open"], {
      audience: "agent",
      description: 'Whether the prior finding is "fixed" at this head or "still-open"',
    }),
    note: engineeringText(2000, "What the reader saw at this head for the prior finding"),
  },
  { description: "The reader's answer to one finding from the previous round" },
);
const readyFindings = personArray(finding, "Non-blocking findings noted during the reading");
const reopenFindings = personArray(
  blockingFinding,
  "Blocking findings explaining why the outcome must reopen",
  true,
);
const verdict = (
  name: string,
  description: string,
  extra: FieldSchemaMap = {},
  consults: Partial<typeof consultVariants> = {},
) =>
  contract(
    name,
    t.union(
      {
        Ready: { findings: readyFindings, ...extra },
        Reopen: { findings: reopenFindings, ...extra },
        ...consults,
      },
      { description },
    ),
  );

const readingData = fields({
  outcome: engine(nonEmpty, { default: "outcome", allowFromParentEffect: true }),
  doneWhen: engine(t.optional(nonEmpty), { allowFromParentEffect: true }),
  subtraction: engine(t.optional(nonEmpty), { allowFromParentEffect: true }),
  specRef: engine(t.optional(t.string()), { allowFromParentEffect: true }),
  approvalTerms: engine(t.optional(t.string()), { allowFromParentEffect: true }),
  outcomeTitle: engine(nonEmpty, { default: "outcome", allowFromParentEffect: true }),
  project: nonEmpty,
  reader: t.enum(["architect", "verifier", "reviewer"]),
  round: nonEmpty,
  head,
  changeKind: t.enum(["move", "same-shape", "new-shape"]),
  resultKind: engine(t.enum(["built", "already-met"]), {
    default: "built",
    allowFromParentEffect: true,
  }),
  repo: engine(t.optional(nonEmpty), { allowFromParentEffect: true }),
  docsPaths: engine(t.array(t.struct({ repo: nonEmpty, docsPath: nonEmpty })), {
    default: [],
    allowFromParentEffect: true,
  }),
  findings: engine(t.array(finding), { default: [] }),
  ran: engine(t.optional(t.array(typedRef, { nonEmpty: true })), { allowFromParentEffect: false }),
  testFindings: engine(t.optional(t.array(testFinding)), { allowFromParentEffect: false }),
  invariants: engine(t.optional(t.array(nonEmpty)), { allowFromParentEffect: true }),
  outOfScope: engine(t.optional(t.array(nonEmpty)), { allowFromParentEffect: true }),
  priorFindings: engine(t.array(finding), { default: [], allowFromParentEffect: true }),
  proofScenarios: engine(t.array(proofScenario), { default: [], allowFromParentEffect: true }),
  proofChecks: engine(t.array(proofCheck), { default: [], allowFromParentEffect: true }),
  proofFindings: engine(t.array(proofFinding), { default: [], allowFromParentEffect: true }),
  priorResolutions: engine(t.optional(t.array(priorResolution)), {
    allowFromParentEffect: false,
  }),
  unresolvedVerdicts: engine(t.array(nonEmpty), { default: [] }),
  abandonedReason: engine(t.optional(engineeringText())),
  ...consultFields,
});

export const READING_HEAD_FIELD: { readonly field: string; readonly required: boolean } = {
  field: readingData.head.name,
  required: true,
};

const ranProofs = personArray(
  typedRef,
  "Typed references to proof scenarios run during verification",
  true,
);
const priorResolutions = personArray(
  priorResolution,
  "One entry per priorFindings item; empty on the first round",
);
const reviewerTests = personArray(
  testFinding,
  "Tests flagged as duplicate, impossible-state, or padding; empty when all are justified",
);
const verdictToState = { Ready: "ready", Reopen: "reopen" } as const;

export const PRIOR_RESOLUTIONS_EVALUATOR_ID = "guild/evaluator/prior-resolutions/1";

const sortedTitles = (items: unknown, at: string): readonly string[] => {
  if (!Array.isArray(items)) {
    throw new EvaluatorError("INVALID_INPUT", `${at} must be an array`);
  }
  return items
    .map((item: unknown) => {
      const title: unknown =
        typeof item === "object" && item !== null ? Reflect.get(item, "title") : undefined;
      if (typeof title !== "string") {
        throw new EvaluatorError("INVALID_INPUT", `every ${at} entry needs a string title`);
      }
      return title;
    })
    .toSorted();
};

const covered = (args: Readonly<Record<string, unknown>>): boolean => {
  const prior = sortedTitles(args["priorFindings"], "priorFindings");
  const resolved = sortedTitles(args["priorResolutions"], "priorResolutions");
  return prior.length === resolved.length && prior.every((title, i) => title === resolved[i]);
};

/** Holds when priorResolutions answers each prior finding exactly once, matched by title. */
export const priorResolutionsEvaluator: Evaluator<typeof PRIOR_RESOLUTIONS_EVALUATOR_ID> =
  defineEvaluator({
    id: PRIOR_RESOLUTIONS_EVALUATOR_ID,
    evaluate: (args) => ({ holds: covered(args) }),
  });

export const PRIOR_RESOLUTIONS_FIXED_EVALUATOR_ID = "guild/evaluator/prior-resolutions-fixed/1";

/** Holds when priorResolutions answers each prior finding exactly once and every one is fixed. */
export const priorResolutionsFixedEvaluator: Evaluator<
  typeof PRIOR_RESOLUTIONS_FIXED_EVALUATOR_ID
> = defineEvaluator({
  id: PRIOR_RESOLUTIONS_FIXED_EVALUATOR_ID,
  evaluate: (args) => {
    const resolutions: unknown = args["priorResolutions"];
    return {
      holds:
        covered(args) &&
        Array.isArray(resolutions) &&
        resolutions.every(
          (r: unknown) =>
            typeof r === "object" && r !== null && Reflect.get(r, "status") === "fixed",
        ),
    };
  },
});

export const UNRESOLVED_EXHAUSTED_EVALUATOR_ID = "guild/evaluator/unresolved-exhausted/1";

/** Holds when the reading returned unresolved verdicts to the reviewer at least max times. */
export const unresolvedExhaustedEvaluator: Evaluator<typeof UNRESOLVED_EXHAUSTED_EVALUATOR_ID> =
  defineEvaluator({
    id: UNRESOLVED_EXHAUSTED_EVALUATOR_ID,
    evaluate: (args) => {
      const verdicts: unknown = args["verdicts"];
      const max: unknown = args["max"];
      if (!Array.isArray(verdicts) || typeof max !== "number") {
        throw new EvaluatorError("INVALID_INPUT", "verdicts must be an array and max a number");
      }
      return { holds: verdicts.length >= max };
    },
  });

const resolutionsInput = contract("prior-resolutions-check", {
  priorFindings: t.array(finding),
  priorResolutions: t.array(priorResolution),
});
const resolutionsBinding = {
  priorFindings: readingData.priorFindings,
  priorResolutions: readingData.priorResolutions,
};
const resolutionsCover = guildCheck("guild.prior-resolutions-cover", {
  input: resolutionsInput,
  evaluator: PRIOR_RESOLUTIONS_EVALUATOR_ID,
  guide: guide`Answer one ${resolutionsInput.fields.priorResolutions} entry per ${resolutionsInput.fields.priorFindings} entry, with the same title.`,
})(resolutionsBinding);
const resolutionsFixed = guildCheck("guild.prior-resolutions-fixed", {
  input: resolutionsInput,
  evaluator: PRIOR_RESOLUTIONS_FIXED_EVALUATOR_ID,
  guide: guide`Answer Ready only when one ${resolutionsInput.fields.priorResolutions} entry per ${resolutionsInput.fields.priorFindings} entry, with the same title, has status fixed; answer Reopen while one is still-open.`,
})(resolutionsBinding);
/** Ready settles only when every prior finding is fixed. Reopen settles once each is answered. */
const settles = { ready: resolutionsFixed, reopen: resolutionsCover } as const;

// Readers are blind, so a verifier's or reviewer's question is owed by the lead (ADR 0090).
const shapeReading = verdict("shape-reading", "Architect shape reading verdict");
const proofReading = verdict(
  "proof-reading",
  "Verifier proof reading verdict",
  { ran: ranProofs },
  consultVariants,
);
const breakReading = verdict(
  "break-reading",
  "Reviewer break reading verdict",
  { testFindings: reviewerTests, priorResolutions },
  consultVariants,
);
const readerConsult = (asker: typeof verifier | typeof reviewer, shape: typeof proofReading) =>
  consultSteps({
    from: `reading-${asker.name}`,
    consulting: `consulting-${asker.name}`,
    asker,
    owner: lead,
    contract: shape,
    project: readingData.project,
    consultAsk: readingData.consultAsk,
    consultResolution: readingData.consultResolution,
  });
const consultingSteps = [
  ...readerConsult(verifier, proofReading),
  ...readerConsult(reviewer, breakReading),
];

const stdReading = stdReadingProtocol({
  name: "reading",
  data: readingData,
  finalStates: ["ready", "reopen"],
  readerField: readingData.reader,
  compareStringCheck: compareString,
  readers: [
    {
      role: architect,
      answerShape: shapeReading,
      recordFields: [readingData.findings],
      verdictToState,
    },
    {
      role: verifier,
      answerShape: proofReading,
      recordFields: [readingData.findings, readingData.ran],
      verdictToState,
    },
    {
      role: reviewer,
      answerShape: breakReading,
      recordFields: [readingData.findings, readingData.testFindings, readingData.priorResolutions],
      verdictToState,
    },
  ],
});

const REVIEWER_STATE = "reading-reviewer";
const resolving = (verdictState: string) => `resolving-${verdictState}`;
const reviewerVerdict = (s: AnyStep) => s.from === REVIEWER_STATE;
const throughResolving = (s: AnyStep): AnyStep =>
  reviewerVerdict(s) ? { ...s, to: resolving(s.to) } : s;
const UNRESOLVED_VERDICTS_MAX = 3;
const unresolvedVerdicts = bound("unresolved-verdicts", {
  max: UNRESOLVED_VERDICTS_MAX,
  onLimit: lead,
});
const exhaustedInput = contract("unresolved-verdicts-exhausted", {
  verdicts: t.array(nonEmpty),
  max: t.number({ min: 1 }),
});
// telar records no bound-limit-reached for an automatic step, so boundReached never holds on a
// linked bound here. The reading counts its unresolved verdicts and checks the count instead.
const unresolvedExhausted = guildCheck("guild.unresolved-verdicts-exhausted", {
  input: exhaustedInput,
  evaluator: UNRESOLVED_EXHAUSTED_EVALUATOR_ID,
  guide: guide`End the reading only after its reviewer returned ${exhaustedInput.fields.max} unresolved verdicts.`,
})({ verdicts: readingData.unresolvedVerdicts, max: UNRESOLVED_VERDICTS_MAX });
const ABANDONED = "abandoned";
// Only the parent can record the interruption, after a sibling rejected this round.
const interruptions = [architect, verifier, reviewer].map((reader) =>
  step(`interrupt-${reader.name}`, {
    from: `reading-${reader.name}`,
    to: "interrupted",
    needs: [
      parentField({ parentField: "interruptedRound", op: "eq", childField: readingData.round }),
      parentField({ parentField: "interruptedHead", op: "eq", childField: readingData.head }),
      parentField({ parentField: "interruptedReader", op: "eq", childField: readingData.reader }),
    ],
  }),
);
const abandonReading = contract("reading-abandon", {
  reason: engineeringText(
    2000,
    "Why the lead ends a reading whose reviewer exhausted its resolution retries",
  ),
});
const resolutionSteps = Object.values(verdictToState).flatMap((verdictState) => [
  step(`${verdictState}-resolved`, {
    from: resolving(verdictState),
    to: verdictState,
    needs: [settles[verdictState]],
  }),
  step(`${verdictState}-unresolved`, {
    from: resolving(verdictState),
    to: REVIEWER_STATE,
    needs: [checkFailed(settles[verdictState])],
    bound: unresolvedVerdicts,
    then: [append(readingData.unresolvedVerdicts, literal(verdictState))],
  }),
  step(`${verdictState}-abandoned`, {
    from: resolving(verdictState),
    to: ABANDONED,
    needs: [answer(lead, abandonReading), unresolvedExhausted],
    then: [set(readingData.abandonedReason, fromAnswer("reason"))],
    guide: guide`The reviewer exhausted unresolved-verdicts, so end the reading with the reason, then answer Reopen, LoopEscalation or LeadEscalation on the outcome.`,
  }),
]);

/**
 * The std reading, with each reviewer verdict held in a resolving state until its
 * priorResolutions answer every prior finding (ADR 0082). A verdict that misses one
 * returns the reading to the reviewer. Once unresolved-verdicts is reached, the lead
 * abandons the reading, which ends it without satisfying a Ready reading.
 */
export const readingProtocol: AnyProtocol = {
  ...stdReading,
  upcaster: readingUpcaster.id,
  display: {
    title:
      guide`${readingData.reader} reading of ${readingData.outcome} · ${readingData.outcomeTitle}`
        .template,
    fields: [
      readingData.outcome.name,
      readingData.outcomeTitle.name,
      readingData.project.name,
      readingData.reader.name,
      readingData.doneWhen.name,
      readingData.approvalTerms.name,
      readingData.subtraction.name,
      readingData.specRef.name,
      readingData.round.name,
      readingData.head.name,
      readingData.changeKind.name,
      readingData.resultKind.name,
      readingData.repo.name,
      readingData.docsPaths.name,
      readingData.invariants.name,
      readingData.outOfScope.name,
      readingData.priorFindings.name,
      readingData.proofFindings.name,
      readingData.findings.name,
    ],
  },
  guide: guide`Reads a built head cold and answers Ready or Reopen with concrete findings.`
    .template,
  states: [
    ...stdReading.states,
    ...Object.values(verdictToState).map(resolving),
    ABANDONED,
    "interrupted",
    "consulting-verifier",
    "consulting-reviewer",
  ],
  final: [...stdReading.final, ABANDONED, "interrupted"],
  children: [...stdReading.children, consultRef],
  steps: [
    throughResolving(stdReading.steps[0]),
    ...stdReading.steps.slice(1).map(throughResolving),
    ...resolutionSteps,
    ...interruptions,
    ...consultingSteps,
  ],
};
