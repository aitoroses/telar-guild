import type * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import {
  GuildRoleSchema,
  type GuildProjectProtocol,
  type GuildRole,
} from "../../primitives/index.ts";

const ID_RE = /^[a-z][a-z0-9-]*$/;
const NE = Schema.NonEmptyString;
const opt = Schema.optionalKey;
const tag = Schema.TaggedStruct;
type BId<B extends string> = Schema.brand<Schema.String, B>;

export const IdentifierString: Schema.String = Schema.String.pipe(
  Schema.check(Schema.isPattern(ID_RE)),
);
export const AreaId: BId<"AreaId"> = IdentifierString.pipe(Schema.brand("AreaId"));
export type AreaId = typeof AreaId.Type;
export const ProjectId: BId<"ProjectId"> = IdentifierString.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;
export const RepoId: BId<"RepoId"> = IdentifierString.pipe(Schema.brand("RepoId"));
export type RepoId = typeof RepoId.Type;
export const KindId: BId<"KindId"> = IdentifierString.pipe(Schema.brand("KindId"));
export type KindId = typeof KindId.Type;
export const ProviderId: BId<"ProviderId"> = IdentifierString.pipe(Schema.brand("ProviderId"));
export type ProviderId = typeof ProviderId.Type;
export const AccountId: BId<"AccountId"> = IdentifierString.pipe(Schema.brand("AccountId"));
export type AccountId = typeof AccountId.Type;
export const MeasureId: BId<"MeasureId"> = IdentifierString.pipe(Schema.brand("MeasureId"));
export type MeasureId = typeof MeasureId.Type;

const isSafeRepoRelativePath = (value: string): boolean => {
  if (
    value.length === 0 ||
    value.trim() !== value ||
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0")
  ) {
    return false;
  }
  const segments = value.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
};

export const RepoRelativePath: BId<"RepoRelativePath"> = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter<string>(
      (v) =>
        isSafeRepoRelativePath(v)
          ? undefined
          : "must be a clean repo-relative path without leading '/', '.', '..', or backslashes",
      { identifier: "RepoRelativePath" },
    ),
  ),
  Schema.brand("RepoRelativePath"),
);
export type RepoRelativePath = typeof RepoRelativePath.Type;

export interface SendHookRef {
  readonly module: RepoRelativePath;
  readonly export: string;
}
export const SendHookRefSchema: Schema.Decoder<SendHookRef> = Schema.Struct({
  module: RepoRelativePath,
  export: NE,
});

export type SendOrigin =
  | { readonly _tag: "Step"; readonly step: string }
  | {
      readonly _tag: "Seat";
      readonly seat: string;
      readonly role: GuildRole | "investigation-notifier";
    };
export type SendHookSubject =
  | { readonly _tag: "Message"; readonly messageKind: string; readonly origin?: SendOrigin }
  | { readonly _tag: "Draft"; readonly shape: string };
export type SendHookInput = {
  readonly subject: SendHookSubject;
  readonly case: {
    readonly id: string;
    readonly protocol: string;
    readonly project?: string;
    readonly scope?: string;
  };
  readonly toRole: GuildRole;
  readonly seat: {
    readonly id: string;
    readonly role: GuildRole;
    readonly labels: Readonly<Record<string, string>>;
  };
  readonly rendered: string;
};
export type SendVerdict =
  | { readonly _tag: "Allow" }
  | { readonly _tag: "Deny"; readonly reason: string };
export type SendHook = (input: SendHookInput) => Effect.Effect<SendVerdict>;

export const PositiveInt: typeof Schema.Int = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
);
export type PositiveInt = typeof PositiveInt.Type;
export const NonNegativeInt: typeof Schema.Int = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(0)),
  Schema.check(Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER)),
);
export const MaxReopenRounds: typeof Schema.Int = Schema.Int.pipe(
  Schema.check(Schema.isGreaterThanOrEqualTo(1)),
  Schema.check(Schema.isLessThanOrEqualTo(2)),
);
export type MaxReopenRounds = typeof MaxReopenRounds.Type;
export const PositiveFinite: typeof Schema.Finite = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThan(0)),
);
export type PositiveFinite = typeof PositiveFinite.Type;
export const AccountCap: typeof Schema.Finite = Schema.Finite.pipe(
  Schema.check(Schema.isGreaterThan(0)),
  Schema.check(Schema.isLessThanOrEqualTo(1)),
);
export type AccountCap = typeof AccountCap.Type;

