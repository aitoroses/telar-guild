import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { compactSql } from "./catalog.ts";

interface ProjectDesign {
  readonly ts: number;
  readonly case: string;
  readonly title: string;
  readonly repo: string | null;
  readonly head: string;
  readonly specRef: string | null;
  readonly summary: string;
  readonly invariants: readonly string[];
}

const design: Schema.Decoder<ProjectDesign> = Schema.Struct({
  ts: Schema.Int,
  case: Schema.NonEmptyString,
  title: Schema.String,
  repo: Schema.NullOr(Schema.String),
  head: Schema.NonEmptyString,
  specRef: Schema.NullOr(Schema.String),
  summary: Schema.NonEmptyString,
  invariants: Schema.fromJsonString(Schema.Array(Schema.String)),
});

// The closed case holds the final design after any redesign. Its head identifies
// the submitted result. A later delivery may already have replaced that contract.
export const projectDesigns: View<ProjectDesign, { readonly project: ViewArg<string> }> =
  defineView({
    name: "project-designs",
    summary: "Final designs of visible closed builds in one project, newest first",
    args: {
      project: {
        schema: Schema.toStandardSchemaV1(Schema.NonEmptyString),
        description: "project id",
      },
    },
    sql: compactSql(`
    SELECT f.at_ms AS ts, c.id AS "case", json_extract(c.data, '$.title') AS title,
           NULLIF(json_extract(c.data, '$.repo'), '') AS repo,
           json_extract(c.data, '$.head') AS head,
           NULLIF(json_extract(c.data, '$.specRef'), '') AS specRef,
           json_extract(c.data, '$.summary') AS summary,
           COALESCE(json_extract(c.data, '$.invariants'), '[]') AS invariants
    FROM facts f JOIN cases c ON c.id = f.case_id
    WHERE f.kind = 'case-closed' AND c.protocol = 'outcome'
      AND c.phase = 'closed' AND c.state = 'closed'
      AND json_extract(c.data, '$.project') = :project
      AND json_extract(c.data, '$.resultKind') = 'built'
      AND length(json_extract(c.data, '$.head')) > 0
      AND length(json_extract(c.data, '$.summary')) > 0
    ORDER BY f.seq DESC
  `),
    row: Schema.toStandardSchemaV1(design),
    columns: {
      ts: "time",
      case: "case",
      title: "title",
      repo: "text",
      head: "text",
      specRef: "text",
      summary: "text",
      invariants: "json",
    },
    show: ["case", "title", "summary"],
    match: ["title", "summary", "specRef", "repo"],
    limit: 3,
    empty: "No matching closed builds visible in this project",
    examples: ["telar query project-designs alpha --match identity --json"],
  });
