import {
  answer,
  bound,
  caseRef,
  casesEnded,
  cause,
  childrenEnded,
  contract,
  engine,
  fields,
  fromAnswer,
  guide,
  literal,
  openChild,
  protocol,
  protocolRef,
  set,
  step,
  t,
  type AnyContract,
  type AnyProtocol,
  type AnyTypeDef,
  type Contract,
  type EngineFieldDef,
  type FieldRef,
  type FieldSchemaMap,
  type Need,
  type OptionalType,
  type Role,
  type Step,
  type TypeDef,
} from "telar/spec";
import { engineeringText, stdCompareChecks } from "telar/std";
import type {
  ConsultAnswer,
  ConsultQuestion,
  ConsultQuestionAnswer,
} from "../../messages/index.ts";
import { decisionRecord, decisionsField, recordDecisions } from "./decisions.ts";
import { architect, builder, lead, reviewer, verifier } from "./roles.ts";
import type { Turn } from "./turns.ts";
import { consultUpcaster } from "./upcasters.ts";

export const CONSULT_PROTOCOL_NAME = "consult";

const compareString = stdCompareChecks("guild").string;
const text = t.string({ nonEmpty: true });
const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });

const question: TypeDef<ConsultQuestion> = t.struct(
  {
    id: agentText("Short id of the question, such as q1, that the owner's answer names"),
    prompt: engineeringText(2000, "The question as the asking seat put it"),
    options: t.array(
      t.struct({
        label: engineeringText(200, "Label of one option"),
        detail: engineeringText(1000, "What choosing this option means"),
      }),
      { audience: "agent", description: "Options offered; empty for a free-text question" },
    ),
    multiSelect: t.boolean({
      audience: "agent",
      description: "Whether more than one option may be chosen",
    }),
  },
  { audience: "agent", description: "One question the asker puts to its owner" },
);
const questions: TypeDef<readonly [ConsultQuestion, ...ConsultQuestion[]]> = t.array(question, {
  nonEmpty: true,
  audience: "agent",
  description: "The questions asked",
});
const label = agentText("Label of a chosen option");
/** The Ask and Withdraw variants a case-bound seat's answer shape gains (ADR 0090, ADR 0096). */
export const consultVariants: {
  readonly Ask: FieldSchemaMap;
  readonly Withdraw: FieldSchemaMap;
} = {
  Ask: { questions },
  Withdraw: {
    resolution: engineeringText(
      2000,
      "How the asker settled its question before the consult answered",
    ),
  },
};

const questionAnswer: TypeDef<ConsultQuestionAnswer> = t.struct(
  {
    questionId: agentText("Id of the question this answers"),
    choice: t.optional(
      t.array(label, { audience: "agent", description: "Labels of the chosen options" }),
    ),
    text: t.optional(engineeringText(2000, "Free-text answer")),
  },
  { audience: "agent", description: "The answer to one question" },
);

export type ConsultAnswerTag = ConsultAnswer["_tag"];
export const consultAnswer: Contract<"consult-answer", AnyTypeDef, unknown, ConsultAnswerTag> =
  contract(
    "consult-answer",
    t.union(
      {
        Answer: {
          answers: t.array(questionAnswer, {
            nonEmpty: true,
            audience: "agent",
            description: "One answer per question the owner answers",
          }),
          decisions: decisionsField,
        },
        Forward: { decisions: decisionsField },
        Await: {
          cases: t.array(caseRef, {
            nonEmpty: true,
            audience: "agent",
            description: "Case ids this answer waits on; it is owed again when every one has ended",
          }),
          reason: engineeringText(2000, "What the answer needs from those cases"),
          decisions: decisionsField,
        },
        Close: {
          reason: engineeringText(2000, "Why the consult ends unanswered"),
          decisions: decisionsField,
        },
      },
      { description: "The owner's answer to an asked question" },
    ),
  );

const data = fields({
  project: text,
  asker: t.enum(["builder", "verifier", "reviewer"]),
  owner: t.enum(["architect", "lead"]),
  ask: text,
  questions,
  answers: engine(t.array(questionAnswer), { default: [] }),
  closeReason: engine(t.optional(engineeringText())),
  awaits: engine(t.array(caseRef), { default: [] }),
  awaitReason: engine(t.optional(engineeringText())),
  decisions: engine(t.array(decisionRecord), { default: [], allowFromParentEffect: false }),
});

const DEFAULT_RULE = guide`Answer by the default answer rule: choose what keeps the system's quality and health, the best design, within the outcome's doneWhen and outOfScope, with the decisions already on the trail applied. Record the choice in decisions with why and evidence.`;

const ownerIs = (owner: "architect" | "lead"): Need =>
  compareString({ left: data.owner, op: "eq", right: owner });