const dec = Schema.decodeUnknownSync;
export const areaId: (v: string) => AreaId = dec(AreaId);
export const projectId: (v: string) => ProjectId = dec(ProjectId);
export const repoId: (v: string) => RepoId = dec(RepoId);
export const kindId: (v: string) => KindId = dec(KindId);
export const providerId: (v: string) => ProviderId = dec(ProviderId);
export const accountId: (v: string) => AccountId = dec(AccountId);
export const repoRelativePath: (v: string) => RepoRelativePath = dec(RepoRelativePath);
export const measureId: (v: string) => MeasureId = dec(MeasureId);

export const MeasureBetterSchema: Schema.Literals<readonly ["lower", "higher"]> = Schema.Literals([
  "lower",
  "higher",
]);
export type MeasureBetter = typeof MeasureBetterSchema.Type;

export interface MeasureDecl {
  readonly id: MeasureId;
  readonly unit: string;
  readonly better: MeasureBetter;
}
export const MeasureDeclSchema: Schema.Decoder<MeasureDecl> = Schema.Struct({
  id: MeasureId,
  unit: NE,
  better: MeasureBetterSchema,
});

export type MeasureReading =
  | { readonly _tag: "Value"; readonly amount: number; readonly unit: string }
  | { readonly _tag: "NotApplicable"; readonly reason: string };
export const MeasureReadingSchema: Schema.Decoder<MeasureReading> = Schema.Union([
  tag("Value", { amount: Schema.Finite, unit: NE }),
  tag("NotApplicable", { reason: NE }),
]);

export type MeasureEvaluationErrorCode =
  | "UndeclaredMeasureForRepo"
  | "MissingValueForDeclaredMeasure"
  | "UnitMismatchForMeasure";
export interface MeasureEvaluationError {
  readonly code: MeasureEvaluationErrorCode;
  readonly repoId: RepoId;
  readonly measureId: MeasureId;
  readonly message: string;
}
export const MeasureEvaluationErrorSchema: Schema.Decoder<MeasureEvaluationError> = Schema.Struct({
  code: Schema.Literals([
    "UndeclaredMeasureForRepo",
    "MissingValueForDeclaredMeasure",
    "UnitMismatchForMeasure",
  ]),
  repoId: RepoId,
  measureId: MeasureId,
  message: NE,
});

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export const EffortSchema: Schema.Literals<readonly ["low", "medium", "high", "xhigh", "max"]> =
  Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

const PROVIDER_OPTION_KEY_RE = /^[^\s=]+$/;
const FORBIDDEN_PROVIDER_OPTION_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const ProviderOptionValueSchema = NE.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      value.includes("\0") ? "providerOptions value must not contain NUL" : undefined,
    ),
  ),
);

const ProviderOptionsRecordSchema = Schema.Record(Schema.String, ProviderOptionValueSchema);

export function findInvalidProviderOptionKey(raw: object): string | undefined {
  for (const key of Object.getOwnPropertyNames(raw)) {
    if (
      FORBIDDEN_PROVIDER_OPTION_KEYS.has(key) ||
      key.includes("\0") ||
      !PROVIDER_OPTION_KEY_RE.test(key)
    ) {
      return key;
    }
  }
  return undefined;
}

const RawProviderOptionsSchema = Schema.declare<Readonly<Record<string, string>>>(
  (value: unknown): value is Readonly<Record<string, string>> =>
    Predicate.isObject(value) && !Array.isArray(value),
  {
    expected: "object",
    toCodecJson: () =>
      Schema.link<Readonly<Record<string, string>>>()(ProviderOptionsRecordSchema, {
        decode: SchemaGetter.passthrough(),
        encode: SchemaGetter.passthrough(),
      }),
  },
).pipe(
  Schema.check(
    Schema.makeFilter((raw) => {
      const badKey = findInvalidProviderOptionKey(raw);
      if (badKey === undefined) return undefined;
      if (FORBIDDEN_PROVIDER_OPTION_KEYS.has(badKey)) {
        return `providerOptions key ${JSON.stringify(badKey)} is forbidden`;
      }
      return `providerOptions key ${JSON.stringify(badKey)} must be non-empty and contain no whitespace, "=", or NUL`;
    }),
  ),
);

export const ProviderOptionsSchema: Schema.Decoder<Readonly<Record<string, string>>> =
  RawProviderOptionsSchema.pipe(Schema.decodeTo(ProviderOptionsRecordSchema));

export type Readers = "reviewer" | "full";
export const ReadersSchema: Schema.Decoder<Readers> = Schema.Literals(["reviewer", "full"]);

