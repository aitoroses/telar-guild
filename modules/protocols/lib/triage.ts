import * as Schema from "effect/Schema";
import { PersonText, RecordedDecisionSchema } from "../../messages/index.ts";
import * as B from "./builder.ts";
import { compareBoolNeed } from "./compare.ts";
import {
  compileProtocolFieldTable,
  type CompiledProtocolFields,
  type ProtocolFieldTable,
} from "./field-table.ts";
import type { OutcomeConfigProjection } from "./guild.ts";
import { judgmentOpenDataMap } from "./judgment.ts";
import type { LowerSchemaOptions } from "./lower-schema.ts";
import { defineQuestion, oneLine, questionId, questionText, type Question } from "./question.ts";
import { guildRoleName } from "./roles.ts";
import type { EffectDecl, NeedDecl, ProtocolDecl, StepDecl } from "./types.ts";

const NE = Schema.NonEmptyString;
const THEN = "then" as const;

export type TriageOutcome = "light" | "full";

export const TRIAGE_QUESTION: Question<TriageOutcome, string> = defineQuestion({
  id: questionId("triage-judgment"),
  text: questionText("Should this order run as outcome-light or full outcome?"),
  input: NE,
  options: [
    { id: "light", description: oneLine("Run the light outcome without a separate design step") },
    { id: "full", description: oneLine("Run the full outcome with design, sizing, and review") },
  ],
  requiresEvidence: false,
});

export function compileTriageFields(
  proj: OutcomeConfigProjection,
  options?: LowerSchemaOptions,
): CompiledProtocolFields {
  const table: ProtocolFieldTable = Object.freeze({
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
    area: {
      owner: "engine",
      schema: NE,
      byField: { field: "project", values: proj.areaByProject },
      default: proj.defaultArea,
      allowFromParentEffect: false,
    },
    allowsLight: {
      owner: "engine",
      schema: Schema.Boolean,
      byField: { field: "project", values: proj.allowsLight },
      default: false,
      allowFromParentEffect: false,
    },
    allowsFull: {
      owner: "engine",
      schema: Schema.Boolean,
      byField: { field: "project", values: proj.allowsFull },
      default: true,
      allowFromParentEffect: false,
    },
  });
  return compileProtocolFieldTable(table, options);
}

const stp = (
  name: string,
  from: string,
  to: string,
  needs: readonly NeedDecl[] = [],
  then: readonly EffectDecl[] = [],
): StepDecl =>
  B.stepDecl({
    name: B.stepName(name),
    from: B.stateName(from),
    to: B.stateName(to),
    needs,
    [THEN]: then,
  });

const boolEq = (f: string, v: boolean): NeedDecl =>
  compareBoolNeed(B.fieldArg(f), "eq", B.literalArg(v));
const openOutcome = (protocol: ReturnType<typeof B.protocolName>): EffectDecl => ({
  kind: "open-child",
  protocol,
  forRole: guildRoleName("lead"),
  seatScopeFromField: "project",
  dataMap: {
    project: B.fieldArg("project"),
    title: B.fieldArg("title"),
    doneWhen: B.fieldArg("doneWhen"),
    subtraction: B.fieldArg("subtraction"),
    governingDecisions: B.fieldArg("governingDecisions"),
  },
});

export function triageProtocol(compiledFields: CompiledProtocolFields): ProtocolDecl {
  const s = B.stateName;
  const judgeProto = B.protocolName(TRIAGE_QUESTION.id);
  const [outcomeProto, lightProto, convProto] = [
    B.protocolName("outcome"),
    B.protocolName("outcome-light"),
    B.protocolName("conversation"),
  ];
  const settled = (st: string) =>
    B.childrenEndedInNeed({ protocol: judgeProto, state: s(st), allowEmpty: false });
  return B.protocolDecl({
    states: [
      s("ordered"),
      s("judging"),
      s("routing-light"),
      s("routing-full"),
      s("running"),
      s("closed"),
    ],
    start: s("ordered"),
    final: [s("closed")],
    data: B.schemaName("triage-data"),
    openData: B.schemaName("triage-open-data"),
    engineManagedFields: compiledFields.engineManagedFields,
    children: [judgeProto, lightProto, outcomeProto, convProto],
    steps: [
      stp(
        "start",
        "ordered",
        "judging",
        [],
        [
          {
            kind: "open-child",
            protocol: judgeProto,
            forRole: guildRoleName("reviewer"),
            dataMap: judgmentOpenDataMap(
              TRIAGE_QUESTION,
              B.fieldArg("title"),
              B.fieldArg("project"),
            ),
          },
        ],
      ),
      stp("settled-light", "judging", "routing-light", [settled("settled-light")]),
      stp("settled-full", "judging", "routing-full", [settled("settled-full")]),
      stp(
        "open-light",
        "routing-light",
        "running",
        [boolEq("allowsLight", true)],
        [openOutcome(lightProto)],
      ),
      stp(
        "fallback-full",
        "routing-light",
        "running",
        [boolEq("allowsLight", false), boolEq("allowsFull", true)],
        [openOutcome(outcomeProto)],
      ),
      stp(
        "open-full",
        "routing-full",
        "running",
        [boolEq("allowsFull", true)],
        [openOutcome(outcomeProto)],
      ),
      stp(
        "escalate-disallowed-full",
        "routing-full",
        "running",
        [boolEq("allowsFull", false), boolEq("allowsLight", true)],
        [
          {
            kind: "open-child",
            protocol: convProto,
            forRole: guildRoleName("chief-of-staff"),
            dataMap: {
              kind: B.literalArg("subject"),
              title: B.fieldArg("title"),
              doneWhen: B.fieldArg("doneWhen"),
              area: B.fieldArg("area"),
              escalationQuestion: B.literalArg(
                "Order triaged as full outcome for a project that only allows outcome-light",
              ),
              notes: B.literalArg([]),
            },
          },
        ],
      ),
      stp("finish", "running", "closed", [B.childrenEndedNeed({ allowEmpty: false })]),
    ],
  });
}
