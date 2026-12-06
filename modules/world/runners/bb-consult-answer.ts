import * as Schema from "effect/Schema";
import { defineQuery, type Query, type QueryArg } from "telar/spec";

const NE = Schema.NonEmptyString;

const ConsultQuestionAnswerSchema: Schema.Struct<{
  readonly questionId: typeof Schema.NonEmptyString;
  readonly choice: Schema.optionalKey<Schema.$Array<typeof Schema.NonEmptyString>>;
  readonly text: Schema.optionalKey<typeof Schema.NonEmptyString>;
}> = Schema.Struct({
  questionId: NE,
  choice: Schema.optionalKey(Schema.Array(NE)),
  text: Schema.optionalKey(NE),
});

export const ConsultAnswerRowSchema: Schema.Struct<{
  readonly case: typeof Schema.NonEmptyString;
  readonly answers: Schema.fromJsonString<Schema.$Array<typeof ConsultQuestionAnswerSchema>>;
}> = Schema.Struct({
  case: NE,
  answers: Schema.fromJsonString(Schema.Array(ConsultQuestionAnswerSchema)),
});
export type ConsultAnswerRow = typeof ConsultAnswerRowSchema.Type;

// The answered consult of one relayed dialog, for its runner to put back into the dialog. A
// dialog is relayed once, so at most one consult carries its interaction; the newest wins. It
// lives beside the runner that reads it, because world sits below queries (lint/module-seams).
const SQL = `
SELECT id AS "case", json(json_extract(data, '$.answers')) AS answers
FROM cases
WHERE protocol = 'consult' AND state = 'answered'
  AND json_extract(data, '$.interaction') = :interaction
ORDER BY id DESC
LIMIT 1
`;

const interaction: QueryArg<string> = {
  schema: Schema.toStandardSchemaV1(NE),
  description: "a provider dialog id, such as pint_648tcyukyc",
};

export const consultAnswer: Query<ConsultAnswerRow, { readonly interaction: QueryArg<string> }> =
  defineQuery({
    name: "consult-answer",
    args: { interaction },
    row: Schema.toStandardSchemaV1(ConsultAnswerRowSchema),
    sql: SQL,
  });