export type GardenRotationMode = "shape" | "formal" | "verify" | "no-prose";
export interface ImprovementSettings {
  readonly improvements?: { readonly approval?: "user" | "tiered" };
  readonly retro?:
    | boolean
    | {
        readonly participation?: "off" | "friction" | "all";
        readonly interviews?: boolean;
        readonly maxProposals?: number;
        readonly everyOutcomes?: number;
        readonly cadence?: "daily" | "weekly" | "monthly";
      };
  readonly garden?:
    | boolean
    | {
        readonly everyOutcomes?: number;
        readonly maxProposals?: number;
        readonly weeds?: "weekly" | { readonly everyOutcomes: number };
        readonly rotation?: {
          readonly every: "weekly" | "monthly";
          readonly modes: readonly [GardenRotationMode, ...GardenRotationMode[]];
        };
      };
}

const maxProposals = opt(PositiveInt.check(Schema.isLessThanOrEqualTo(10)));
const rotationModes = Schema.NonEmptyArray(
  Schema.Literals(["shape", "formal", "verify", "no-prose"]),
).check(
  Schema.makeFilter(
    (modes) => new Set(modes).size === modes.length || "Choose distinct rotation modes",
  ),
);

export const improvementFields: {
  readonly [K in keyof ImprovementSettings]-?: Schema.optionalKey<
    Schema.Decoder<Required<ImprovementSettings>[K]>
  >;
} = {
  improvements: opt(Schema.Struct({ approval: opt(Schema.Literals(["user", "tiered"])) })),
  retro: opt(
    Schema.Union([
      Schema.Boolean,
      Schema.Struct({
        participation: opt(Schema.Literals(["off", "friction", "all"])),
        interviews: opt(Schema.Boolean),
        maxProposals,
        everyOutcomes: opt(PositiveInt),
        cadence: opt(Schema.Literals(["daily", "weekly", "monthly"])),
      }),
    ]),
  ),
  garden: opt(
    Schema.Union([
      Schema.Boolean,
      Schema.Struct({
        everyOutcomes: opt(PositiveInt),
        maxProposals,
        weeds: opt(
          Schema.Union([Schema.Literal("weekly"), Schema.Struct({ everyOutcomes: PositiveInt })]),
        ),
        rotation: opt(
          Schema.Struct({ every: Schema.Literals(["weekly", "monthly"]), modes: rotationModes }),
        ),
      }),
    ]),
  ),
};
export interface ResolvedSettings extends ImprovementSettings {
  readonly maxReopenRounds: number;
  readonly readers: Readers;
  readonly maxExchangesPerConversation: number;
  readonly allowNoRegressionOverride: boolean;
  readonly spendCapUsd: number;
}
export type ScopedSettings = { readonly [K in keyof ResolvedSettings]?: ResolvedSettings[K] };
const repoSettingsFields = {
  maxReopenRounds: opt(MaxReopenRounds),
  readers: opt(ReadersSchema),
  maxExchangesPerConversation: opt(PositiveInt),
  allowNoRegressionOverride: opt(Schema.Boolean),
  spendCapUsd: opt(PositiveFinite),
};
type RepoSettings = Omit<ScopedSettings, keyof ImprovementSettings>;
export const RepoSettingsSchema: Schema.Decoder<RepoSettings> = Schema.Struct(repoSettingsFields);
export const ScopedSettingsSchema: Schema.Decoder<ScopedSettings> = Schema.Struct({
  ...repoSettingsFields,
  ...improvementFields,
});
export const ResolvedSettingsSchema: Schema.Decoder<ResolvedSettings> = Schema.Struct({
  ...improvementFields,
  maxReopenRounds: MaxReopenRounds,
  readers: ReadersSchema,
  maxExchangesPerConversation: PositiveInt,
  allowNoRegressionOverride: Schema.Boolean,
  spendCapUsd: PositiveFinite,
});

export const GUILD_DEFAULT_SETTINGS: ResolvedSettings = Object.freeze({
  maxReopenRounds: 2,
  readers: "reviewer",
  maxExchangesPerConversation: 50,
  allowNoRegressionOverride: false,
  spendCapUsd: 100,
});

export type SettingOrigin = "repo" | "project" | "area" | "default";
export const SettingOriginSchema: Schema.Decoder<SettingOrigin> = Schema.Literals([
  "repo",
  "project",
  "area",
  "default",
]);

export type LiveProductionCheck =
  | {
      readonly _tag: "Endpoint";
      readonly url: string;
      readonly expectStatus: number;
      readonly versionField?: string;
    }
  | {
      readonly _tag: "LogQuery";
      readonly source: string;
      readonly query: string;
      readonly command: readonly [string, ...string[]];
    }
  | { readonly _tag: "AgentJudgment"; readonly instructions: string };
