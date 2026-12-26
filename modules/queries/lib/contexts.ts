import * as Schema from "effect/Schema";
import { defineView, type View, type ViewArg } from "telar/spec";
import { TRAIL_DIMENSION_CTES, compactSql, seatAsOf } from "./catalog.ts";
import { isoToEpochMsSql } from "./costs.ts";
import { DecisionEvidenceRefSchema, type DecisionEvidenceRef } from "./decisions.ts";

interface ContextRow {
  readonly case: string;
  readonly project: string;
  readonly repo: string | null;
  readonly title: string;
  readonly protocol: string;
  readonly state: string;
  readonly at: number;
  readonly elapsedMs: number | null;
  readonly reopens: number;
  readonly reviewRounds: number;
  readonly merged: { readonly commit: string; readonly fact: string } | null;
  readonly findings: readonly { readonly case: string; readonly title: string }[];
  readonly health: readonly {
    readonly fact: string;
    readonly ok: number;
    readonly readings: Readonly<Record<string, number>>;
  }[];
  readonly decisions: readonly {
    readonly key: string;
    readonly title: string;
    readonly disposition: "Accept" | "Decline" | "Defer";
    readonly reason: string;
  }[];
}

const verdict = Schema.Struct({
  case: Schema.NonEmptyString,
  reader: Schema.NonEmptyString,
  round: Schema.NonEmptyString,
  fact: Schema.NonEmptyString,
  verdict: Schema.Literals(["Ready", "Reopen"]),
});

interface RetroRow extends ContextRow {
  readonly openedSeq: number;
  readonly verdicts: readonly {
    readonly case: string;
    readonly reader: string;
    readonly round: string;
    readonly fact: string;
    readonly verdict: "Ready" | "Reopen";
  }[];
  readonly cancellation: {
    readonly fact: string;
    readonly reason: string;
    readonly withdrawal: { readonly fact: string; readonly role: string } | null;
    readonly pendingWait: {
      readonly fact: string;
      readonly role: string;
      readonly onParent: number;
      readonly untilCancellationMs: number | null;
    } | null;
  } | null;
  readonly targetOutcome: string | null;
  readonly targetWork: string | null;
  readonly summary: string | null;
  readonly conclusion: string | null;
  readonly report: {
    readonly basis: "interview" | "records" | "partial";
    readonly environment: string;
    readonly assignment: string;
    readonly project: string;
    readonly evidence: readonly DecisionEvidenceRef[];
  } | null;
  readonly consults: readonly string[];
  readonly escalations: readonly string[];
  readonly escalationClosures: readonly {
    readonly case: string;
    readonly fact: string;
    readonly reason: string;
    readonly untilCancellationMs: number | null;
  }[];
  readonly usd: number | null;
  readonly turns: readonly {
    readonly fact: string;
    readonly seat: string;
    readonly role: string | null;
    readonly profile: string | null;
    readonly session: string | null;
    readonly result: string | null;
    readonly usd: number | null;
    readonly input: number | null;
    readonly output: number | null;
    readonly cacheRead: number | null;
    readonly cacheWrite: number | null;
  }[];
}

