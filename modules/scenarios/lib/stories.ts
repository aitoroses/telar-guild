import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const SCENARIO_ID_RE = /^[a-z0-9][a-z0-9/_.-]*$/;
const STORY_ID_RE = /^story-(?:[1-9]|[1-5][0-9]|6[0-4])$/;

export const ScenarioId: Schema.brand<Schema.String, "ScenarioId"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(SCENARIO_ID_RE)),
  Schema.brand("ScenarioId"),
);
export type ScenarioId = typeof ScenarioId.Type;

export const StoryId: Schema.brand<Schema.String, "StoryId"> = Schema.String.pipe(
  Schema.check(Schema.isPattern(STORY_ID_RE)),
  Schema.brand("StoryId"),
);
export type StoryId = typeof StoryId.Type;

export const scenarioId: (v: string) => ScenarioId = Schema.decodeUnknownSync(ScenarioId);
export const storyId: (v: string) => StoryId = Schema.decodeUnknownSync(StoryId);

export const StoryGroupSchema: Schema.Literals<
  readonly [
    "working-with-the-system",
    "delivering-software",
    "health-and-garden",
    "judgment-and-automation",
    "messages",
    "seating-accounts-and-projects",
    "data-desk-and-maintainer",
  ]
> = Schema.Literals([
  "working-with-the-system",
  "delivering-software",
  "health-and-garden",
  "judgment-and-automation",
  "messages",
  "seating-accounts-and-projects",
  "data-desk-and-maintainer",
]);
export type StoryGroup = typeof StoryGroupSchema.Type;

export const MilestoneSchema: Schema.Literals<readonly ["A", "B", "C", "D"]> = Schema.Literals([
  "A",
  "B",
  "C",
  "D",
]);
export type Milestone = typeof MilestoneSchema.Type;

export const StoryEntrySchema: Schema.Struct<{
  readonly id: typeof StoryId;
  readonly group: typeof StoryGroupSchema;
  readonly title: typeof Schema.NonEmptyString;
  readonly milestone: typeof MilestoneSchema;
  readonly requiredQueryProofs: Schema.optionalKey<
    Schema.NonEmptyArray<typeof Schema.NonEmptyString>
  >;
}> = Schema.Struct({
  id: StoryId,
  group: StoryGroupSchema,
  title: Schema.NonEmptyString,
  milestone: MilestoneSchema,
  requiredQueryProofs: Schema.optionalKey(Schema.NonEmptyArray(Schema.NonEmptyString)),
});
export type StoryEntry = typeof StoryEntrySchema.Type;

const MILESTONE_ORDER: Readonly<Record<Milestone, number>> = { A: 0, B: 1, C: 2, D: 3 };

function groupStories(
  group: StoryGroup,
  rows: readonly (readonly [number, Milestone, string, (readonly [string, ...string[]])?])[],
): readonly StoryEntry[] {
  return rows.map(([num, milestone, title, requiredQueryProofs]) => ({
    id: storyId(`story-${num}`),
    group,
    milestone,
    title,
    ...(requiredQueryProofs !== undefined ? { requiredQueryProofs } : {}),
  }));
}