export type ProductionCheck =
  | LiveProductionCheck
  | { readonly _tag: "NotProductionReady"; readonly reason: string };

const EndpointSchema = tag("Endpoint", {
  url: NE,
  expectStatus: Schema.Int,
  versionField: opt(NE),
});
const LogQuerySchema = tag("LogQuery", {
  source: NE,
  query: NE,
  command: Schema.NonEmptyArray(NE),
});
const AgentJudgmentSchema = tag("AgentJudgment", { instructions: NE });
const NotProdReadySchema = tag("NotProductionReady", { reason: NE });

export const LiveProductionCheckSchema: Schema.Decoder<LiveProductionCheck> = Schema.Union([
  EndpointSchema,
  LogQuerySchema,
  AgentJudgmentSchema,
]);
export const ProductionCheckSchema: Schema.Decoder<ProductionCheck> = Schema.Union([
  EndpointSchema,
  LogQuerySchema,
  AgentJudgmentSchema,
  NotProdReadySchema,
]);
export function isLiveProductionCheck(check: ProductionCheck): check is LiveProductionCheck {
  return check["_tag"] !== "NotProductionReady";
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

export function isSafeWorkspaceCachePath(value: string): boolean {
  if (
    value.length === 0 ||
    value.trim() !== value ||
    value.startsWith("/") ||
    value.includes("\\") ||
    hasControlChar(value)
  ) {
    return false;
  }
  const segments = value.split("/");
  return segments.every((seg) => seg.length > 0 && seg !== "." && seg !== "..");
}

export interface WorkspaceCacheFile {
  readonly path: string;
  readonly content: string;
}

export const WorkspaceCacheFileSchema: Schema.Decoder<WorkspaceCacheFile> = Schema.Struct({
  path: Schema.String.pipe(
    Schema.check(
      Schema.makeFilter<string>((v) =>
        isSafeWorkspaceCachePath(v)
          ? undefined
          : "must be a clean relative path under roots/workspaces without leading '/', trailing '/', '.', '..', backslashes, or control characters",
      ),
    ),
  ),
  content: Schema.String,
});

export type RepoCiConfig =
  | {
      readonly _tag: "Checks";
      readonly requiredChecks?: readonly [string, ...string[]];
      readonly requiredPrefixes?: readonly [string, ...string[]];
      readonly allReported?: boolean;
      readonly minChecks?: number;
      readonly exclude?: readonly string[];
      readonly workflowRef?: string;
    }
  | { readonly _tag: "NotApplicable"; readonly reason: string };
export const RepoCiConfigSchema: Schema.Decoder<RepoCiConfig> = Schema.Union([
  tag("Checks", {
    requiredChecks: opt(Schema.NonEmptyArray(NE)),
    requiredPrefixes: opt(Schema.NonEmptyArray(NE)),
    allReported: opt(Schema.Boolean),
    minChecks: opt(PositiveInt),
    exclude: opt(Schema.Array(NE)),
    workflowRef: opt(NE),
  }),
  tag("NotApplicable", { reason: NE }),
]);

export type RecipeCommand =
  | { readonly _tag: "Command"; readonly command: string }
  | { readonly _tag: "NotApplicable"; readonly reason: string };
export const RecipeCommandSchema: Schema.Decoder<RecipeCommand> = Schema.Union([
  tag("Command", { command: NE }),
  tag("NotApplicable", { reason: NE }),
]);

export interface RepoRecipes {
  readonly check: RecipeCommand;
  readonly build: RecipeCommand;
  readonly lint: RecipeCommand;
  readonly typecheck: RecipeCommand;
  readonly test: RecipeCommand;
}
export const RepoRecipesSchema: Schema.Decoder<RepoRecipes> = Schema.Struct({
  check: RecipeCommandSchema,
  build: RecipeCommandSchema,
  lint: RecipeCommandSchema,
  typecheck: RecipeCommandSchema,
  test: RecipeCommandSchema,
});

export const DocsPathSchema: Schema.Decoder<string> = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter<string>((v) =>
      isSafeWorkspaceCachePath(v)
        ? undefined
        : "must be a clean repo-relative path without leading '/', trailing '/', '.', '..', backslashes, or control characters",
    ),
  ),
);