const text = Schema.NonEmptyString;
const nullableText = Schema.NullOr(text);
const nullableNumber = Schema.NullOr(Schema.Number);
const references = Schema.fromJsonString(Schema.Array(text));
const context = {
  case: text,
  project: text,
  repo: nullableText,
  title: text,
  protocol: text,
  state: text,
  at: Schema.Int,
  elapsedMs: nullableNumber,
  reopens: Schema.Int,
  reviewRounds: Schema.Int,
  merged: Schema.NullOr(Schema.fromJsonString(Schema.Struct({ commit: text, fact: text }))),
  findings: Schema.fromJsonString(Schema.Array(Schema.Struct({ case: text, title: text }))),
  health: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        fact: text,
        ok: Schema.Int,
        readings: Schema.Record(Schema.String, Schema.Number),
      }),
    ),
  ),
  decisions: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        key: text,
        title: text,
        disposition: Schema.Literals(["Accept", "Decline", "Defer"]),
        reason: text,
      }),
    ),
  ),
};
const gardenRow = Schema.Struct(context);
const retroRow = Schema.Struct({
  ...context,
  openedSeq: Schema.Int,
  verdicts: Schema.fromJsonString(Schema.Array(verdict)),
  cancellation: Schema.NullOr(
    Schema.fromJsonString(
      Schema.Struct({
        fact: text,
        reason: Schema.String,
        withdrawal: Schema.NullOr(Schema.Struct({ fact: text, role: text })),
        pendingWait: Schema.NullOr(
          Schema.Struct({
            fact: text,
            role: text,
            onParent: Schema.Int,
            untilCancellationMs: nullableNumber,
          }),
        ),
      }),
    ),
  ),
  targetOutcome: nullableText,
  targetWork: nullableText,
  summary: nullableText,
  conclusion: nullableText,
  report: Schema.NullOr(
    Schema.fromJsonString(
      Schema.Struct({
        basis: Schema.Literals(["interview", "records", "partial"]),
        environment: text,
        assignment: text,
        project: text,
        evidence: Schema.Array(DecisionEvidenceRefSchema),
      }),
    ),
  ),
  consults: references,
  escalations: references,
  escalationClosures: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        case: text,
        fact: text,
        reason: Schema.String,
        untilCancellationMs: nullableNumber,
      }),
    ),
  ),
  usd: nullableNumber,
  turns: Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        fact: text,
        seat: text,
        role: nullableText,
        profile: nullableText,
        session: nullableText,
        result: nullableText,
        usd: nullableNumber,
        input: nullableNumber,
        output: nullableNumber,
        cacheRead: nullableNumber,
        cacheWrite: nullableNumber,
      }),
    ),
  ),
});

const project: ViewArg<string> = {
  schema: Schema.toStandardSchemaV1(text),
  description: "project id",
};

const columns = {
  case: "case",
  project: "enum",
  repo: "enum",
  title: "title",
  protocol: "enum",
  state: "state",
  at: "time",
  elapsedMs: "duration",
  reopens: "count",
  reviewRounds: "count",
  merged: "json",
  findings: "json",
  health: "json",
  decisions: "json",
} as const;

// A completed full retro has examined work up to its opening. Outcomes that close
// during analysis still belong to the next window, even on a tied engine clock.
const retroScope = `
  (c.id = :outcome OR (:outcome = 'all' AND closed.seq > COALESCE((
    SELECT MAX(start.seq) FROM cases prior
    JOIN facts start ON start.case_id = prior.id AND start.kind = 'case-opened'
    WHERE prior.protocol = 'retro' AND prior.phase = 'closed' AND prior.state = 'closed'
      AND json_extract(prior.data, '$.project') = :project
      AND COALESCE(json_extract(prior.data, '$.targetOutcome'), '') = ''
  ), 0)))`;

const gardenScope = `c.state IN ('released', 'closing', 'closed')`;

