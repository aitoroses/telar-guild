import type * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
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
export const SecretRef: BId<"SecretRef"> = Schema.String.pipe(
  Schema.check(Schema.isTrimmed()),
  Schema.check(Schema.isMinLength(1)),
  Schema.brand("SecretRef"),
);
export type SecretRef = typeof SecretRef.Type;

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
  | { readonly _tag: "Seat"; readonly seat: string; readonly role: GuildRole };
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
export const secretRef: (v: string) => SecretRef = dec(SecretRef);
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

export type Effort = "low" | "medium" | "high";
export const EffortSchema: Schema.Decoder<Effort> = Schema.Literals(["low", "medium", "high"]);

export type Readers = "reviewer" | "full";
export const ReadersSchema: Schema.Decoder<Readers> = Schema.Literals(["reviewer", "full"]);

export interface ResolvedSettings {
  readonly maxReopenRounds: number;
  readonly readers: Readers;
  readonly maxExchangesPerConversation: number;
  readonly allowNoRegressionOverride: boolean;
  readonly spendCapUsd: number;
}
export type ScopedSettings = { readonly [K in keyof ResolvedSettings]?: ResolvedSettings[K] };
export const ScopedSettingsSchema: Schema.Decoder<ScopedSettings> = Schema.Struct({
  maxReopenRounds: opt(MaxReopenRounds),
  readers: opt(ReadersSchema),
  maxExchangesPerConversation: opt(PositiveInt),
  allowNoRegressionOverride: opt(Schema.Boolean),
  spendCapUsd: opt(PositiveFinite),
});
export const ResolvedSettingsSchema: Schema.Decoder<ResolvedSettings> = Schema.Struct({
  maxReopenRounds: MaxReopenRounds,
  readers: ReadersSchema,
  maxExchangesPerConversation: PositiveInt,
  allowNoRegressionOverride: Schema.Boolean,
  spendCapUsd: PositiveFinite,
});

