import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import { composeProjectDraft } from "./kinds.ts";
import {
  AccountConfigSchema,
  AdmittedGuildConfig,
  AdmittedProject,
  AdmittedRepo,
  AreaConfigSchema,
  GUILD_DEFAULT_SETTINGS,
  GuildConfigFormatSchema,
  ProjectDraftSchema,
  ScopedSettingsSchema,
  SeatingConfigSchema,
  isAdmittedGuildConfig,
  isLiveProductionCheck,
  type AccountConfig,
  type AreaConfig,
  type ConfigPathSegment,
  type ConfigValidationError,
  type GuildConfigData,
  type GuildConfigInput,
  type ProjectConfigData,
  type ProjectDraft,
  type ProjectId,
  type RepoId,
  type ResolvedSettings,
  type ScopedSettings,
  type SeatingConfig,
} from "./schema.ts";

const ROOT_KEYS = new Set(["format", "defaults", "seating", "accounts", "areas", "projects"]);
const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;
const formatIssue = SchemaIssue.makeFormatterDefault();

const decFormat = Schema.decodeUnknownResult(GuildConfigFormatSchema);
const decDefaults = Schema.decodeUnknownResult(ScopedSettingsSchema);
const decSeating = Schema.decodeUnknownResult(SeatingConfigSchema);
const decAccount = Schema.decodeUnknownResult(AccountConfigSchema);
const decArea = Schema.decodeUnknownResult(AreaConfigSchema);
const decProject = Schema.decodeUnknownResult(ProjectDraftSchema);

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

function fixForSchemaIssue(code: string, path: readonly ConfigPathSegment[]): string {
  const leaf = path.at(-1);
  if (code === "MissingField") return `Add required field "${String(leaf ?? "value")}"`;
  if (code === "UnexpectedField") return `Remove unsupported field "${String(leaf ?? "value")}"`;
  if (leaf === "cap") return "Set account cap to a finite number in (0, 1]";
  if (leaf === "secretRef") return "Set secretRef to a non-empty trimmed reference string";
  if (leaf === "spendCapUsd") return "Set spendCapUsd to a finite number greater than 0";
  if (leaf === "format") return 'Set format to "telar-guild.config/1"';
  return `Provide a valid value for "${path.join(".") || "root"}" matching the configuration schema`;
}

function flattenIssue(
  issue: SchemaIssue.Issue,
  path: readonly ConfigPathSegment[],
  out: ConfigValidationError[],
): void {
  const tag = issue["_tag"];
  if (tag === "Pointer") {
    const next = [...path, ...issue.path.map(toPathSegment)];
    flattenIssue(issue.issue, next, out);
    return;
  }
  if (tag === "Composite") {
    for (const child of issue.issues) flattenIssue(child, path, out);
    return;
  }
  if (tag === "Filter" || tag === "Encoding") {
    const reason = formatIssue(issue);
    out.push({
      stage: "schema",
      path,
      code: "InvalidValue",
      reason,
      fix: fixForSchemaIssue("InvalidValue", path),
    });
    return;
  }
  if (tag === "AnyOf") {
    const deeper = issue.issues.find((c) => c["_tag"] === "Pointer" || c["_tag"] === "Composite");
    if (deeper !== undefined) {
      flattenIssue(deeper, path, out);
      return;
    }
    const reason = formatIssue(issue);
    out.push({
      stage: "schema",
      path,
      code: "InvalidValue",
      reason,
      fix: fixForSchemaIssue("InvalidValue", path),
    });
    return;
  }
  const code =
    tag === "MissingKey"
      ? "MissingField"
      : tag === "UnexpectedKey"
        ? "UnexpectedField"
        : tag === "InvalidType"
          ? "InvalidType"
          : "InvalidValue";
  out.push({
    stage: "schema",
    path,
    code,
    reason: formatIssue(issue),
    fix: fixForSchemaIssue(code, path),
  });
}

function decodeSection<T>(
  decoder: (input: unknown, opts?: typeof DECODE_OPTS) => Result.Result<T, Schema.SchemaError>,
  input: unknown,
  path: readonly ConfigPathSegment[],
  errors: ConfigValidationError[],
): T | undefined {
  const res = decoder(input, DECODE_OPTS);
  if (Result.isSuccess(res)) return res.success;
  flattenIssue(res.failure.issue, path, errors);
  return undefined;
}