export const STORY_INVENTORY: readonly StoryEntry[] = [
  ...groupStories("working-with-the-system", [
    [1, "A", "Conversation context and done-when"],
    [2, "A", "Chief of staff records what it understood"],
    [3, "A", "Conversation decisions reach project lead with no relay"],
    [4, "A", "Questions reach the User only through a conversation"],
    [5, "A", "Conversation refuses to close while outcomes are open"],
    [6, "A", "Rituals form a series of linked cases"],
    [7, "A", "Chief of staff decides when away except reserved classes"],
    [8, "B", "Every text a person reads is a Brief"],
    [9, "B", "IDs appear only as titled links"],
    [10, "C", "Notifications go out only for what blocks"],
    [11, "D", "Approve a merge or answer a question from the desk"],
  ]),
  ...groupStories("delivering-software", [
    [12, "B", "Outcome runs from designing through seen and closing"],
    [13, "B", "Verifier writes proof from the order, not the code"],
    [14, "B", "Three blind readings judge each outcome"],
    [15, "B", "At most two reopen rounds before conversation escalation"],
    [16, "B", "Changes above 1,000 lines trigger a split judgment"],
    [17, "B", "Merges require green CI and readings on the same head"],
    [18, "B", "Seen in production via production check or judgment with evidence"],
    [19, "B", "Outcome refuses to close if an ideal measure regressed"],
    [20, "C", "Cross-repo work uses one parent outcome with ordered child merges"],
    [
      21,
      "B",
      "2026-11-29. Today outcome is the only order protocol, so orders open it directly. " +
        "Triage returns when a project declares a second order protocol (D42). " +
        "Every outcome gets design review (C3, ADR 0059). " +
        "A change that adds or changes no boundary, state, or contract gets a reviewer-only result reading (gA-0009).",
    ],
    [22, "B", "Orders ask what a change prunes with the same weight as additions"],
    [23, "B", "Reviewer flags duplicate or design-forbidden tests"],
  ]),
  ...groupStories("health-and-garden", [
    [24, "C", "Each repo keeps its ideal with one check per measurable sentence"],
    [25, "C", "Small health round after each closed outcome and full weekly"],
    [26, "C", "Growth, pruning, structure, and navigation measured with targets"],
    [27, "C", "Measures taken by programs or agents returning evidenced numbers"],
    [28, "C", "Gardening proposals ranked by judgment as bounded lead debts"],
    [29, "C", "Fresh reader periodically scores codebase navigability"],
    [30, "C", "Build, lint, typecheck, test, and CI durations measured with targets"],
    [31, "C", "Lead accepts or declines each gardening proposal with a reason"],
  ]),
  ...groupStories("judgment-and-automation", [
    [32, "B", "Closed questions with option descriptions as versioned templates"],
    [33, "B", "Seat ladder per question climbs from cheap to strong to person"],
    [34, "B", "Programmable ladder policies replace the default ladder"],
    [
      35,
      "B",
      "Question accuracy measured against later corrections with alerts",
      ["judgment-accuracy"],
    ],
    [36, "B", "Custom answer kinds authored in user land"],
    [37, "C", "Reactions start, classify, and route cases with dedupe and bound"],
    [38, "C", "Sources turn external events into typed facts at the boundary"],
    [39, "B", "Programmable hook enforces per-project data policy before sending"],
  ]),
  ...groupStories("messages", [
    [40, "B", "Agent instructions generated from the owed answer schema"],
    [41, "B", "Agents draft, check with field-by-field fixes, and submit answers"],
    [42, "B", "Every Brief passes a clarity judgment before reaching the User"],
    [43, "B", "Each message kind declares its ack, deadline, and miss policy"],
    [
      44,
      "B",
      "Time to read and time to ack measured per runtime, model, account",
      ["ack-measures"],
    ],
  ]),
  ...groupStories("seating-accounts-and-projects", [
    [45, "C", "Seating maps roles to models and effort separate from rules"],
    [46, "C", "Account pools with caps leased and moved by the priority role"],
    [47, "C", "Seats keep identity and debts across account or thread moves"],
    [48, "A", "Project configuration with N repos, ideals, recipes, CI, prod check"],
    [49, "A", "Project kinds compose as presets with explicit overrides"],
    [50, "A", "Absent repo measures report as n/a, never zero"],
    [51, "A", "Areas group projects in configuration and clients without extra roles"],
  ]),
  ...groupStories("data-desk-and-maintainer", [
    [52, "C", "Every fact and measure carries source, external ref, and method"],
    [53, "C", "External tables joined on demand rather than copied"],
    [54, "C", "Named versioned SQL queries typed by Effect Schemas"],
    [55, "C", "Vital signs for works, converges, arrives, and costs little"],
    [56, "C", "Alerts open one owned case at a time from query conditions"],
    [57, "D", "Desk home answers what needs me, flowing, wrong, expensive on one screen"],
    [58, "D", "Same panels render in bb, web, terminal, and mobile clients"],
    [59, "D", "Panels run TSX against closed pieces in sandbox with seat view"],
    [60, "D", "Clients theme, override, or add pieces with basic fallbacks"],
    [61, "D", "Panel actions only answer debts or open cases with schema forms"],
    [62, "D", "User reopens, declines, and overrides recorded as classified corrections"],
    [63, "D", "Maintainer round measures, tries candidate by replay, adopts, prunes"],
    [64, "D", "Maintainer adopts non-reserved improvements alone and reports after"],
  ]),
];