export interface RepoDraft {
  readonly id: RepoId;
  readonly remote: string;
  readonly defaultBranch: string;
  readonly idealPath?: string;
  readonly docsPath?: string;
  readonly releases?: boolean;
  readonly recipes?: RepoRecipes;
  readonly ci?: RepoCiConfig;
  readonly productionCheck?: ProductionCheck;
  readonly measures?: readonly MeasureDecl[];
  readonly measureCommand?: readonly [string, ...string[]];
  readonly workspaceCacheFiles?: readonly WorkspaceCacheFile[];
  readonly overrides?: RepoSettings;
}
export const RepoDraftSchema: Schema.Decoder<RepoDraft> = Schema.Struct({
  id: RepoId,
  remote: NE,
  defaultBranch: NE,
  idealPath: opt(NE),
  docsPath: opt(DocsPathSchema),
  releases: opt(Schema.Boolean),
  recipes: opt(RepoRecipesSchema),
  ci: opt(RepoCiConfigSchema),
  productionCheck: opt(ProductionCheckSchema),
  measures: opt(Schema.Array(MeasureDeclSchema)),
  measureCommand: opt(Schema.NonEmptyArray(NE)),
  workspaceCacheFiles: opt(Schema.Array(WorkspaceCacheFileSchema)),
  overrides: opt(RepoSettingsSchema),
});

export interface DeliveryBudget {
  readonly maxElapsedMinutes: number;
  readonly maxCostUsd: number;
  readonly maxReopenRounds: number;
}
export const DeliveryBudgetSchema: Schema.Decoder<DeliveryBudget> = Schema.Struct({
  maxElapsedMinutes: PositiveInt,
  maxCostUsd: PositiveFinite,
  maxReopenRounds: MaxReopenRounds,
});

const deliveryRule = Schema.Struct({
  when: Schema.Struct({ orderKind: Schema.Literals(["Order", "OrderPart"]) }),
  budget: DeliveryBudgetSchema,
});
export interface DeliveryPolicy {
  readonly mode: "observe" | "enforce";
  readonly base: DeliveryBudget;
  readonly rules?: readonly {
    readonly when: { readonly orderKind: "Order" | "OrderPart" };
    readonly budget: DeliveryBudget;
  }[];
}
export const DeliveryPolicySchema: Schema.Decoder<DeliveryPolicy> = Schema.Struct({
  mode: Schema.Literals(["observe", "enforce"]),
  base: DeliveryBudgetSchema,
  rules: opt(
    Schema.Array(deliveryRule).pipe(
      Schema.check(
        Schema.makeFilter((rules) =>
          new Set(rules.map((rule) => rule.when.orderKind)).size === rules.length
            ? undefined
            : "Only one delivery rule can match each order kind",
        ),
      ),
    ),
  ),
});

export interface ProjectDraft {
  readonly id: ProjectId;
  readonly area?: AreaId;
  readonly kinds: readonly KindId[];
  readonly repos: readonly [RepoDraft, ...RepoDraft[]];
  readonly doneWhen: string;
  readonly protocols?: readonly [string, ...string[]];
  readonly productionReady: boolean;
  readonly delivery?: DeliveryPolicy;
  readonly cargoProofCache?: boolean;
  readonly overrides?: ScopedSettings;
}
export const ProjectDraftSchema: Schema.Decoder<ProjectDraft> = Schema.Struct({
  id: ProjectId,
  area: opt(AreaId),
  kinds: Schema.Array(KindId),
  repos: Schema.NonEmptyArray(RepoDraftSchema),
  doneWhen: NE,
  protocols: opt(Schema.NonEmptyArray(NE)),
  productionReady: Schema.Boolean,
  delivery: opt(DeliveryPolicySchema),
  cargoProofCache: opt(Schema.Boolean),
  overrides: opt(ScopedSettingsSchema),
});

export interface FallbackSeating {
  readonly provider: ProviderId;
  readonly model: string;
  readonly effort: Effort;
}
export interface RoleSeating extends FallbackSeating {
  readonly fallback?: FallbackSeating;
}
const FallbackSeatingSchema = Schema.Struct({
  provider: ProviderId,
  model: NE,
  effort: EffortSchema,
});
export const RoleSeatingSchema: Schema.Decoder<RoleSeating> = Schema.Struct({
  provider: ProviderId,
  model: NE,
  effort: EffortSchema,
  fallback: opt(FallbackSeatingSchema),
});
export type SeatingConfig = Readonly<Partial<Record<GuildRole, RoleSeating>>>;
export const SeatingConfigSchema: Schema.Decoder<SeatingConfig> = Schema.Record(
  GuildRoleSchema,
  opt(RoleSeatingSchema),
);

