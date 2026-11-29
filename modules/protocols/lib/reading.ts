import {
  answer,
  check,
  contract,
  engine,
  fields,
  fromAnswer,
  protocol,
  role,
  roleView,
  set,
  step,
  t,
  type AnyContract,
  type AnyRole,
  type Effect,
} from "telar/spec";
import type * as Schema from "effect/Schema";
import {
  BreakReadingSchema,
  EngineeringText,
  FindingSchema,
  Head,
  ProofReadingSchema,
  ProofWrittenSchema,
  ShapeReadingSchema,
  StdTypedRefSchema,
  TestFindingSchema,
} from "../../messages/index.ts";
import type { CaseHeadField } from "./field-table.ts";
import { schemaName } from "./builder.ts";
import { effectType } from "./lower-schema.ts";
import { compileProtocolFragment } from "./telar-spec-fragment.ts";
import type { TelarSpecV1 } from "./types.ts";

const nonEmpty = t.string({ nonEmpty: true });
const architect = role("architect", { view: "blind" });
const verifier = role("verifier", { view: "blind" });
const reviewer = role("reviewer", { view: "blind" });

const compareReader = check("guild.compare-string", {
  input: contract("compare-string-args", {
    left: nonEmpty,
    op: t.enum(["eq", "ne"]),
    right: nonEmpty,
  }),
  evaluator: "telar.std/compare/1",
});

const typedRef = contract("typed-ref", effectType(StdTypedRefSchema));
const refs = new Map<Schema.Top, ReturnType<typeof schemaName>>([
  [StdTypedRefSchema, schemaName(typedRef.name)],
  [FindingSchema, schemaName("finding")],
  [TestFindingSchema, schemaName("test-finding")],
]);
const finding = contract("finding", effectType(FindingSchema, { refs }));
const testFinding = contract("test-finding", effectType(TestFindingSchema, { refs }));

const proofData = fields({
  project: nonEmpty,
  title: nonEmpty,
  doneWhen: nonEmpty,
  subtraction: effectType(EngineeringText),
  scenarios: engine(t.optional(t.array(typedRef, { nonEmpty: true }))),
});

const proof = protocol("proof", {
  states: ["writing", "written"],
  start: "writing",
  final: ["written"],
  data: proofData,
  roleViews: [roleView(architect, "blind"), roleView(verifier, "blind")],
  steps: [
    step("write-proof", {
      from: "writing",
      to: "written",
      needs: [
        answer(verifier, contract("proof-written", effectType(ProofWrittenSchema, { refs }))),
      ],
      then: [set(proofData.scenarios, fromAnswer("scenarios"))],
    }),
  ],
});

const readingData = fields({
  reader: t.enum(["architect", "verifier", "reviewer"]),
  round: nonEmpty,
  head: t.optional(effectType(Head)),
  findings: engine(t.array(finding), { default: [] }),
  ran: engine(t.optional(t.array(typedRef, { nonEmpty: true }))),
  testFindings: engine(t.optional(t.array(testFinding))),
});

export const READING_HEAD_FIELD: CaseHeadField = { field: readingData.head.name, required: false };

function read<R extends string>(
  reader: AnyRole & { readonly name: R },
  shape: AnyContract,
  extra: readonly Effect[] = [],
) {
  const assigned = `reading-${reader.name}` as const;
  const findings = [set(readingData.findings, fromAnswer("findings")), ...extra];
  return [
    step(`assign-${reader.name}`, {
      from: "opening",
      to: assigned,
      needs: [compareReader({ left: readingData.reader, op: "eq", right: reader.name })],
    }),
    step(`${reader.name}-ready`, {
      from: assigned,
      to: "ready",
      needs: [answer(reader, shape, ["Ready"])],
      then: findings,
    }),
    step(`${reader.name}-reopen`, {
      from: assigned,
      to: "reopen",
      needs: [answer(reader, shape, ["Reopen"])],
      then: findings,
    }),
  ] as const;
}

const reading = protocol("reading", {
  states: [
    "opening",
    "ready",
    "reopen",
    "reading-architect",
    "reading-verifier",
    "reading-reviewer",
  ],
  start: "opening",
  final: ["ready", "reopen"],
  data: readingData,
  roleViews: [
    roleView(architect, "blind"),
    roleView(verifier, "blind"),
    roleView(reviewer, "blind"),
  ],
  steps: [
    ...read(architect, contract("shape-reading", effectType(ShapeReadingSchema, { refs }))),
    ...read(verifier, contract("proof-reading", effectType(ProofReadingSchema, { refs })), [
      set(readingData.ran, fromAnswer("ran")),
    ]),
    ...read(reviewer, contract("break-reading", effectType(BreakReadingSchema, { refs })), [
      set(readingData.testFindings, fromAnswer("testFindings")),
    ]),
  ],
});

export function compileReadingAndProof(): Pick<TelarSpecV1, "protocols" | "schemas" | "checks"> {
  return compileProtocolFragment(reading, ["architect", "verifier", "reviewer"], [reading, proof]);
}