export const PartitionSchema: Schema.Literals<readonly ["core", "config"]> = Schema.Literals([
  "core",
  "config",
]);
export type Partition = typeof PartitionSchema.Type;

const ScenarioConfigHeaderSchema: Schema.Union<
  readonly [
    typeof Schema.NonEmptyString,
    Schema.$Record<typeof Schema.String, typeof Schema.Unknown>,
  ]
> = Schema.Union([Schema.NonEmptyString, Schema.Record(Schema.String, Schema.Unknown)]);

export const ScenarioStoryHeaderSchema: Schema.Struct<{
  readonly id: typeof ScenarioId;
  readonly stories: Schema.optionalKey<Schema.$Array<typeof StoryId>>;
  readonly config: Schema.optionalKey<typeof ScenarioConfigHeaderSchema>;
}> = Schema.Struct({
  id: ScenarioId,
  stories: Schema.optionalKey(Schema.Array(StoryId)),
  config: Schema.optionalKey(ScenarioConfigHeaderSchema),
});
export type ScenarioStoryHeader = typeof ScenarioStoryHeaderSchema.Type;

export const PassedScenarioRunRecordSchema: Schema.Struct<{
  readonly status: Schema.Literal<"passed">;
  readonly id: typeof ScenarioId;
  readonly partition: typeof PartitionSchema;
  readonly stories: Schema.$Array<typeof StoryId>;
  readonly queryProofs: Schema.optionalKey<Schema.$Array<typeof Schema.NonEmptyString>>;
}> = Schema.Struct({
  status: Schema.Literal("passed"),
  id: ScenarioId,
  partition: PartitionSchema,
  stories: Schema.Array(StoryId),
  queryProofs: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});

export const FailedScenarioRunRecordSchema: Schema.Struct<{
  readonly status: Schema.Literal<"failed">;
  readonly id: typeof ScenarioId;
  readonly partition: typeof PartitionSchema;
  readonly exitCode: typeof Schema.Int;
  readonly queryProof: Schema.optionalKey<typeof Schema.NonEmptyString>;
}> = Schema.Struct({
  status: Schema.Literal("failed"),
  id: ScenarioId,
  partition: PartitionSchema,
  exitCode: Schema.Int,
  queryProof: Schema.optionalKey(Schema.NonEmptyString),
});

export const UnsupportedScenarioRunRecordSchema: Schema.Struct<{
  readonly status: Schema.Literal<"unsupported">;
  readonly id: typeof ScenarioId;
  readonly partition: typeof PartitionSchema;
  readonly exitCode: typeof Schema.Int;
}> = Schema.Struct({
  status: Schema.Literal("unsupported"),
  id: ScenarioId,
  partition: PartitionSchema,
  exitCode: Schema.Int,
});

export const ScenarioRunRecordSchema: Schema.Union<
  readonly [
    typeof PassedScenarioRunRecordSchema,
    typeof FailedScenarioRunRecordSchema,
    typeof UnsupportedScenarioRunRecordSchema,
  ]
> = Schema.Union([
  PassedScenarioRunRecordSchema,
  FailedScenarioRunRecordSchema,
  UnsupportedScenarioRunRecordSchema,
]);
export type ScenarioRunRecord = typeof ScenarioRunRecordSchema.Type;

export const RunReportSchema: Schema.Struct<{
  readonly format: Schema.Literal<"telar-guild.run-report/1">;
  readonly runs: Schema.$Array<typeof ScenarioRunRecordSchema>;
}> = Schema.Struct({
  format: Schema.Literal("telar-guild.run-report/1"),
  runs: Schema.Array(ScenarioRunRecordSchema),
});
export type RunReport = typeof RunReportSchema.Type;