export interface AccountConfig {
  readonly id: AccountId;
  readonly provider: ProviderId;
  readonly defaultModel?: string;
  readonly defaultEffort?: Effort;
  readonly providerOptions?: Readonly<Record<string, string>>;
  readonly cap: number;
  readonly allowedAreas?: readonly AreaId[];
  readonly enabled?: boolean;
  readonly cacheTtlMs?: number;
}
export const AccountConfigSchema: Schema.Decoder<AccountConfig> = Schema.Struct({
  id: AccountId,
  provider: ProviderId,
  defaultModel: opt(NE),
  defaultEffort: opt(EffortSchema),
  providerOptions: opt(ProviderOptionsSchema),
  cap: AccountCap,
  allowedAreas: opt(Schema.Array(AreaId)),
  enabled: opt(Schema.Boolean),
  cacheTtlMs: opt(PositiveInt),
});

export type TopicKind = "subject" | "person" | "ritual";
export const TopicKindSchema: Schema.Literals<readonly ["subject", "person", "ritual"]> =
  Schema.Literals(["subject", "person", "ritual"]);

export interface RouteTarget {
  readonly account: AccountId;
  readonly model?: string;
  readonly effort?: Effort;
}
export const RouteTargetSchema: Schema.Decoder<RouteTarget> = Schema.Struct({
  account: AccountId,
  model: opt(NE),
  effort: opt(EffortSchema),
});

export interface RouteScope {
  readonly area?: AreaId;
  readonly project?: ProjectId;
  readonly topicKind?: TopicKind;
  readonly role?: GuildRole;
  readonly maxEstimatedLines?: number;
}
export const RouteScopeSchema: Schema.Decoder<RouteScope> = Schema.Struct({
  area: opt(AreaId),
  project: opt(ProjectId),
  topicKind: opt(TopicKindSchema),
  role: opt(GuildRoleSchema),
  maxEstimatedLines: opt(NonNegativeInt),
});

export interface RoutingRule {
  readonly match: RouteScope;
  readonly prefer: RouteTarget;
  readonly fallback?: readonly RouteTarget[];
}
export const RoutingRuleSchema: Schema.Decoder<RoutingRule> = Schema.Struct({
  match: RouteScopeSchema,
  prefer: RouteTargetSchema,
  fallback: opt(Schema.Array(RouteTargetSchema)),
});

export interface AreaConfig {
  readonly id: AreaId;
  readonly overrides?: ScopedSettings;
}
export const AreaConfigSchema: Schema.Decoder<AreaConfig> = Schema.Struct({
  id: AreaId,
  overrides: opt(ScopedSettingsSchema),
});

export const GuildConfigFormatSchema: Schema.Decoder<"telar-guild.config/1"> =
  Schema.Literal("telar-guild.config/1");
/** A conversation between the User and the chief of staff, opened from the configuration. */
export interface ConversationOpening {
  readonly area: AreaId;
  readonly title: string;
  readonly question: string;
}
/** A project outcome, opened from the configuration. */
export interface OutcomeOpening {
  readonly project: ProjectId;
  readonly title: string;
  readonly doneWhen: string;
  readonly subtraction: string;
}
export type GuildOpening = ConversationOpening | OutcomeOpening;
export const GuildOpeningSchema: Schema.Decoder<GuildOpening> = Schema.Union([
  Schema.Struct({ area: AreaId, title: NE, question: NE }),
  Schema.Struct({ project: ProjectId, title: NE, doneWhen: NE, subtraction: NE }),
]);

export type GuildSlotsConfig = {
  readonly build?: number | { readonly limit: number; readonly reserved: number };
};
export const GuildSlotsConfigSchema: Schema.Decoder<GuildSlotsConfig> = Schema.Struct({
  build: opt(
    Schema.Union([
      PositiveInt,
      Schema.Struct({ limit: PositiveInt, reserved: NonNegativeInt }).check(
        Schema.makeFilter(
          ({ limit, reserved }) =>
            reserved <= limit || "Reserved openings cannot exceed the build limit",
        ),
      ),
    ]),
  ),
});

