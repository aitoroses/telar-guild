import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import {
  GUILD_PROJECT_PROTOCOL_NAMES,
  GUILD_ROLE_NAMES,
  isGuildProjectProtocol,
  type GuildProjectProtocol,
} from "../../primitives/index.ts";
import { composeProjectDraft } from "./kinds.ts";
import { refuseRetiredRunners } from "./retired-runner.ts";
import {
  AccountConfigSchema,
  AreaConfigSchema,
  GuildOpeningSchema,
  AreaId,
  DocsPathSchema,
  GUILD_DEFAULT_SETTINGS,
  GuildConfigFormatSchema,
  GuildSlotsConfigSchema,
  KindId,
  MeasureDeclSchema,
  ProductionCheckSchema,
  ProjectDraftSchema,
  DeliveryPolicySchema,
  ProjectId,
  RepoCiConfigSchema,
  RepoId,
  RepoRecipesSchema,
  ResolvedSettingsSchema,
  RepoSettingsSchema,
  improvementFields,
  RoutingRuleSchema,
  ScopedSettingsSchema,
  SeatingConfigSchema,
  SendHookRefSchema,
  WorkspaceCacheFileSchema,
  deepFreeze,
  isLiveProductionCheck,
  parseHttpEndpointUrl,
  classifyRepoRemote,
  type AccountConfig,
  type AdmittedProjectData,
  type AreaConfig,
  type ConfigPathSegment,
  type ConfigValidationError,
  type ConfigValidationErrorCode,
  type GuildConfigData,
  type GuildConfigInput,
  type GuildSlotsConfig,
  type ProjectConfigData,
  type GuildOpening,
  type ProjectDraft,
  type RepoConfigData,
  type RouteTarget,
  type RoutingRule,
  type SeatingConfig,
} from "./schema.ts";

class AdmittedRepo {
  readonly #repoData: RepoConfigData;
  constructor(data: RepoConfigData) {
    this.#repoData = deepFreeze(data);
    Object.freeze(this);
  }
  get data(): RepoConfigData {
    return this.#repoData;
  }
}

class AdmittedProject {
  readonly #projectData: AdmittedProjectData;
  readonly #projectRepos: readonly [AdmittedRepo, ...AdmittedRepo[]];
  constructor(data: AdmittedProjectData, repos: readonly [AdmittedRepo, ...AdmittedRepo[]]) {
    this.#projectData = deepFreeze(data);
    const list: readonly [AdmittedRepo, ...AdmittedRepo[]] = [repos[0], ...repos.slice(1)];
    Object.freeze(list);
    this.#projectRepos = list;
    Object.freeze(this);
  }
  get data(): AdmittedProjectData {
    return this.#projectData;
  }
  get repos(): readonly [AdmittedRepo, ...AdmittedRepo[]] {
    return this.#projectRepos;
  }
}

class AdmittedGuildConfig {
  readonly #configData: GuildConfigData;
  readonly #configProjects: readonly AdmittedProject[];
  readonly #rawInput: GuildConfigInput;
  constructor(
    data: GuildConfigData,
    projects: readonly AdmittedProject[],
    rawInput: GuildConfigInput,
  ) {
    this.#configData = deepFreeze(data);
    this.#configProjects = Object.freeze([...projects]);
    this.#rawInput = deepFreeze(rawInput);
    Object.freeze(this);
  }
  get data(): GuildConfigData {
    return this.#configData;
  }
  get projects(): readonly AdmittedProject[] {
    return this.#configProjects;
  }
  get raw(): GuildConfigInput {
    return this.#rawInput;
  }
}

export type { AdmittedGuildConfig, AdmittedProject, AdmittedRepo };

const admittedGuildConfigs = new WeakSet<object>();
const admittedRepos = new WeakSet<object>();

export const isAdmittedGuildConfig = (v: unknown): v is AdmittedGuildConfig =>
  typeof v === "object" && v !== null && admittedGuildConfigs.has(v);
export const isAdmittedRepo = (v: unknown): v is AdmittedRepo =>
  typeof v === "object" && v !== null && admittedRepos.has(v);

const ROOT_KEYS = new Set([
  ...Object.keys(improvementFields),
  "format",
  "federation",
  "slots",
  "defaults",
  "sendHook",
  "seating",
  "accounts",
  "routing",
  "areas",
  "projects",
  "initialCases",
]);
export const STRICT_DECODE = { errors: "all", onExcessProperty: "error" } as const;
const formatIssue = SchemaIssue.makeFormatterDefault();