// Preserve the profile and session of each work fact, including a limited turn
// before failover. A case-bound seat owns its work. Shared seats can report a
// list of cases. Follow Telar’s legacy activity window and ancestor fallback
// when absent. Never sum cumulative readings or bill missing turns as zero.
// Compute the legacy time bounds once per turn and index activity by actor.
// Inlining a correlated window here repeats timestamp parsing for each fact.
export const workTargets = (since?: string): string => `
  reports AS MATERIALIZED (
    SELECT w.seq, w.id, json_extract(w.payload, '$.work_id') AS work_id, json_extract(w.payload, '$.seat_id') AS seat, s.role,
           json_extract(w.payload, '$.profile') AS profile,
           json_extract(w.payload, '$.session') AS session,
           json_extract(w.payload, '$.outcome') AS result,
           CASE WHEN json_extract(w.payload, '$.evidence.readingsScope') = 'turn'
                THEN json_extract(w.payload, '$.evidence.readings') END AS readings,
           json_extract(w.payload, '$.started_at') AS started, json_extract(w.payload, '$.ended_at') AS ended,
           s.key_kind, s.seat_key, json_extract(w.payload, '$.cases') AS served
    FROM facts w LEFT JOIN seats s ON ${seatAsOf("s", "json_extract(w.payload, '$.seat_id')", "w.seq")}
    WHERE w.kind = 'work-recorded'${since ? ` AND w.seq>=${since}` : ""}
  ),
  legacy AS MATERIALIZED (
    SELECT r.seq, ${isoToEpochMsSql("r.started")} AS since_ms, ${isoToEpochMsSql("r.ended")} + 60000 AS until_ms
    FROM reports r WHERE key_kind IS NOT 'case' AND COALESCE(json_array_length(served),0)=0
  ),
  activity AS MATERIALIZED (
    SELECT case_id, at_ms, CASE
      WHEN kind = 'case-opened' THEN source
      WHEN kind = 'message-recorded' THEN json_extract(payload,'$.origin.from_seat')
      WHEN kind IN ('case-wait-recorded','case-withdrawn') THEN json_extract(payload,'$.by_seat')
      ELSE json_extract(payload,'$.seat_id') END AS actor
    FROM facts WHERE kind IN ('case-opened','message-recorded','case-wait-recorded','case-withdrawn','answer-recorded','message-read','message-acked')
    UNION ALL SELECT case_id, at_ms, ref FROM facts WHERE kind='case-opened'
  ),
  work AS MATERIALIZED (
    SELECT r.*,
           CASE WHEN key_kind = 'case' THEN json_array(seat_key)
                WHEN json_array_length(served) > 0 THEN served
                ELSE COALESCE((
                  SELECT json_group_array(DISTINCT a.case_id) FROM activity a
                  WHERE a.actor = r.seat AND a.at_ms BETWEEN l.since_ms AND l.until_ms
                  HAVING COUNT(*) > 0
                ), CASE WHEN key_kind = 'ancestor' THEN json_array(seat_key) END)
           END AS targets
    FROM reports r LEFT JOIN legacy l ON l.seq = r.seq
  ),
`;
export const attributedWork: string = `${workTargets()}  attributed AS (
    SELECT w.*, co.outcome_id, COUNT(*) * 1.0 / json_array_length(w.targets) AS share
    FROM work w JOIN json_each(w.targets) target
    JOIN case_outcome co ON co.case_id = target.value
    GROUP BY w.seq, co.outcome_id
  ),
`;
const work = `${attributedWork}
  spend AS (
    SELECT outcome_id, CASE WHEN COUNT(json_extract(readings, '$.usd')) = COUNT(*)
                            THEN SUM(share * json_extract(readings, '$.usd')) END AS usd,
           json_group_array(json_object(
             'fact', id, 'seat', seat, 'role', role,
             'profile', CASE WHEN profile GLOB '[a-zA-Z0-9]*' AND profile NOT GLOB '*[^a-zA-Z0-9_@./-]*'
                                  AND profile NOT GLOB '*..*' AND (instr(profile, '/') = 0 OR profile GLOB '*@?*')
                             THEN profile END,
             'session', CASE WHEN session NOT GLOB '*[^a-zA-Z0-9_.-]*' THEN session END,
             'result', result, 'usd', share * json_extract(readings, '$.usd'),
             'input', share * json_extract(readings, '$."tokens.input"'),
             'output', share * json_extract(readings, '$."tokens.output"'),
             'cacheRead', share * json_extract(readings, '$."tokens.cacheRead"'),
             'cacheWrite', share * json_extract(readings, '$."tokens.cacheWrite"')
           ) ORDER BY seq) AS turns
    FROM attributed GROUP BY outcome_id
  ),`;