function mergeDefaults(overrides: ScopedSettings | undefined): ResolvedSettings {
  if (overrides === undefined) return GUILD_DEFAULT_SETTINGS;
  return {
    maxReopenRounds: overrides.maxReopenRounds ?? GUILD_DEFAULT_SETTINGS.maxReopenRounds,
    maxOpenProposals: overrides.maxOpenProposals ?? GUILD_DEFAULT_SETTINGS.maxOpenProposals,
    maxExchangesPerConversation:
      overrides.maxExchangesPerConversation ?? GUILD_DEFAULT_SETTINGS.maxExchangesPerConversation,
    allowNoRegressionOverride:
      overrides.allowNoRegressionOverride ?? GUILD_DEFAULT_SETTINGS.allowNoRegressionOverride,
    requireDesignReview:
      overrides.requireDesignReview ?? GUILD_DEFAULT_SETTINGS.requireDesignReview,
    spendCapUsd: overrides.spendCapUsd ?? GUILD_DEFAULT_SETTINGS.spendCapUsd,
  };
}

function semErr(
  path: readonly ConfigPathSegment[],
  code: string,
  reason: string,
  fix: string,
): ConfigValidationError {
  return { stage: "semantic", path, code, reason, fix };
}

function decodeArrayItems<T>(
  root: Readonly<Record<string, unknown>>,
  key: string,
  decoder: (input: unknown, opts?: typeof DECODE_OPTS) => Result.Result<T, Schema.SchemaError>,
  errors: ConfigValidationError[],
): readonly (readonly [number, T])[] {
  if (!Object.hasOwn(root, key) || root[key] === undefined) {
    errors.push({
      stage: "schema",
      path: [key],
      code: "MissingField",
      reason: `Missing required top-level array "${key}"`,
      fix: `Add "${key}: []" to the configuration`,
    });
    return [];
  }
  const raw = root[key];
  if (!Array.isArray(raw)) {
    errors.push({
      stage: "schema",
      path: [key],
      code: "InvalidType",
      reason: `Expected "${key}" to be an array`,
      fix: `Set "${key}" to an array of ${key} entries`,
    });
    return [];
  }
  const decoded: [number, T][] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = decodeSection(decoder, raw[i], [key, i], errors);
    if (item !== undefined) decoded.push([i, item]);
  }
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
        fix: `Remove "${key}"; allowed top-level fields are format, defaults, seating, accounts, areas, projects`,
      });
    }
  }

  const format = decodeSection(decFormat, ownProp(raw, "format"), ["format"], errors);
  const rawDefaults = ownProp(raw, "defaults");
  const defaultsOverrides =
    rawDefaults !== undefined
      ? decodeSection(decDefaults, rawDefaults, ["defaults"], errors)
      : undefined;
  const rawSeating = ownProp(raw, "seating");
  let seating: SeatingConfig | undefined;
  if (rawSeating === undefined) {
    errors.push({
      stage: "schema",
      path: ["seating"],
      code: "MissingField",
      reason: 'Missing required top-level object "seating"',
      fix: "Add seating mapping each role to { provider, model, effort }",
    });
  } else {
    seating = decodeSection(decSeating, rawSeating, ["seating"], errors);
  }

  const accounts = decodeArrayItems<AccountConfig>(raw, "accounts", decAccount, errors);
  const areas = decodeArrayItems<AreaConfig>(raw, "areas", decArea, errors);
  const projectDrafts = decodeArrayItems<ProjectDraft>(raw, "projects", decProject, errors);

  const composedProjects: [number, ProjectConfigData][] = [];
  for (const [idx, draft] of projectDrafts) {
    const composed = composeProjectDraft(draft, { pathPrefix: ["projects", idx] });
    if (Result.isSuccess(composed)) composedProjects.push([idx, composed.success]);
    else errors.push(...composed.failure);
  }

  const seenAreas = new Set<string>();
  for (const [idx, area] of areas) {
    if (seenAreas.has(area.id)) {
      errors.push(
        semErr(
          ["areas", idx, "id"],
          "DuplicateAreaId",
          `Duplicate area id "${area.id}"`,
          `Rename area at areas[${idx}] to a unique AreaId`,
        ),
      );
    }
    seenAreas.add(area.id);
  }
  const declaredAreasList = [...seenAreas].toSorted().join(", ") || "(none declared)";

  const seenAccounts = new Set<string>();
  const accountProviders = new Set<string>();
  for (const [idx, acct] of accounts) {
    if (seenAccounts.has(acct.id)) {
      errors.push(
        semErr(
          ["accounts", idx, "id"],
          "DuplicateAccountId",
          `Duplicate account id "${acct.id}"`,
          `Rename account at accounts[${idx}] to a unique AccountId`,
        ),
      );
    }
    seenAccounts.add(acct.id);
    accountProviders.add(acct.provider);
    if (acct.allowedAreas !== undefined) {
      acct.allowedAreas.forEach((aId, aIdx) => {
        if (!seenAreas.has(aId)) {
          errors.push(
            semErr(
              ["accounts", idx, "allowedAreas", aIdx],
              "UnknownArea",
              `Account "${acct.id}" references undeclared area "${aId}"`,
              `Use one of the declared areas: ${declaredAreasList}`,
            ),
          );
        }
      });
    }
  }

  const providerList = [...accountProviders].toSorted().join(", ") || "(none configured)";
  if (seating !== undefined) {
    for (const [role, entry] of Object.entries(seating)) {
      if (!accountProviders.has(entry.provider)) {
        errors.push(
          semErr(
            ["seating", role, "provider"],
            "MissingProviderAccount",
            `Role "${role}" uses provider "${entry.provider}" which has no configured account`,
            `Add an account for "${entry.provider}" or use a configured provider: ${providerList}`,
          ),
        );
      }
      if (entry.fallback !== undefined && !accountProviders.has(entry.fallback.provider)) {
        errors.push(
          semErr(
            ["seating", role, "fallback", "provider"],
            "MissingProviderAccount",
            `Role "${role}" fallback uses provider "${entry.fallback.provider}" which has no configured account`,
            `Add an account for "${entry.fallback.provider}" or use a configured provider: ${providerList}`,
          ),
        );
      }
    }
  }

  const seenProjects = new Set<string>();
  for (const [idx, proj] of composedProjects) {
    if (seenProjects.has(proj.id)) {
      errors.push(
        semErr(
          ["projects", idx, "id"],
          "DuplicateProjectId",
          `Duplicate project id "${proj.id}"`,
          `Rename project at projects[${idx}] to a unique ProjectId`,
        ),
      );
    }
    seenProjects.add(proj.id);

    if (!seenAreas.has(proj.area)) {
      errors.push(
        semErr(
          ["projects", idx, "area"],
          "UnknownArea",
          `Project "${proj.id}" references undeclared area "${proj.area}"`,
          `Use one of the declared areas: ${declaredAreasList}`,
        ),
      );
    }

    if (proj.productionReady && !proj.repos.some((r) => isLiveProductionCheck(r.productionCheck))) {
      errors.push(
        semErr(
          ["projects", idx, "productionReady"],
          "MissingLiveProductionCheck",
          `Project "${proj.id}" is marked productionReady but every repo is NotProductionReady`,
          "Add a live productionCheck (Endpoint, LogQuery, or AgentJudgment) to at least one repo or set productionReady: false",
        ),
      );
    }

    const seenRepos = new Set<string>();
    proj.repos.forEach((repo, rIdx) => {
      if (seenRepos.has(repo.id)) {
        errors.push(
          semErr(
            ["projects", idx, "repos", rIdx, "id"],
            "DuplicateRepoId",
            `Duplicate repo id "${repo.id}" in project "${proj.id}"`,
            `Rename repo at projects[${idx}].repos[${rIdx}] to a unique RepoId`,
          ),
        );
      }
      seenRepos.add(repo.id);
      const seenMeasures = new Set<string>();
      repo.measures.forEach((m, mIdx) => {
        if (seenMeasures.has(m.id)) {
          errors.push(
            semErr(
              ["projects", idx, "repos", rIdx, "measures", mIdx, "id"],
              "DuplicateMeasureId",
              `Duplicate measure id "${m.id}" in repo "${repo.id}"`,
              `Remove or rename the duplicate measure "${m.id}"`,
            ),
          );
        }
        seenMeasures.add(m.id);
      });
    });
  }

  if (errors.length > 0 || format === undefined || seating === undefined) {
    return Result.fail(errors);
  }

  const resolvedData: GuildConfigData = {
    format,
    defaults: mergeDefaults(defaultsOverrides),
    seating,
    accounts: accounts.map(([, a]) => a),
    areas: areas.map(([, a]) => a),
    projects: composedProjects.map(([, p]) => p),
  };
  const admittedProjects = resolvedData.projects.map((p) => {
    const [firstRepo, ...restRepos] = p.repos.map((r) => new AdmittedRepo(r));
    if (firstRepo === undefined) {
      throw new Error(`Invariant violation: project ${p.id} has no repos`);
    }
    return new AdmittedProject(p, [firstRepo, ...restRepos]);
  });
  const rawInput: GuildConfigInput = {
    format,
    ...(defaultsOverrides !== undefined ? { defaults: defaultsOverrides } : {}),
    seating,
    accounts: accounts.map(([, a]) => a),
    areas: areas.map(([, a]) => a),
    projects: projectDrafts.map(([, d]) => d),
  };
  return Result.succeed(new AdmittedGuildConfig(resolvedData, admittedProjects, rawInput));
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
  const project = getAdmittedProject(config, pId);
  return project?.repos.find((r) => r.data.id === rId);
}