const NE = Schema.NonEmptyString;
const opt = Schema.optionalKey;
const ProjectConfigDataSchema = Schema.Struct({
  id: ProjectId,
  area: AreaId,
  kinds: Schema.Array(KindId),
  repos: Schema.NonEmptyArray(
    Schema.Struct({
      id: RepoId,
      remote: NE,
      defaultBranch: NE,
      idealPath: opt(NE),
      docsPath: opt(DocsPathSchema),
      releases: opt(Schema.Boolean),
      recipes: RepoRecipesSchema,
      ci: RepoCiConfigSchema,
      productionCheck: ProductionCheckSchema,
      measures: Schema.Array(MeasureDeclSchema),
      measureCommand: opt(Schema.NonEmptyArray(NE)),
      workspaceCacheFiles: opt(Schema.Array(WorkspaceCacheFileSchema)),
      overrides: opt(RepoSettingsSchema),
    }),
  ),
  doneWhen: NE,
  protocols: Schema.NonEmptyArray(NE),
  productionReady: Schema.Boolean,
  delivery: opt(DeliveryPolicySchema),
  cargoProofCache: opt(Schema.Boolean),
  overrides: opt(ScopedSettingsSchema),
});

const decFormat = Schema.decodeUnknownResult(GuildConfigFormatSchema);
const decFederation = Schema.decodeUnknownResult(Schema.Boolean);
const decSlots = Schema.decodeUnknownResult(GuildSlotsConfigSchema);
const decSendHook = Schema.decodeUnknownResult(SendHookRefSchema);
const decSeating = Schema.decodeUnknownResult(SeatingConfigSchema);
const decAccount = Schema.decodeUnknownResult(AccountConfigSchema);
const decRoutingRule = Schema.decodeUnknownResult(RoutingRuleSchema);
const decArea = Schema.decodeUnknownResult(AreaConfigSchema);
const decOpening = Schema.decodeUnknownResult(GuildOpeningSchema);
const decProject = Schema.decodeUnknownResult(ProjectDraftSchema);
const decResolvedDefaults = Schema.decodeUnknownResult(ResolvedSettingsSchema);
const decResolvedProject = Schema.decodeUnknownResult(ProjectConfigDataSchema);