// Pending reports are visible only when the caller names the Retro itself.
const pendingReport = `c.id = :outcome AND c.phase = 'open'
  AND (c.state = 'reporting' OR c.state GLOB 'triaging-*')`;

const retroColumns = `,
  c.seq AS openedSeq,
  c.withdrawal AS cancellation,
  (SELECT json_group_array(json_object(
      'case', r.id, 'reader', json_extract(r.data,'$.reader'), 'round', json_extract(r.data,'$.round'),
      'fact', f.id, 'verdict', json_extract(f.payload,'$.payload._tag')) ORDER BY f.seq)
    FROM cases r CROSS JOIN facts f ON f.seq=(
      SELECT MAX(a.seq) FROM facts a WHERE a.case_id=r.id AND +a.kind='answer-recorded'
        AND json_extract(a.payload,'$.payload._tag') IN ('Ready','Reopen'))
    WHERE r.parent=c.id AND r.protocol='reading' AND r.state IN ('ready','reopen')
      AND lower(json_extract(f.payload,'$.payload._tag'))=r.state) AS verdicts,
  CASE WHEN c.protocol='retro' THEN NULLIF(json_extract(c.data,'$.targetOutcome'),'') END AS targetOutcome,
  CASE WHEN c.protocol='retro' THEN json_extract(c.data,'$.targetWork') END AS targetWork,
  CASE WHEN c.protocol='retro' THEN json_extract(c.data,'$.summary') END AS summary,
  CASE WHEN c.protocol='retro' AND c.state='closed' THEN json_extract(c.data,'$.conclusion') END AS conclusion,
  CASE WHEN c.protocol='retro' AND (c.state='closed' OR (${pendingReport})) THEN (
    SELECT json_extract(f.payload,'$.payload.report') FROM facts f
    WHERE f.case_id=c.id AND +f.kind='answer-recorded'
      AND json_extract(f.payload,'$.payload._tag') IN ('Submit','Clean')
    ORDER BY f.seq DESC LIMIT 1
  ) END AS report,
  (SELECT json_group_array(co.case_id ORDER BY co.case_id) FROM case_outcome co
    JOIN case_own child ON child.case_id = co.case_id WHERE co.outcome_id = c.id AND child.protocol = 'consult') AS consults,
  (SELECT json_group_array(co.case_id ORDER BY co.case_id) FROM case_outcome co
    JOIN case_own child ON child.case_id = co.case_id WHERE co.outcome_id = c.id AND child.protocol = 'escalation') AS escalations,
  (SELECT json_group_array(json_object(
      'case', e.id, 'fact', f.id, 'reason', json_extract(f.payload,'$.payload.reason'),
      'untilCancellationMs', CASE WHEN c.withdrawal IS NOT NULL AND f.seq < c.closed_seq
        AND f.at_ms <= c.closed_at THEN c.closed_at - f.at_ms END) ORDER BY f.seq)
    FROM case_outcome co JOIN cases e ON e.id=co.case_id
    CROSS JOIN facts f ON f.seq=(
      SELECT MAX(a.seq) FROM facts a WHERE a.case_id=e.id AND +a.kind='answer-recorded')
    WHERE co.outcome_id=c.id AND e.protocol='escalation' AND e.phase='closed' AND e.state='closed'
      AND json_extract(e.data,'$.project')=c.project
      AND json_extract(f.payload,'$.payload._tag')='CloseRequest'
      AND json_type(f.payload,'$.payload.reason')='text') AS escalationClosures,
  spend.usd, COALESCE(spend.turns, '[]') AS turns`;