export const GUILD_DEFAULT_SETTINGS: ResolvedSettings = Object.freeze({
  maxReopenRounds: 1,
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

export type CiAccess =
  | { readonly _tag: "Token"; readonly secretRef: SecretRef }
  | { readonly _tag: "Public" };
export const CiAccessSchema: Schema.Decoder<CiAccess> = Schema.Union([
  tag("Token", { secretRef: SecretRef }),
  tag("Public", {}),
]);

/** The `ci` a repo or a project kind declares. */
export type RepoCiDecl =
  | {
      readonly _tag: "Checks";
      readonly requiredChecks: readonly [string, ...string[]];
      readonly workflowRef?: string;
    }
  | { readonly _tag: "NotApplicable"; readonly reason: string };
export const RepoCiDeclSchema: Schema.Decoder<RepoCiDecl> = Schema.Union([
  tag("Checks", { requiredChecks: Schema.NonEmptyArray(NE), workflowRef: opt(NE) }),
  tag("NotApplicable", { reason: NE }),
]);

/** A repo's resolved `ci`: declared checks carry the repo's `ciAccess`. */
export type RepoCiConfig =
  | {
      readonly _tag: "Checks";
      readonly requiredChecks: readonly [string, ...string[]];
      readonly access: CiAccess;
      readonly workflowRef?: string;
    }
  | { readonly _tag: "NotApplicable"; readonly reason: string };
export const RepoCiConfigSchema: Schema.Decoder<RepoCiConfig> = Schema.Union([
  tag("Checks", {
    requiredChecks: Schema.NonEmptyArray(NE),
    access: CiAccessSchema,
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

export interface RepoDraft {
  readonly id: RepoId;
  readonly remote: string;
  readonly defaultBranch: string;
  readonly idealPath: string;
  readonly recipes?: RepoRecipes;
  readonly ci?: RepoCiDecl;
  readonly ciAccess?: CiAccess;
  readonly productionCheck?: ProductionCheck;
  readonly measures?: readonly MeasureDecl[];
  readonly measureCommand?: readonly [string, ...string[]];
  readonly overrides?: ScopedSettings;
}
export const RepoDraftSchema: Schema.Decoder<RepoDraft> = Schema.Struct({
  id: RepoId,
  remote: NE,
  defaultBranch: NE,
  idealPath: NE,
  recipes: opt(RepoRecipesSchema),
  ci: opt(RepoCiDeclSchema),
  ciAccess: opt(CiAccessSchema),
  productionCheck: opt(ProductionCheckSchema),
  measures: opt(Schema.Array(MeasureDeclSchema)),
  measureCommand: opt(Schema.NonEmptyArray(NE)),
  overrides: opt(ScopedSettingsSchema),
});

export interface ProjectDraft {
  readonly id: ProjectId;
  readonly area: AreaId;
  readonly kinds: readonly KindId[];
  readonly repos: readonly [RepoDraft, ...RepoDraft[]];
  readonly doneWhen: string;
  readonly protocols?: readonly [string, ...string[]];
  readonly productionReady: boolean;
  readonly overrides?: ScopedSettings;
}
export const ProjectDraftSchema: Schema.Decoder<ProjectDraft> = Schema.Struct({
  id: ProjectId,
  area: AreaId,
  kinds: Schema.Array(KindId),
  repos: Schema.NonEmptyArray(RepoDraftSchema),
  doneWhen: NE,
  protocols: opt(Schema.NonEmptyArray(NE)),
  productionReady: Schema.Boolean,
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
  readonly secretRef: SecretRef;
  readonly cap: number;
  readonly allowedAreas?: readonly AreaId[];
}
export const AccountConfigSchema: Schema.Decoder<AccountConfig> = Schema.Struct({
  id: AccountId,
  provider: ProviderId,
  secretRef: SecretRef,
  cap: AccountCap,
  allowedAreas: opt(Schema.Array(AreaId)),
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

export interface GuildConfigInput {
  readonly format: "telar-guild.config/1";
  readonly defaults?: ScopedSettings;
  readonly sendHook?: SendHookRef;
  readonly seating: SeatingConfig;
  readonly accounts: readonly AccountConfig[];
  readonly areas: readonly AreaConfig[];
  readonly projects: readonly ProjectDraft[];
  readonly initialCases?: readonly GuildOpening[];
}
export const GuildConfigInputSchema: Schema.Decoder<GuildConfigInput> = Schema.Struct({
  format: GuildConfigFormatSchema,
  defaults: opt(ScopedSettingsSchema),
  sendHook: opt(SendHookRefSchema),
  seating: SeatingConfigSchema,
  accounts: Schema.Array(AccountConfigSchema),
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

export interface RepoConfigData extends Omit<RepoDraft, "ci" | "ciAccess"> {
  readonly recipes: RepoRecipes;
  readonly ci: RepoCiConfig;
  readonly productionCheck: ProductionCheck;
  readonly measures: readonly MeasureDecl[];
}
export interface ProjectConfigData extends Omit<ProjectDraft, "repos" | "protocols"> {
  readonly repos: readonly [RepoConfigData, ...RepoConfigData[]];
  readonly protocols: readonly [string, ...string[]];
}
export interface AdmittedProjectData extends Omit<ProjectConfigData, "protocols"> {
  readonly protocols: readonly [GuildProjectProtocol, ...GuildProjectProtocol[]];
}
export interface GuildConfigData extends Omit<GuildConfigInput, "defaults" | "projects"> {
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

export function repoSlugFromRemote(remote: string, fallbackId: string): string {
  const trimmed = remote.trim().replace(/\.git$/, "");
  const ssh = /^[^@\s]+@[^:\s]+:([^/\s]+\/[^/\s]+)$/.exec(trimmed);
  if (ssh?.[1] !== undefined) return ssh[1];
  const url = /^https?:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)$/.exec(trimmed);
  if (url?.[1] !== undefined) return url[1];
  return fallbackId;
}

export function repoOwnerAndName(
  remote: string,
): { readonly owner: string; readonly name: string } | undefined {
  const slug = repoSlugFromRemote(remote, "");
  const slash = slug.indexOf("/");
  if (slash <= 0 || slash === slug.length - 1) return undefined;
  const owner = slug.slice(0, slash);
  const name = slug.slice(slash + 1);
  if (owner.includes("/") || name.includes("/")) return undefined;
  return { owner, name };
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
