import {
  answer,
  contract,
  engine,
  fields,
  fromAnswer,
  guide,
  protocol,
  roleView,
  set,
  step,
  t,
  type AnyProtocol,
  type AnyTypeDef,
  type FieldSchemaMap,
} from "telar/spec";
import {
  engineeringText,
  readingProtocol as stdReadingProtocol,
  stdCompareChecks,
  typedRef,
} from "telar/std";
import { architect, reviewer, verifier } from "./roles.ts";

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
const finding = contract(
  "finding",
  {
    title: engineeringText(200, "Short title summarizing the finding"),
    detail: engineeringText(4000, "What the finding observed and why it matters"),
    evidence: personArray(typedRef, "Typed references supporting the finding"),
  },
  { description: "One concrete finding from a reading" },
);
const testFinding = contract(
  "test-finding",
  {
    test: typedRef,
    kind: t.enum(["duplicate", "forbidden-state"], {
      description: "Why the test is flagged as unjustified",
      audience: "agent",
    }),
    reason: engineeringText(2000, "Why the test duplicates another or tests an impossible state"),
  },
  { description: "One unjustified test flagged by the reviewer" },
);
const proofWritten = contract(
  "proof-written",
  {
    scenarios: personArray(
      typedRef,
      "Typed references to proof scenarios written from the order",
      true,
    ),
  },
  { description: "Proof scenarios authored from the order" },
);
const readyFindings = personArray(finding, "Non-blocking findings noted during the reading");
const reopenFindings = personArray(
  finding,
  "Blocking findings explaining why the outcome must reopen",
  true,
);
const verdict = (name: string, description: string, extra: FieldSchemaMap = {}) =>
  contract(
    name,
    t.union(
      {
        Ready: { findings: readyFindings, ...extra },
        Reopen: { findings: reopenFindings, ...extra },
      },
      { description },
    ),
  );

const proofData = fields({
  project: nonEmpty,
  title: nonEmpty,
  doneWhen: nonEmpty,
  subtraction: engineeringText(),
  scenarios: engine(t.optional(t.array(typedRef, { nonEmpty: true })), {
    allowFromParentEffect: false,
  }),
});
export const proofProtocol: AnyProtocol = protocol("proof", {
  states: ["writing", "written"],
  start: "writing",
  final: ["written"],
  data: proofData,
  roleViews: [roleView(architect, "blind"), roleView(verifier, "blind")],
  steps: [
    step("write-proof", {
      from: "writing",
      to: "written",
      needs: [answer(verifier, proofWritten)],
      then: [set(proofData.scenarios, fromAnswer("scenarios"))],
    }),
  ],
});

const readingData = fields({
  reader: t.enum(["architect", "verifier", "reviewer"]),
  round: nonEmpty,
  head: t.optional(head),
  previousHead: t.optional(head),
  findings: engine(t.array(finding), { default: [] }),
  ran: engine(t.optional(t.array(typedRef, { nonEmpty: true })), { allowFromParentEffect: false }),
  testFindings: engine(t.optional(t.array(testFinding)), { allowFromParentEffect: false }),
});

export const READING_HEAD_FIELD: { readonly field: string; readonly required: boolean } = {
  field: readingData.head.name,
  required: false,
};

const ranProofs = personArray(
  typedRef,
  "Typed references to proof scenarios run during verification",
  true,
);
const reviewerTests = personArray(
  testFinding,
  "Tests flagged as duplicate or impossible-state; empty when all are justified",
);
const verdictToState = { Ready: "ready", Reopen: "reopen" } as const;

const readingSteps: AnyProtocol = stdReadingProtocol({
  name: "reading",
  data: readingData,
  finalStates: ["ready", "reopen"],
  readerField: readingData.reader,
  compareStringCheck: compareString,
  readers: [
    {
      role: architect,
      answerShape: verdict("shape-reading", "Architect shape reading verdict"),
      recordFields: [readingData.findings],
      verdictToState,
    },
    {
      role: verifier,
      answerShape: verdict("proof-reading", "Verifier proof reading verdict", { ran: ranProofs }),
      recordFields: [readingData.findings, readingData.ran],
      verdictToState,
    },
    {
      role: reviewer,
      answerShape: verdict("break-reading", "Reviewer break reading verdict", {
        testFindings: reviewerTests,
      }),
      recordFields: [readingData.findings, readingData.testFindings],
      verdictToState,
    },
  ],
});

export const READING_GUIDE: string =
  guide`A design reading has no head: read the design. A result reading reads the result at head. When previousHead is set, this is a later round: read the change from previousHead to head, the delta since the previous round's reading. A finding outside the delta is allowed. When previousHead is not set, read the whole result.`
    .template;

export const readingProtocol: AnyProtocol = Object.freeze({
  ...readingSteps,
  guide: READING_GUIDE,
});