// A withdrawal keeps its last workflow state. Join its terminal fact only for
// an explicit Retro target, so it cannot advance the project window.
const contextSql = (protocol: "retro" | "garden"): string =>
  compactSql(`
WITH RECURSIVE ${TRAIL_DIMENSION_CTES},
${protocol === "retro" ? work : ""}
scope AS MATERIALIZED (
  SELECT c.*, cd.project, cd.repo, opened.seq, opened.at_ms, closed.at_ms AS closed_at, closed.seq AS closed_seq
    ${
      protocol === "retro"
        ? `, CASE WHEN closed.kind='case-cancelled' THEN
      json_object('fact', closed.id, 'reason', json_extract(closed.payload, '$.reason'),
        'withdrawal', json((SELECT json_object('fact', w.id, 'role', json_extract(w.payload,'$.by_role'))
          FROM facts w WHERE w.case_id=c.id AND +w.kind='case-withdrawn'
            AND w.batch_id=closed.batch_id AND w.seq<closed.seq)),
        'pendingWait', json((SELECT json_object('fact', w.id, 'role', json_extract(w.payload,'$.by_role'),
            'untilCancellationMs', CASE WHEN w.at_ms <= closed.at_ms THEN closed.at_ms - w.at_ms END,
            'onParent', EXISTS (SELECT 1 FROM json_each(w.payload,'$.targets') t
              WHERE json_extract(t.value,'$.kind')='case' AND json_extract(t.value,'$.case_id')=c.parent))
          FROM facts w WHERE w.kind='case-wait-recorded' AND w.seq=(
            SELECT MAX(a.seq) FROM facts a WHERE a.case_id=c.id AND a.seq<closed.seq
              AND +a.kind IN ('case-wait-recorded','case-wait-cleared')))))
        END AS withdrawal`
        : ""
    }
  FROM cases c JOIN case_dims cd ON cd.case_id = c.id
  CROSS JOIN facts opened ON opened.case_id = c.id AND +opened.kind = 'case-opened'
  LEFT JOIN facts closed ON closed.case_id = c.id AND +closed.kind = ${
    protocol === "retro"
      ? "CASE WHEN c.id = :outcome AND c.phase = 'cancelled' THEN 'case-cancelled' ELSE 'case-closed' END"
      : "'case-closed'"
  }
  WHERE cd.project = :project ${protocol === "garden" ? "AND cd.repo = :repo" : ""}
    AND ((c.protocol = 'outcome' AND ${protocol === "retro" ? retroScope : gardenScope})
      OR (c.protocol = '${protocol}' AND (c.phase = 'closed' OR json_array_length(c.data, '$.decisions') > 0
        ${protocol === "retro" ? `OR (${pendingReport})` : ""})))
)
SELECT c.id AS "case", c.project, c.repo, COALESCE(json_extract(c.data, '$.title'), c.protocol) AS title,
       c.protocol, c.state, COALESCE(c.closed_at, c.at_ms) AS at, c.closed_at - c.at_ms AS elapsedMs,
       (SELECT COUNT(*) FROM facts f WHERE f.case_id = c.id AND +f.kind = 'step-taken'
          AND json_extract(f.payload, '$.from') = 'reading'
          AND json_extract(f.payload, '$.to') IN ('building', 'reopening', 'designing')) AS reopens,
       (SELECT COUNT(DISTINCT json_extract(r.data, '$.round')) FROM cases r
          WHERE r.protocol = 'reading' AND r.parent = c.id) AS reviewRounds,
       CASE WHEN c.protocol='outcome' THEN (
         SELECT json_object('commit', json_extract(r.value,'$.id'), 'fact', h.id)
         FROM facts h CROSS JOIN json_each(h.payload,'$.evidence.refs') r
         WHERE h.case_id=c.id AND +h.kind='check-observed'
           AND json_extract(h.payload,'$.check')='github.merged' AND json_extract(h.payload,'$.ok')=1
           AND json_extract(h.payload,'$.args.repo')=c.repo
           AND json_extract(h.payload,'$.args.head')=json_extract(c.data,'$.head')
           AND json_extract(r.value,'$.kind')='commit'
         GROUP BY h.seq HAVING COUNT(*)=1 AND length(json_extract(r.value,'$.id'))=40
           AND json_extract(r.value,'$.id') NOT GLOB '*[^a-f0-9]*'
         ORDER BY h.seq DESC LIMIT 1
       ) END AS merged,
       (SELECT json_group_array(json_object('case', r.id, 'title', json_extract(f.value, '$.title')) ORDER BY r.id, f.key)
          FROM cases r JOIN json_each(r.data, '$.findings') f
          WHERE r.parent = c.id AND r.protocol = 'reading') AS findings,
       (SELECT json_group_array(json_object('fact', h.id, 'ok', json_extract(h.payload, '$.ok'),
                 'readings', json_extract(h.payload, '$.evidence.readings')) ORDER BY h.seq)
          FROM facts h WHERE h.case_id = c.id AND +h.kind = 'check-observed'
          AND json_extract(h.payload, '$.check') = 'health.no-regression'
          AND json_extract(h.payload, '$.args.repo') = c.repo
          AND json_type(h.payload, '$.evidence.readings') = 'object') AS health,
       (SELECT json_group_array(json_object('key', json_extract(p.value, '$.key'),
                 'title', json_extract(p.value, '$.title'), 'disposition', json_extract(d.value, '$.disposition'),
                 'reason', json_extract(d.value, '$.reason')) ORDER BY d.key)
          FROM json_each(c.data, '$.decisions') d JOIN json_each(c.data, '$.proposals') p
          ON json_extract(d.value, '$.proposal') = json_extract(p.value, '$.fact')) AS decisions
       ${protocol === "retro" ? retroColumns : ""}
FROM scope c ${protocol === "retro" ? "LEFT JOIN spend ON spend.outcome_id = c.id" : ""}
ORDER BY ${protocol === "retro" ? "(c.id = :outcome) DESC," : ""} COALESCE(c.closed_seq, c.seq) DESC
`);