const answers = (role: Role<"architect"> | Role<"lead">, variant: ConsultAnswerTag) =>
  answer(role, consultAnswer, [variant]);
const decided = recordDecisions(data.decisions);
const recordAnswers = [set(data.answers, fromAnswer("answers")), decided];
const recordClose = [set(data.closeReason, fromAnswer("reason")), decided];
const CLOSE_GUIDE = guide`Close only a consult its asker withdrew: the asker's case no longer waits on this ask.`;
const recordAwait = [
  set(data.awaits, fromAnswer("cases")),
  set(data.awaitReason, fromAnswer("reason")),
  decided,
];
const clearAwait = set(data.awaits, literal([]));
const awaits = bound("awaits", { max: 10, onLimit: lead });
const AWAIT_GUIDE = guide`When the answer can only come after another open case ends, answer Await with its case ids and the reason, and end the turn; the consult is owed to you again once every awaited case has ended. Await a case whose end settles the answer, never this consult or an ancestor.`;
const CLOSE_AWAITING_GUIDE = guide`Close an awaiting consult only when its asker withdrew or the awaited case can never end.`;

/**
 * One asked question, owed by the asker's owner: the architect for a builder, who may forward it
 * to the lead, and the lead for a verifier or reviewer. The owner holds a waiting debt except
 * while the consult awaits other cases (ADR 0105): awaiting and lead-awaiting owe nothing, and the
 * end of every awaited case returns the consult to the state and owner it awaited from. Once the
 * asker withdraws, the owner closes it.
 */
export const consultProtocol: AnyProtocol = protocol(CONSULT_PROTOCOL_NAME, {
  states: ["asked", "lead-asked", "awaiting", "lead-awaiting", "answered", "withdrawn"],
  start: "asked",
  final: ["answered", "withdrawn"],
  upcaster: consultUpcaster.id,
  data,
  guide: DEFAULT_RULE,
  steps: [
    step("architect-answers", {
      from: "asked",
      to: "answered",
      needs: [answers(architect, "Answer"), ownerIs("architect")],
      then: recordAnswers,
    }),
    step("architect-forwards", {
      from: "asked",
      to: "lead-asked",
      needs: [answers(architect, "Forward"), ownerIs("architect")],
      then: [decided],
      guide: guide`Forward only when the best answer changes the outcome's doneWhen or scope.`,
    }),
    step("lead-answers", {
      from: "asked",
      to: "answered",
      needs: [answers(lead, "Answer"), ownerIs("lead")],
      then: recordAnswers,
    }),
    step("forwarded-answered", {
      from: "lead-asked",
      to: "answered",
      needs: [answers(lead, "Answer")],
      then: recordAnswers,
    }),
    step("architect-closes", {
      from: "asked",
      to: "withdrawn",
      needs: [answers(architect, "Close"), ownerIs("architect")],
      then: recordClose,
      guide: CLOSE_GUIDE,
    }),
    step("lead-closes", {
      from: "asked",
      to: "withdrawn",
      needs: [answers(lead, "Close"), ownerIs("lead")],
      then: recordClose,
      guide: CLOSE_GUIDE,
    }),
    step("forwarded-closed", {
      from: "lead-asked",
      to: "withdrawn",
      needs: [answers(lead, "Close")],
      then: recordClose,
      guide: CLOSE_GUIDE,
    }),
    step("architect-awaits", {
      from: "asked",
      to: "awaiting",
      needs: [answers(architect, "Await"), ownerIs("architect")],
      then: recordAwait,
      bound: awaits,
      guide: AWAIT_GUIDE,
    }),
    step("lead-awaits", {
      from: "asked",
      to: "awaiting",
      needs: [answers(lead, "Await"), ownerIs("lead")],
      then: recordAwait,
      bound: awaits,
      guide: AWAIT_GUIDE,
    }),
    step("forwarded-awaits", {
      from: "lead-asked",
      to: "lead-awaiting",
      needs: [answers(lead, "Await")],
      then: recordAwait,
      bound: awaits,
      guide: AWAIT_GUIDE,
    }),
    step("awaited", {
      from: "awaiting",
      to: "asked",
      needs: [casesEnded({ field: data.awaits })],
      then: [clearAwait],
    }),
    step("forwarded-awaited", {
      from: "lead-awaiting",
      to: "lead-asked",
      needs: [casesEnded({ field: data.awaits })],
      then: [clearAwait],
    }),
    step("architect-closes-awaiting", {
      from: "awaiting",
      to: "withdrawn",
      optional: true,
      needs: [answers(architect, "Close"), ownerIs("architect")],
      then: [...recordClose, clearAwait],
      guide: CLOSE_AWAITING_GUIDE,
    }),
    step("lead-closes-awaiting", {
      from: "awaiting",
      to: "withdrawn",
      optional: true,
      needs: [answers(lead, "Close"), ownerIs("lead")],
      then: [...recordClose, clearAwait],
      guide: CLOSE_AWAITING_GUIDE,
    }),
    step("forwarded-closed-awaiting", {
      from: "lead-awaiting",
      to: "withdrawn",
      optional: true,
      needs: [answers(lead, "Close")],
      then: [...recordClose, clearAwait],
      guide: CLOSE_AWAITING_GUIDE,
    }),
  ],
});