function renderMeasureCommand(command: readonly string[] | undefined): string {
  return command === undefined ? "none" : JSON.stringify(command);
}

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  if (!Predicate.isObject(value) || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function ownProp(obj: Readonly<Record<string, unknown>>, key: string): unknown {
  return Object.hasOwn(obj, key) ? obj[key] : undefined;
}

function toPathSegment(seg: PropertyKey): ConfigPathSegment {
  if (typeof seg === "number" && Number.isInteger(seg)) return seg;
  return String(seg);
}

const BETTER_FIX =
  'Set better to "lower" or "higher": the direction in which this measure improves, so measures-regressed can tell a regression';

function fixForSchemaIssue(
  code: ConfigValidationErrorCode,
  path: readonly ConfigPathSegment[],
): string {
  const leaf = path.at(-1);
  if (path.includes("rotation") && path.includes("modes"))
    return "Choose one or more distinct modes from shape, formal, verify and no-prose. Challenge requires a manual prompt.";
  if (code === "MissingField") {
    if (leaf === "command" && path.includes("productionCheck")) {
      return 'Add required "command" argv array (e.g. ["log-query", "--source", "..."]) to LogQuery productionCheck';
    }
    if (leaf === "better") return BETTER_FIX;
    return `Add required field "${String(leaf ?? "value")}"`;
  }
  if (code === "UnexpectedField") {
    if (path[0] === "seating" && path.length === 2) {
      return `Remove unknown or retired role "${String(leaf ?? "")}"; allowed roles are ${GUILD_ROLE_NAMES.join(", ")}`;
    }
    return `Remove unsupported field "${String(leaf ?? "value")}"`;
  }
  if (leaf === "better") return BETTER_FIX;
  if (leaf === "maxProposals") return "Set maxProposals to an integer from 1 to 10";
  if (leaf === "everyOutcomes") return "Set everyOutcomes to a positive safe integer";
  if (leaf === "approval") return 'Set approval to "user" or "tiered"';
  if (leaf === "cadence") return 'Set cadence to "daily", "weekly", or "monthly"';
  if (leaf === "every") return 'Set rotation.every to "weekly" or "monthly"';
  if (leaf === "weeds") return 'Use "weekly" or { everyOutcomes: 5 }';
  if (leaf === "cap") return "Set account cap to a finite number in (0, 1]";
  if (leaf === "defaultEffort" || leaf === "effort") {
    return 'Set effort to one of "low", "medium", "high", "xhigh", "max"';
  }
  if (leaf === "providerOptions") {
    return 'Use non-empty string keys without whitespace, "=", NUL, or reserved names (__proto__, constructor, prototype), and non-empty string values without NUL';
  }
  if (leaf === "maxEstimatedLines") return "Set maxEstimatedLines to a non-negative integer";
  if (leaf === "maxReopenRounds") return "Set maxReopenRounds to an integer between 1 and 2";
  if (leaf === "readers") return 'Set readers to "reviewer" or "full"';
  if (leaf === "spendCapUsd") return "Set spendCapUsd to a finite number greater than 0";
  if (leaf === "minChecks") return "Set minChecks to a positive safe integer (>= 1)";
  if (leaf === "build" && path[0] === "slots") {
    return "Set slots.build to a positive integer or { limit, reserved } with 0 <= reserved <= limit, or omit it for unlimited concurrent builds";
  }
  if (leaf === "path" && path.includes("workspaceCacheFiles")) {
    return "Use a relative path under roots/workspaces without leading '/', trailing '/', '.', '..', backslashes, or control characters (for example \".cargo/config.toml\")";
  }
  if (leaf === "docsPath") {
    return "Use a repo-relative path without leading '/', trailing '/', '.', '..', backslashes, or control characters (for example \"docs\")";
  }
  if (leaf === "format") return 'Set format to "telar-guild.config/1"';
  return `Provide a valid value for "${path.join(".") || "root"}" matching the configuration schema`;
}

function schemaErr(
  path: readonly ConfigPathSegment[],
  code: ConfigValidationErrorCode,
  reason: string,
  fix: string,
): ConfigValidationError {
  return { stage: "schema", path, code, reason, fix };
}

function flattenIssue(
  issue: SchemaIssue.Issue,
  path: readonly ConfigPathSegment[],
  out: ConfigValidationError[],
): void {
  const tag = issue["_tag"];
  if (tag === "Pointer") {
    flattenIssue(issue.issue, [...path, ...issue.path.map(toPathSegment)], out);
    return;
  }
  if (tag === "Composite") {
    for (const child of issue.issues) flattenIssue(child, path, out);
    return;
  }
  if (tag === "AnyOf") {
    const deeper = issue.issues.find((c) => c["_tag"] === "Pointer" || c["_tag"] === "Composite");
    if (deeper !== undefined) {
      flattenIssue(deeper, path, out);
      return;
    }
  }
  const code =
    tag === "MissingKey"
      ? "MissingField"
      : tag === "UnexpectedKey"
        ? "UnexpectedField"
        : tag === "InvalidType"
          ? "InvalidType"
          : "InvalidValue";
  out.push(schemaErr(path, code, formatIssue(issue), fixForSchemaIssue(code, path)));
}

/** Every leaf of a strict decode failure, as config errors with paths, messages and fixes. */
export function schemaIssueErrors(issue: SchemaIssue.Issue): readonly ConfigValidationError[] {
  const out: ConfigValidationError[] = [];
  flattenIssue(issue, [], out);
  return out;
}

function decodeSection<T>(
  decoder: (input: unknown, opts?: typeof STRICT_DECODE) => Result.Result<T, Schema.SchemaError>,
  input: unknown,
  path: readonly ConfigPathSegment[],
  errors: ConfigValidationError[],
): T | undefined {
  const res = decoder(input, STRICT_DECODE);
  if (Result.isSuccess(res)) return res.success;
  flattenIssue(res.failure.issue, path, errors);
  return undefined;
}

function semErr(
  path: readonly ConfigPathSegment[],
  code: ConfigValidationErrorCode,
  reason: string,
  fix: string,
): ConfigValidationError {
  return { stage: "semantic", path, code, reason, fix };
}

function decodeArrayItems<T>(
  root: Readonly<Record<string, unknown>>,
  key: string,
  decoder: (input: unknown, opts?: typeof STRICT_DECODE) => Result.Result<T, Schema.SchemaError>,
  errors: ConfigValidationError[],
): readonly (readonly [number, T])[] {
  if (!Object.hasOwn(root, key) || root[key] === undefined) {
    errors.push(
      schemaErr(
        [key],
        "MissingField",
        `Missing required top-level array "${key}"`,
        `Add "${key}: []" to the configuration`,
      ),
    );
    return [];
  }
  const raw = root[key];
  if (!Array.isArray(raw)) {
    errors.push(
      schemaErr(
        [key],
        "InvalidType",
        `Expected "${key}" to be an array`,
        `Set "${key}" to an array of ${key} entries`,
      ),
    );
    return [];
  }
  const decoded: [number, T][] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = decodeSection(decoder, raw[i], [key, i], errors);
    if (item !== undefined) decoded.push([i, item]);
  }
  return decoded;
}

/** Decodes the team's seating, refusing a retired runner by name instead of as an unknown field. */
function decodeSeating(
  seating: unknown,
  errors: ConfigValidationError[],
): SeatingConfig | undefined {
  const seatingErrors: ConfigValidationError[] = [];
  const decoded = decodeSection(decSeating, seating, ["seating"], seatingErrors);
  errors.push(...refuseRetiredRunners(seating, seatingErrors));
  return decoded;
}