export const retroWindow: View<
  RetroRow,
  { readonly project: ViewArg<string>; readonly outcome: ViewArg<string> }
> = defineView({
  name: "retro-window",
  summary: "Project window, a specific outcome or a named Retro report, with prior decisions",
  args: {
    project,
    outcome: {
      schema: Schema.toStandardSchemaV1(text),
      description: "outcome id, Retro run id for its report, or all for the project window",
    },
  },
  sql: contextSql("retro"),
  row: Schema.toStandardSchemaV1(retroRow),
  columns: {
    ...columns,
    openedSeq: "count",
    cancellation: "json",
    verdicts: "json",
    targetOutcome: "case",
    targetWork: "fact",
    summary: "text",
    conclusion: "text",
    report: "json",
    consults: "json",
    escalations: "json",
    escalationClosures: "json",
    usd: "money",
    turns: "json",
  },
  show: ["case", "title", "reopens", "usd"],
  match: ["title"],
  empty: "no visible outcomes or retro decisions in scope",
  examples: [
    "telar query retro-window alpha all --limit 0 --json",
    "telar query retro-window alpha c-000001 --json",
  ],
});

export const gardenContext: View<
  ContextRow,
  { readonly project: ViewArg<string>; readonly repo: ViewArg<string> }
> = defineView({
  name: "garden-context",
  summary:
    "Recent outcomes, review findings, health readings and prior garden decisions for a repository",
  args: {
    project,
    repo: { schema: Schema.toStandardSchemaV1(text), description: "repository id" },
  },
  sql: contextSql("garden"),
  row: Schema.toStandardSchemaV1(gardenRow),
  columns,
  show: ["case", "title", "state", "reopens"],
  match: ["title"],
  limit: 50,
  empty: "no visible outcomes or garden decisions for this repository",
  examples: ["telar query garden-context alpha alpha-svc --json"],
});