/**
 * asked waits on its owner, the architect or the lead by the owner field; a forward goes to the
 * lead. While awaiting, no role is owed: the end of the awaited cases moves it (ADR 0103, 0105).
 */
export const CONSULT_TURNS: Readonly<Record<string, Turn>> = {
  asked: ["architect", "lead"],
  "lead-asked": ["lead"],
  awaiting: "system",
  "lead-awaiting": "system",
};

export const consultRef: ReturnType<typeof protocolRef<typeof CONSULT_PROTOCOL_NAME>> =
  protocolRef(CONSULT_PROTOCOL_NAME);

/** The fields a case that asks keeps: which Ask it waits on, and how a withdrawn one ended. */
export const consultFields: {
  readonly consultAsk: EngineFieldDef<TypeDef<string>>;
  readonly consultResolution: EngineFieldDef<OptionalType<TypeDef<string>>>;
} = {
  consultAsk: engine(t.string(), { default: "none" }),
  consultResolution: engine(t.optional(engineeringText())),
};

/** Questions one case may ask before its lead is asked why it keeps asking. */
export const MAX_CONSULTS = 10;
const consults = bound("consults", { max: MAX_CONSULTS, onLimit: lead });

interface ConsultStepsInput<From extends string, Consulting extends string> {
  readonly from: From;
  readonly consulting: Consulting;
  readonly asker: typeof builder | typeof verifier | typeof reviewer;
  readonly owner: Role<"architect"> | Role<"lead">;
  readonly contract: AnyContract;
  readonly project: FieldRef<string, string>;
  readonly consultAsk: FieldRef<string, string>;
  readonly consultResolution: FieldRef<string, string | undefined>;
  /** Set when several states share one consulting state, so the answer returns to the right one. */
  readonly consultFrom?: FieldRef<string, string | undefined>;
  /** Needs the asker's Withdraw also waits on, such as no open escalation. */
  readonly withdrawGuards?: readonly Need[];
}

/**
 * ask opens a consult for the owner and waits in consulting, owing no waiting debt. consult-answered
 * returns once the consult this Ask opened ends, never an older one. withdraw returns when the
 * asker settled its question itself and clears consultAsk; the consult stays owed until its owner
 * closes it.
 */
export function consultSteps<const From extends string, const Consulting extends string>(
  input: ConsultStepsInput<From, Consulting>,
): readonly Step<string, From | Consulting, From | Consulting>[] {
  const { from, consulting, asker, owner, project, consultAsk, consultFrom } = input;
  const cameFrom: readonly Need[] =
    consultFrom === undefined ? [] : [compareString({ left: consultFrom, op: "eq", right: from })];
  return [
    step(`ask-${from}`, {
      from,
      to: consulting,
      needs: [answer(asker, input.contract, ["Ask"])],
      bound: consults,
      then: [
        set(consultAsk, cause.fact),
        ...(consultFrom === undefined ? [] : [set(consultFrom, literal(from))]),
        openChild(consultRef, {
          for: owner,
          seatScopeFrom: project,
          data: {
            project,
            asker: literal(asker.name),
            owner: literal(owner.name),
            ask: cause.fact,
            questions: fromAnswer("questions"),
          },
        }),
      ],
      guide: guide`Ask only when the default answer rule does not settle the doubt: every option changes doneWhen or scope, or the options differ in scope with no difference in quality. Otherwise decide and record a Decision.`,
    }),
    step(`consult-answered-${from}`, {
      from: consulting,
      to: from,
      needs: [
        childrenEnded({
          protocol: consultRef,
          where: { childField: "ask", parentField: consultAsk },
          allowEmpty: false,
        }),
        ...cameFrom,
      ],
    }),
    step(`withdraw-${from}`, {
      from: consulting,
      to: from,
      optional: true,
      needs: [
        answer(asker, input.contract, ["Withdraw"]),
        ...cameFrom,
        ...(input.withdrawGuards ?? []),
      ],
      then: [
        set(input.consultResolution, fromAnswer("resolution")),
        set(consultAsk, literal("none")),
      ],
    }),
  ];
}