export interface GuildConfigInput extends ImprovementSettings {
  readonly format: "telar-guild.config/1";
  readonly federation?: boolean;
  readonly slots?: GuildSlotsConfig;
  readonly defaults?: ScopedSettings;
  readonly sendHook?: SendHookRef;
  readonly seating: SeatingConfig;
  readonly accounts: readonly AccountConfig[];
  readonly routing?: readonly RoutingRule[];
  readonly areas: readonly AreaConfig[];
  readonly projects: readonly ProjectDraft[];
  readonly initialCases?: readonly GuildOpening[];
}
export const GuildConfigInputSchema: Schema.Decoder<GuildConfigInput> = Schema.Struct({
  ...improvementFields,
  format: GuildConfigFormatSchema,
  federation: opt(Schema.Boolean),
  slots: opt(GuildSlotsConfigSchema),
  defaults: opt(ScopedSettingsSchema),
  sendHook: opt(SendHookRefSchema),
  seating: SeatingConfigSchema,
  accounts: Schema.Array(AccountConfigSchema),
  routing: opt(Schema.Array(RoutingRuleSchema)),
  areas: Schema.Array(AreaConfigSchema),
  projects: Schema.Array(ProjectDraftSchema),
  initialCases: opt(Schema.Array(GuildOpeningSchema)),
});

export type ConfigPathSegment = string | number;
export type ConfigValidationStage = "schema" | "composition" | "semantic";
export const CONFIG_VALIDATION_ERROR_CODES = [
  "InvalidRoot",
  "UnexpectedField",
  "MissingField",
  "InvalidType",
  "InvalidValue",
  "MissingResolvedField",
  "UnknownProjectKind",
  "DuplicateAreaId",
  "DuplicateAccountId",
  "UnknownArea",
  "UnknownAccount",
  "DuplicateRoutingScope",
  "DisallowedAccountArea",
  "MissingProviderAccount",
  "DuplicateProjectId",
  "MissingLiveProductionCheck",
  "MissingOutcomeProtocol",
  "UnknownProtocol",
  "DuplicateRepoId",
  "DuplicateMeasureId",
  "UnknownProject",
  "InvalidRepoRemote",
  "InvalidEndpointUrl",
  "MixedProductionCheckObservers",
  "ConflictingWorkspaceCacheFile",
  "ConflictingRepoMeasureCommand",
  "RetiredRunner",
] as const;
export const ConfigValidationErrorCodeSchema: Schema.Literals<
  typeof CONFIG_VALIDATION_ERROR_CODES
> = Schema.Literals(CONFIG_VALIDATION_ERROR_CODES);
export type ConfigValidationErrorCode = typeof ConfigValidationErrorCodeSchema.Type;
export interface ConfigValidationError {
  readonly stage: ConfigValidationStage;
  readonly path: readonly ConfigPathSegment[];
  readonly code: ConfigValidationErrorCode;
  readonly reason: string;
  readonly fix: string;
}
export const ConfigValidationErrorSchema: Schema.Decoder<ConfigValidationError> = Schema.Struct({
  stage: Schema.Literals(["schema", "composition", "semantic"]),
  path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  code: ConfigValidationErrorCodeSchema,
  reason: NE,
  fix: NE,
});

export interface RepoConfigData extends Omit<RepoDraft, "ci"> {
  readonly recipes: RepoRecipes;
  readonly ci: RepoCiConfig;
  readonly productionCheck: ProductionCheck;
  readonly measures: readonly MeasureDecl[];
}
export interface ProjectConfigData extends Omit<ProjectDraft, "area" | "repos" | "protocols"> {
  readonly area: AreaId;
  readonly repos: readonly [RepoConfigData, ...RepoConfigData[]];
  readonly protocols: readonly [string, ...string[]];
}
export interface AdmittedProjectData extends Omit<ProjectConfigData, "protocols"> {
  readonly protocols: readonly [GuildProjectProtocol, ...GuildProjectProtocol[]];
}
export interface GuildConfigData extends Omit<
  GuildConfigInput,
  "defaults" | "projects" | "federation"
> {
  readonly federation: boolean;
  readonly defaults: ResolvedSettings;
  readonly projects: readonly AdmittedProjectData[];
}

function cloneFrozen<T>(value: T): T {
  if (Array.isArray(value) || Predicate.isObject(value)) {
    const copy = Object.assign(Array.isArray(value) ? [] : {}, value);
    for (const [key, item] of Object.entries(copy)) {
      Reflect.set(copy, key, cloneFrozen(item));
    }
    return Object.freeze(copy);
  }
  return value;
}

export function deepFreeze<T>(value: T): T {
  return cloneFrozen(value);
}

export type ClassifiedRepoRemote =
  | { readonly _tag: "GitHub"; readonly owner: string; readonly name: string }
  | { readonly _tag: "InvalidGitHub" }
  | { readonly _tag: "NonGitHub" };