export function admitGuildConfig(
  raw: unknown,
): Result.Result<AdmittedGuildConfig, readonly ConfigValidationError[]> {
  if (!isPlainRecord(raw)) {
    return Result.fail([
      {
        stage: "schema",
        path: [],
        code: "InvalidRoot",
        reason: "Configuration root must be a plain JSON object",
        fix: 'Pass an object with { format: "telar-guild.config/1", seating, accounts, areas, projects }',
      },
    ]);
  }

  const errors: ConfigValidationError[] = [];
  for (const key of Object.keys(raw)) {
    if (!ROOT_KEYS.has(key)) {
      errors.push({
        stage: "schema",
        path: [key],
        code: "UnexpectedField",
        reason: `Unknown top-level configuration field "${key}"`,
        fix: `Remove "${key}". Allowed top-level fields are ${[...ROOT_KEYS].join(", ")}`,
      });
    }
  }

  const format = decodeSection(decFormat, ownProp(raw, "format"), ["format"], errors);
  const federation = Object.hasOwn(raw, "federation")
    ? decodeSection(decFederation, raw["federation"], ["federation"], errors)
    : undefined;
  const slots: GuildSlotsConfig | undefined = Object.hasOwn(raw, "slots")
    ? decodeSection(decSlots, raw["slots"], ["slots"], errors)
    : undefined;
  const { improvements, defaultsOverrides } = decodeSettings(raw, errors);
  const sendHook = Object.hasOwn(raw, "sendHook")
    ? decodeSection(decSendHook, raw["sendHook"], ["sendHook"], errors)
    : undefined;
  let seating: SeatingConfig | undefined;
  if (!Object.hasOwn(raw, "seating")) {
    errors.push({
      stage: "schema",
      path: ["seating"],
      code: "MissingField",
      reason: 'Missing required top-level object "seating"',
      fix: "Add seating mapping each role to { provider, model, effort }",
    });
  } else {
    seating = decodeSeating(raw["seating"], errors);
  }

  const accounts = decodeArrayItems<AccountConfig>(raw, "accounts", decAccount, errors);
  const routing = Object.hasOwn(raw, "routing")
    ? decodeArrayItems<RoutingRule>(raw, "routing", decRoutingRule, errors)
    : undefined;
  const areas = decodeArrayItems<AreaConfig>(raw, "areas", decArea, errors);
  const projectDrafts = decodeArrayItems<ProjectDraft>(raw, "projects", decProject, errors);
  const openings = Object.hasOwn(raw, "initialCases")
    ? decodeArrayItems<GuildOpening>(raw, "initialCases", decOpening, errors)
    : undefined;

  const addSem = (
    path: readonly ConfigPathSegment[],
    code: ConfigValidationErrorCode,
    reason: string,
    fix: string,
  ): void => {
    errors.push(semErr(path, code, reason, fix));
  };
  const trackDup = (
    seen: Set<string>,
    id: string,
    path: readonly ConfigPathSegment[],
    code: ConfigValidationErrorCode,
    reason: string,
    fix: string,
  ): void => {
    if (seen.has(id)) addSem(path, code, reason, fix);
    seen.add(id);
  };

  const seenAreas = new Set<string>();
  for (const [idx, area] of areas) {
    trackDup(
      seenAreas,
      area.id,
      ["areas", idx, "id"],
      "DuplicateAreaId",
      `Duplicate area id "${area.id}"`,
      `Rename area at areas[${idx}] to a unique AreaId`,
    );
  }
  const declaredAreasList = [...seenAreas].toSorted().join(", ") || "(none declared)";
  const singleArea = areas.length === 1 ? areas[0]?.[1].id : undefined;
  const missingAreaFix =
    seenAreas.size > 0
      ? `Use one of the declared areas: ${declaredAreasList}`
      : 'Add required field "area"';

  const composedProjects: [number, ProjectConfigData][] = [];
  for (const [idx, draft] of projectDrafts) {
    const composed = composeProjectDraft(draft, {
      pathPrefix: ["projects", idx],
      ...(singleArea !== undefined ? { defaultArea: singleArea } : {}),
      areaFix: missingAreaFix,
    });
    if (Result.isSuccess(composed)) composedProjects.push([idx, composed.success]);
    else errors.push(...composed.failure);
  }

  const seenAccounts = new Set<string>();
  const accountsById = new Map<string, AccountConfig>();
  const accountProviders = new Set<string>();
  for (const [idx, acct] of accounts) {
    trackDup(
      seenAccounts,
      acct.id,
      ["accounts", idx, "id"],
      "DuplicateAccountId",
      `Duplicate account id "${acct.id}"`,
      `Rename account at accounts[${idx}] to a unique AccountId`,
    );
    if (!accountsById.has(acct.id)) accountsById.set(acct.id, acct);
    accountProviders.add(acct.provider);
    acct.allowedAreas?.forEach((aId, aIdx) => {
      if (!seenAreas.has(aId)) {
        addSem(
          ["accounts", idx, "allowedAreas", aIdx],
          "UnknownArea",
          `Account "${acct.id}" references undeclared area "${aId}"`,
          `Use one of the declared areas: ${declaredAreasList}`,
        );
      }
    });
  }

  const providerList = [...accountProviders].toSorted().join(", ") || "(none configured)";
  if (seating !== undefined) {
    for (const role of GUILD_ROLE_NAMES) {
      const entry = seating[role];
      if (entry === undefined) continue;
      if (!accountProviders.has(entry.provider)) {
        addSem(
          ["seating", role, "provider"],
          "MissingProviderAccount",
          `Role "${role}" uses provider "${entry.provider}" which has no configured account`,
          `Add an account for "${entry.provider}" or use a configured provider: ${providerList}`,
        );
      }
      if (entry.fallback !== undefined && !accountProviders.has(entry.fallback.provider)) {
        addSem(
          ["seating", role, "fallback", "provider"],
          "MissingProviderAccount",
          `Role "${role}" fallback uses provider "${entry.fallback.provider}" which has no configured account`,
          `Add an account for "${entry.fallback.provider}" or use a configured provider: ${providerList}`,
        );
      }
    }
  }

  const definedProtocolsList = GUILD_PROJECT_PROTOCOL_NAMES.join(", ");
  const seenProjects = new Set<string>();
  const projectAreaById = new Map<string, AreaId>();
  const firstRepoDecl = new Map<
    string,
    {
      readonly remote: string;
      readonly projectId: string;
      readonly measureCommand: readonly string[] | undefined;
    }
  >();
  const seenWorkspaceCacheFiles = new Map<
    string,
    { readonly repoId: string; readonly projectId: string; readonly content: string }
  >();
  let firstProdObserverKind:
    | { readonly kind: "Endpoint" | "LogQuery"; readonly projectId: string }
    | undefined;
  const validatedProjects: [
    number,
    ProjectConfigData,
    readonly [GuildProjectProtocol, ...GuildProjectProtocol[]],
  ][] = [];
  for (const [idx, proj] of composedProjects) {
    trackDup(
      seenProjects,
      proj.id,
      ["projects", idx, "id"],
      "DuplicateProjectId",
      `Duplicate project id "${proj.id}"`,
      `Rename project at projects[${idx}] to a unique ProjectId`,
    );
    if (!projectAreaById.has(proj.id)) projectAreaById.set(proj.id, proj.area);
    if (!seenAreas.has(proj.area)) {
      addSem(
        ["projects", idx, "area"],
        "UnknownArea",
        `Project "${proj.id}" references undeclared area "${proj.area}"`,
        `Use one of the declared areas: ${declaredAreasList}`,
      );
    }
    if (proj.productionReady && !proj.repos.some((r) => isLiveProductionCheck(r.productionCheck))) {
      addSem(
        ["projects", idx, "productionReady"],
        "MissingLiveProductionCheck",
        `Project "${proj.id}" is marked productionReady but every repo is NotProductionReady`,
        "Add a live productionCheck (Endpoint, LogQuery, or AgentJudgment) to at least one repo or set productionReady: false",
      );
    }
    const validProtocols: GuildProjectProtocol[] = [];
    proj.protocols.forEach((proto, pIdx) => {
      if (isGuildProjectProtocol(proto)) {
        validProtocols.push(proto);
      } else {
        addSem(
          ["projects", idx, "protocols", pIdx],
          "UnknownProtocol",
          `Project "${proj.id}" declares unknown protocol "${proto}"`,
          `Use one of the defined project protocols: ${definedProtocolsList}`,
        );
      }
    });
    const [firstValidProto, ...restValidProtos] = validProtocols;
    if (validProtocols.length === proj.protocols.length && firstValidProto !== undefined) {
      validatedProjects.push([idx, proj, [firstValidProto, ...restValidProtos]]);
    }
    if (!proj.protocols.includes("outcome")) {
      addSem(
        ["projects", idx, "protocols"],
        "MissingOutcomeProtocol",
        `Project "${proj.id}" must allow the "outcome" protocol`,
        'Include "outcome" in projects[*].protocols or use a project kind supplying it',
      );
    }
    const seenRepos = new Set<string>();
    for (const [rIdx, repo] of proj.repos.entries()) {
      const dupInProject = seenRepos.has(repo.id);
      trackDup(
        seenRepos,
        repo.id,
        ["projects", idx, "repos", rIdx, "id"],
        "DuplicateRepoId",
        `Duplicate repo id "${repo.id}" in project "${proj.id}"`,
        `Rename repo at projects[${idx}].repos[${rIdx}] to a unique RepoId`,
      );
      if (!dupInProject) {
        const existing = firstRepoDecl.get(repo.id);
        if (existing === undefined) {
          firstRepoDecl.set(repo.id, {
            remote: repo.remote,
            projectId: proj.id,
            measureCommand: repo.measureCommand,
          });
        } else if (existing.remote !== repo.remote) {
          addSem(
            ["projects", idx, "repos", rIdx, "id"],
            "DuplicateRepoId",
            `Repo id "${repo.id}" in project "${proj.id}" uses remote "${repo.remote}", which conflicts with "${existing.remote}" in project "${existing.projectId}"`,
            "Rename one of the repos",
          );
        } else {
          const firstMeasure = renderMeasureCommand(existing.measureCommand);
          const thisMeasure = renderMeasureCommand(repo.measureCommand);
          if (firstMeasure !== thisMeasure) {
            addSem(
              ["projects", idx, "repos", rIdx, "measureCommand"],
              "ConflictingRepoMeasureCommand",
              `Repo "${repo.id}" is declared by project "${existing.projectId}" with measureCommand ${firstMeasure} and by project "${proj.id}" with measureCommand ${thisMeasure}`,
              `Set the same measureCommand on repo "${repo.id}" in projects "${existing.projectId}" and "${proj.id}", or remove it from both`,
            );
          }
        }
      }
      const remoteKind = classifyRepoRemote(repo.remote);
      if (remoteKind["_tag"] === "InvalidGitHub") {
        addSem(
          ["projects", idx, "repos", rIdx, "remote"],
          "InvalidRepoRemote",
          `remote ${repo.remote} is on github.com but not <owner>/<name>`,
          "write it as git@github.com:<owner>/<name>.git",
        );
      } else if (repo.ci["_tag"] === "Checks" && remoteKind["_tag"] !== "GitHub") {
        addSem(
          ["projects", idx, "repos", rIdx, "remote"],
          "InvalidRepoRemote",
          `Repo "${repo.id}" declares CI checks but remote "${repo.remote}" is not a github.com remote`,
          'Set remote to a github.com SSH or HTTPS git URL (e.g. "git@github.com:owner/repo.git", "https://github.com/owner/repo.git", or "ssh://git@github.com/owner/repo.git"), or set ci to NotApplicable',
        );
      }
      if (repo.ci["_tag"] === "Checks") {
        const { requiredChecks, requiredPrefixes, allReported, minChecks } = repo.ci;
        if (
          requiredChecks === undefined &&
          requiredPrefixes === undefined &&
          allReported !== true
        ) {
          addSem(
            ["projects", idx, "repos", rIdx, "ci"],
            "InvalidValue",
            `Repo "${repo.id}" CI Checks config must declare at least one of requiredChecks, requiredPrefixes, or allReported: true`,
            'Set requiredChecks, requiredPrefixes, or allReported: true on repo.ci, or set ci to { _tag: "NotApplicable", reason: "..." }',
          );
        }
        if (minChecks !== undefined && allReported !== true) {
          addSem(
            ["projects", idx, "repos", rIdx, "ci", "minChecks"],
            "InvalidValue",
            `Repo "${repo.id}" sets ci.minChecks without allReported: true`,
            "Set allReported: true alongside minChecks or remove minChecks",
          );
        }
      }
      repo.workspaceCacheFiles?.forEach((file, fIdx) => {
        const firstSeg = file.path.split("/")[0] ?? "";
        if (/^s-\d+$/.test(firstSeg)) {
          addSem(
            ["projects", idx, "repos", rIdx, "workspaceCacheFiles", fIdx, "path"],
            "InvalidValue",
            `Repo "${repo.id}" workspaceCacheFiles path "${file.path}" overlaps managed seat directory "${firstSeg}"`,
            'Place workspaceCacheFiles outside managed seat directories (s-<digits>), for example ".cargo/config.toml"',
          );
          return;
        }
        const existing = seenWorkspaceCacheFiles.get(file.path);
        if (existing !== undefined) {
          const identicalRendered =
            existing.content === file.content &&
            (existing.repoId === repo.id || !file.content.includes("{{cache}}"));
          if (!identicalRendered) {
            const sameRepo = existing.repoId === repo.id && existing.projectId === proj.id;
            addSem(
              ["projects", idx, "repos", rIdx, "workspaceCacheFiles", fIdx, "path"],
              "ConflictingWorkspaceCacheFile",
              sameRepo
                ? `Repo "${repo.id}" declares conflicting workspaceCacheFiles entries for path "${file.path}"`
                : `Repo "${repo.id}" in project "${proj.id}" declares workspaceCacheFiles path "${file.path}", which conflicts with repo "${existing.repoId}" in project "${existing.projectId}" (both write roots/workspaces/${file.path} with different rendered content)`,
              sameRepo
                ? `Keep only one workspaceCacheFiles entry for "${file.path}" on repo "${repo.id}"`
                : `Use distinct paths under roots/workspaces, remove one duplicate cache file entry for "${file.path}", or use an identical repo-independent template without "{{cache}}"`,
            );
          }
          return;
        }
        let prefixConflict = false;
        for (const [existingPath, prior] of seenWorkspaceCacheFiles) {
          if (
            file.path.startsWith(`${existingPath}/`) ||
            existingPath.startsWith(`${file.path}/`)
          ) {
            prefixConflict = true;
            const sameRepo = prior.repoId === repo.id && prior.projectId === proj.id;
            addSem(
              ["projects", idx, "repos", rIdx, "workspaceCacheFiles", fIdx, "path"],
              "ConflictingWorkspaceCacheFile",
              sameRepo
                ? `Repo "${repo.id}" declares overlapping workspaceCacheFiles paths "${existingPath}" and "${file.path}" (a path cannot be both a file and a parent directory)`
                : `Repo "${repo.id}" in project "${proj.id}" declares workspaceCacheFiles path "${file.path}", which overlaps "${existingPath}" declared by repo "${prior.repoId}" in project "${prior.projectId}" (a path cannot be both a file and a parent directory)`,
              `Remove or rename one of "${existingPath}" and "${file.path}" so neither path is a directory prefix of the other`,
            );
            break;
          }
        }
        if (!prefixConflict) {
          seenWorkspaceCacheFiles.set(file.path, {
            repoId: repo.id,
            projectId: proj.id,
            content: file.content,
          });
        }
      });
      if (
        repo.productionCheck["_tag"] === "Endpoint" &&
        parseHttpEndpointUrl(repo.productionCheck.url) === undefined
      ) {
        addSem(
          ["projects", idx, "repos", rIdx, "productionCheck", "url"],
          "InvalidEndpointUrl",
          `Endpoint productionCheck for repo "${repo.id}" has invalid http(s) URL "${repo.productionCheck.url}"`,
          'Set productionCheck.url to a valid http:// or https:// URL with a host (e.g. "https://api.example.com/health")',
        );
      }
      const seenMeasures = new Set<string>();
      repo.measures.forEach((m, mIdx) => {
        trackDup(
          seenMeasures,
          m.id,
          ["projects", idx, "repos", rIdx, "measures", mIdx, "id"],
          "DuplicateMeasureId",
          `Duplicate measure id "${m.id}" in repo "${repo.id}"`,
          `Remove or rename the duplicate measure "${m.id}"`,
        );
      });
    }
    if (proj.productionReady) {
      const checkRepoIdx = proj.repos.findIndex(
        (r) => r.productionCheck["_tag"] === "Endpoint" || r.productionCheck["_tag"] === "LogQuery",
      );
      if (checkRepoIdx >= 0) {
        const checkKind = proj.repos[checkRepoIdx]?.productionCheck["_tag"];
        if (checkKind === "Endpoint" || checkKind === "LogQuery") {
          if (firstProdObserverKind === undefined) {
            firstProdObserverKind = { kind: checkKind, projectId: proj.id };
          } else if (firstProdObserverKind.kind !== checkKind) {
            addSem(
              ["projects", idx, "repos", checkRepoIdx, "productionCheck"],
              "MixedProductionCheckObservers",
              `Project "${proj.id}" uses ${checkKind} while project "${firstProdObserverKind.projectId}" uses ${firstProdObserverKind.kind}; production.seen cannot mix Endpoint and LogQuery observers in one installation`,
              `Use ${firstProdObserverKind.kind} across check-based productionReady projects, or switch one project to AgentJudgment`,
            );
          }
        }
      }
    }
  }

  const declaredProjectsList = [...seenProjects].toSorted().join(", ") || "(none declared)";
  const declaredAccountsList = [...seenAccounts].toSorted().join(", ") || "(none declared)";
  const seenRoutingScopes = new Map<string, number>();
  for (const [idx, rule] of routing ?? []) {
    const { match, prefer, fallback } = rule;
    const scopeKey = JSON.stringify([
      match.area ?? null,
      match.project ?? null,
      match.topicKind ?? null,
      match.role ?? null,
      match.maxEstimatedLines ?? null,
    ]);
    const priorIdx = seenRoutingScopes.get(scopeKey);
    if (priorIdx !== undefined) {
      addSem(
        ["routing", idx, "match"],
        "DuplicateRoutingScope",
        `Duplicate routing match scope at routing[${idx}] (already declared at routing[${priorIdx}])`,
        `Remove or narrow the duplicate routing rule at routing[${idx}] so every rule has a unique match scope`,
      );
    } else {
      seenRoutingScopes.set(scopeKey, idx);
    }

    const targetAreas: AreaId[] = [];
    if (match.area !== undefined) {
      if (!seenAreas.has(match.area)) {
        addSem(
          ["routing", idx, "match", "area"],
          "UnknownArea",
          `Routing rule at routing[${idx}] references undeclared area "${match.area}"`,
          `Use one of the declared areas: ${declaredAreasList}`,
        );
      } else {
        targetAreas.push(match.area);
      }
    }
    if (match.project !== undefined) {
      const projectArea = projectAreaById.get(match.project);
      if (projectArea === undefined) {
        addSem(
          ["routing", idx, "match", "project"],
          "UnknownProject",
          `Routing rule at routing[${idx}] references undeclared project "${match.project}"`,
          `Use one of the declared projects: ${declaredProjectsList}`,
        );
      } else if (seenAreas.has(projectArea) && !targetAreas.includes(projectArea)) {
        targetAreas.push(projectArea);
      }
    }

    const checkTarget = (
      target: RouteTarget,
      path: readonly ConfigPathSegment[],
      label: string,
    ): void => {
      const acct = accountsById.get(target.account);
      if (acct === undefined) {
        addSem(
          path,
          "UnknownAccount",
          `${label} references undeclared account "${target.account}"`,
          `Use one of the declared accounts: ${declaredAccountsList}`,
        );
        return;
      }
      if (acct.allowedAreas === undefined) return;
      for (const area of targetAreas) {
        if (!acct.allowedAreas.includes(area)) {
          addSem(
            path,
            "DisallowedAccountArea",
            `Account "${acct.id}" is not allowed in area "${area}" (allowedAreas: ${acct.allowedAreas.join(", ") || "(none)"})`,
            `Add "${area}" to accounts["${acct.id}"].allowedAreas or route to an account permitted in area "${area}"`,
          );
        }
      }
    };

    checkTarget(prefer, ["routing", idx, "prefer", "account"], `Routing rule at routing[${idx}]`);
    fallback?.forEach((fb, fbIdx) => {
      checkTarget(
        fb,
        ["routing", idx, "fallback", fbIdx, "account"],
        `Routing rule at routing[${idx}] fallback[${fbIdx}]`,
      );
    });
  }

  for (const [idx, opening] of openings ?? []) {
    if ("area" in opening) {
      if (!seenAreas.has(opening.area)) {
        addSem(
          ["initialCases", idx, "area"],
          "UnknownArea",
          `Conversation "${opening.title}" opens in undeclared area "${opening.area}"`,
          `Use one of the declared areas: ${declaredAreasList}`,
        );
      }
    } else if (!seenProjects.has(opening.project)) {
      addSem(
        ["initialCases", idx, "project"],
        "UnknownProject",
        `Outcome "${opening.title}" names undeclared project "${opening.project}"`,
        `Use one of the declared projects: ${declaredProjectsList}`,
      );
    }
  }

  if (errors.length > 0 || format === undefined || seating === undefined) {
    return Result.fail(errors);
  }

  const resolvedDefaults = decodeSection(
    decResolvedDefaults,
    { ...GUILD_DEFAULT_SETTINGS, ...improvements, ...defaultsOverrides },
    ["defaults"],
    errors,
  );
  const checkedProjects: AdmittedProjectData[] = [];
  for (const [idx, proj, protocols] of validatedProjects) {
    const checked = decodeSection(decResolvedProject, proj, ["projects", idx], errors);
    if (checked !== undefined) checkedProjects.push({ ...checked, protocols });
  }
  if (errors.length > 0 || resolvedDefaults === undefined) {
    return Result.fail(errors);
  }
  const resolvedData: GuildConfigData = {
    format,
    federation: federation ?? false,
    ...(slots !== undefined ? { slots } : {}),
    ...improvements,
    defaults: resolvedDefaults,
    ...(sendHook !== undefined ? { sendHook } : {}),
    seating,
    accounts: accounts.map(([, a]) => a),
    ...(routing !== undefined ? { routing: routing.map(([, r]) => r) } : {}),
    areas: areas.map(([, a]) => a),
    projects: checkedProjects,
    ...(openings !== undefined ? { initialCases: openings.map(([, o]) => o) } : {}),
  };
  const admittedProjects = resolvedData.projects.map((p) => {
    const repos = p.repos.map((r) => {
      const handle = new AdmittedRepo(r);
      admittedRepos.add(handle);
      return handle;
    });
    const [firstRepo, ...restRepos] = repos;
    if (firstRepo === undefined) {
      throw new Error(`Invariant violation: project ${p.id} has no repos`);
    }
    return new AdmittedProject(p, [firstRepo, ...restRepos]);
  });
  const rawInput: GuildConfigInput = {
    format,
    ...(federation !== undefined ? { federation } : {}),
    ...(slots !== undefined ? { slots } : {}),
    ...improvements,
    ...(defaultsOverrides !== undefined ? { defaults: defaultsOverrides } : {}),
    ...(sendHook !== undefined ? { sendHook } : {}),
    seating,
    accounts: accounts.map(([, a]) => a),
    ...(routing !== undefined ? { routing: routing.map(([, r]) => r) } : {}),
    areas: areas.map(([, a]) => a),
    projects: projectDrafts.map(([, d]) => d),
    ...(openings !== undefined ? { initialCases: openings.map(([, o]) => o) } : {}),
  };
  const admitted = new AdmittedGuildConfig(resolvedData, admittedProjects, rawInput);
  admittedGuildConfigs.add(admitted);
  return Result.succeed(admitted);
}

export function getAdmittedProject(
  config: AdmittedGuildConfig,
  id: ProjectId,
): AdmittedProject | undefined {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError("Expected an AdmittedGuildConfig produced by admitGuildConfig");
  }
  return config.projects.find((p) => p.data.id === id);
}

export function getAdmittedRepo(
  config: AdmittedGuildConfig,
  pId: ProjectId,
  rId: RepoId,
): AdmittedRepo | undefined {
  return getAdmittedProject(config, pId)?.repos.find((r) => r.data.id === rId);
}

const decImprovements = Schema.decodeUnknownResult(Schema.Struct(improvementFields));
const decDefaults = Schema.decodeUnknownResult(ScopedSettingsSchema);
function decodeSettings(raw: Readonly<Record<string, unknown>>, errors: ConfigValidationError[]) {
  const impEntries = Object.keys(improvementFields)
    .filter((k) => Object.hasOwn(raw, k))
    .map((k) => [k, raw[k]]);
  return {
    improvements: decodeSection(decImprovements, Object.fromEntries(impEntries), [], errors),
    defaultsOverrides: Object.hasOwn(raw, "defaults")
      ? decodeSection(decDefaults, raw["defaults"], ["defaults"], errors)
      : undefined,
  };
}