const decodeStoryHeader = Schema.decodeUnknownResult(ScenarioStoryHeaderSchema);
const decodeRunReport = Schema.decodeUnknownResult(RunReportSchema);

export function parseScenarioStoryHeader(
  raw: unknown,
  options?: { readonly requireConfig?: boolean },
): ScenarioStoryHeader {
  const result = decodeStoryHeader(raw);
  if (Result.isFailure(result)) {
    throw new Error(`Invalid scenario story header: ${result.failure.message}`);
  }
  const header = result.success;
  if (
    options?.requireConfig === true &&
    header.stories !== undefined &&
    header.stories.length > 0 &&
    header.config === undefined
  ) {
    throw new Error(
      `Scenario ${header.id} declares user stories in config partition and must include a configuration (ADR 0033)`,
    );
  }
  return header;
}

export function parseRunReport(raw: unknown): RunReport {
  const result = decodeRunReport(raw, { onExcessProperty: "error" });
  if (Result.isFailure(result)) {
    throw new Error(`Invalid scenario run report: ${result.failure.message}`);
  }
  return result.success;
}

export interface StoryCoverageResult {
  readonly ok: boolean;
  readonly coveredCount: number;
  readonly totalCount: number;
  readonly summary: string;
  readonly covered: readonly StoryId[];
  readonly uncovered: readonly StoryId[];
  readonly missingForMilestone: readonly StoryId[];
  readonly nonPassingRuns: readonly ScenarioId[];
}

export function checkStoryCoverage(
  records: readonly ScenarioRunRecord[],
  options?: { readonly upToMilestone?: Milestone },
): StoryCoverageResult {
  const storyById = new Map<StoryId, StoryEntry>(STORY_INVENTORY.map((item) => [item.id, item]));
  const coveredSet = new Set<StoryId>();
  const passedProofsByStory = new Map<StoryId, Set<string>>();
  const nonPassingRuns: ScenarioId[] = [];
  for (const record of records) {
    if (record.status !== "passed") {
      nonPassingRuns.push(record.id);
      continue;
    }
    const recordProofs = record.queryProofs ?? [];
    for (const id of record.stories) {
      const entry = storyById.get(id);
      if (entry === undefined) {
        throw new Error(`Unknown story id in scenario ${record.id}: ${id}`);
      }
      if (entry.requiredQueryProofs === undefined) {
        coveredSet.add(id);
        continue;
      }
      let proofs = passedProofsByStory.get(id);
      if (proofs === undefined) {
        proofs = new Set<string>();
        passedProofsByStory.set(id, proofs);
      }
      for (const name of recordProofs) proofs.add(name);
    }
  }
  for (const entry of STORY_INVENTORY) {
    if (entry.requiredQueryProofs === undefined) continue;
    const proofs = passedProofsByStory.get(entry.id);
    if (proofs !== undefined && entry.requiredQueryProofs.every((name) => proofs.has(name))) {
      coveredSet.add(entry.id);
    }
  }
  const covered = STORY_INVENTORY.map((item) => item.id).filter((id) => coveredSet.has(id));
  const uncovered = STORY_INVENTORY.map((item) => item.id).filter((id) => !coveredSet.has(id));
  const limit =
    options?.upToMilestone !== undefined ? MILESTONE_ORDER[options.upToMilestone] : undefined;
  const missingForMilestone =
    limit === undefined
      ? []
      : STORY_INVENTORY.filter(
          (item) => MILESTONE_ORDER[item.milestone] <= limit && !coveredSet.has(item.id),
        ).map((item) => item.id);
  return {
    ok: nonPassingRuns.length === 0 && missingForMilestone.length === 0,
    coveredCount: covered.length,
    totalCount: STORY_INVENTORY.length,
    summary: `Story coverage: ${covered.length}/${STORY_INVENTORY.length}`,
    covered,
    uncovered,
    missingForMilestone,
    nonPassingRuns,
  };
}