const URL_REMOTE_RE = /^(?:https?|ssh|git|git\+ssh|ssh\+git):\/\/([^/?#\s]+)(.*)$/i;
const SCP_REMOTE_RE = /^(?:([^@\s/:]*)@)?([^:@/\s]+):(.*)$/;
const PORT_RE = /^\d+$/;
const OWNER_NAME_RE = /^([^:/\s?#]+)\/([^/\s?#]+)$/;

function isGitHubHost(host: string): boolean {
  const lower = host.toLowerCase();
  return lower === "github.com" || lower === "www.github.com";
}

function parseGitHubPath(
  rawPath: string,
): { readonly owner: string; readonly name: string } | undefined {
  const normalized = rawPath.replace(/\/$/, "").replace(/\.git$/, "");
  const match = OWNER_NAME_RE.exec(normalized);
  if (match === null) return undefined;
  const [, owner, name] = match;
  if (
    owner === undefined ||
    name === undefined ||
    owner === "." ||
    owner === ".." ||
    name === "." ||
    name === ".."
  ) {
    return undefined;
  }
  return { owner, name };
}

export function classifyRepoRemote(remote: string): ClassifiedRepoRemote {
  const trimmed = remote.trim();
  const url = URL_REMOTE_RE.exec(trimmed);
  if (url !== null) {
    const [, authority, rest] = url;
    if (authority === undefined || rest === undefined) return { _tag: "NonGitHub" };
    const at = authority.lastIndexOf("@");
    const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
    const colon = hostPort.indexOf(":");
    const host = colon >= 0 ? hostPort.slice(0, colon) : hostPort;
    if (!isGitHubHost(host)) return { _tag: "NonGitHub" };
    if (at === 0) return { _tag: "InvalidGitHub" };
    if (colon >= 0) {
      const portStr = hostPort.slice(colon + 1);
      const port = Number(portStr);
      if (!PORT_RE.test(portStr) || port < 1 || port > 65535) {
        return { _tag: "InvalidGitHub" };
      }
    }
    if (!rest.startsWith("/")) return { _tag: "InvalidGitHub" };
    const parsed = parseGitHubPath(rest.slice(1));
    return parsed === undefined
      ? { _tag: "InvalidGitHub" }
      : { _tag: "GitHub", owner: parsed.owner, name: parsed.name };
  }
  if (!trimmed.includes("://")) {
    const scp = SCP_REMOTE_RE.exec(trimmed);
    if (scp !== null) {
      const [, user, host, rawPath] = scp;
      if (host !== undefined && isGitHubHost(host)) {
        if (user === "") return { _tag: "InvalidGitHub" };
        const parsed = rawPath !== undefined ? parseGitHubPath(rawPath) : undefined;
        return parsed === undefined
          ? { _tag: "InvalidGitHub" }
          : { _tag: "GitHub", owner: parsed.owner, name: parsed.name };
      }
    }
  }
  return { _tag: "NonGitHub" };
}

export interface ParsedHttpEndpointUrl {
  readonly scheme: "http" | "https";
  readonly authority: string;
  readonly pathPrefix: string;
}

const HTTP_URL_RE = /^(https?):\/\/([^/?#\s]+)(\/[^?#\s]*)?(?:[?#][^\s]*)?$/;

function isValidAuthority(authority: string): boolean {
  if (authority.length === 0 || authority.includes("@")) return false;
  if (authority.startsWith("[")) {
    const close = authority.indexOf("]");
    if (close <= 1) return false;
    const rest = authority.slice(close + 1);
    if (rest.length === 0) return true;
    if (!rest.startsWith(":")) return false;
    const port = Number(rest.slice(1));
    return /^\d+$/.test(rest.slice(1)) && port >= 1 && port <= 65535;
  }
  const parts = authority.split(":");
  if (parts.length > 2) return false;
  const [host, portStr] = parts;
  if (host === undefined || host.length === 0) return false;
  if (portStr === undefined) return true;
  const port = Number(portStr);
  return /^\d+$/.test(portStr) && port >= 1 && port <= 65535;
}

export function parseHttpEndpointUrl(rawUrl: string): ParsedHttpEndpointUrl | undefined {
  if (rawUrl.trim() !== rawUrl) return undefined;
  const match = HTTP_URL_RE.exec(rawUrl);
  if (match === null) return undefined;
  const scheme = match[1] === "http" ? "http" : "https";
  const authority = match[2];
  if (authority === undefined || !isValidAuthority(authority)) return undefined;
  const rawPath = match[3];
  return {
    scheme,
    authority,
    pathPrefix: rawPath !== undefined && rawPath.length > 0 ? rawPath : "/",
  };
}
