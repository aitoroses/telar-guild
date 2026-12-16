import * as Result from "effect/Result";
import {
  deepFreeze,
  kindId,
  measureId,
  type AreaId,
  type ConfigPathSegment,
  type ConfigValidationError,
  type KindId,
  type MeasureDecl,
  type ProductionCheck,
  type ProjectConfigData,
  type ProjectDraft,
  type RecipeCommand,
  type RepoCiConfig,
  type RepoConfigData,
  type RepoRecipes,
} from "./schema.ts";

export interface ComposedKindDefaults {
  readonly protocols: readonly string[];
  readonly docsPath?: string;
  readonly recipes?: RepoRecipes;
  readonly ci?: RepoCiConfig;
  readonly productionCheck?: ProductionCheck;
  readonly measures: readonly MeasureDecl[];
}
export interface ProjectKindContribution {
  readonly protocols?: readonly string[];
  readonly docsPath?: string;
  readonly recipes?: RepoRecipes;
  readonly ci?: RepoCiConfig;
  readonly productionCheck?: ProductionCheck;
  readonly measures?: readonly MeasureDecl[];
}
export type ProjectKindPreset = (current: ComposedKindDefaults) => ComposedKindDefaults;
export type BuiltInKindName = "service" | "library" | "cli" | "docs" | "monorepo";

const cmd = (command: string): RecipeCommand => ({ _tag: "Command", command });
const na = (reason: string): RecipeCommand => ({ _tag: "NotApplicable", reason });
const EMPTY_DEFAULTS: ComposedKindDefaults = deepFreeze({ protocols: [], measures: [] });

function unionStrings(base: readonly string[], extra: readonly string[]): readonly string[] {
  return [...new Set([...base, ...extra])];
}

function unionMeasures(
  base: readonly MeasureDecl[],
  extra: readonly MeasureDecl[],
): readonly MeasureDecl[] {
  const idxById = new Map<string, number>();
  const out = [...base];
  out.forEach((m, i) => idxById.set(m.id, i));
  for (const item of extra) {
    const idx = idxById.get(item.id);
    if (idx === undefined) {
      idxById.set(item.id, out.length);
      out.push(item);
    } else {
      out[idx] = item;
    }
  }
  return out;
}

function nonEmptyStrings(list: readonly string[]): readonly [string, ...string[]] | undefined {
  const [first, ...rest] = list;
  return first === undefined ? undefined : [first, ...rest];
}

function mergeCi(
  base: RepoCiConfig | undefined,
  next: RepoCiConfig | undefined,
): RepoCiConfig | undefined {
  if (next === undefined) return base;
  if (base !== undefined && base["_tag"] === "Checks" && next["_tag"] === "Checks") {
    const requiredChecks = nonEmptyStrings(
      unionStrings(base.requiredChecks ?? [], next.requiredChecks ?? []),
    );
    const requiredPrefixes = nonEmptyStrings(
      unionStrings(base.requiredPrefixes ?? [], next.requiredPrefixes ?? []),
    );
    const allReported = next.allReported ?? base.allReported;
    const minChecks =
      allReported === true
        ? base.minChecks !== undefined && next.minChecks !== undefined
          ? Math.max(base.minChecks, next.minChecks)
          : (next.minChecks ?? base.minChecks)
        : undefined;
    const exclude = unionStrings(base.exclude ?? [], next.exclude ?? []);
    const workflowRef = next.workflowRef ?? base.workflowRef;
    return {
      _tag: "Checks",
      ...(requiredChecks !== undefined ? { requiredChecks } : {}),
      ...(requiredPrefixes !== undefined ? { requiredPrefixes } : {}),
      ...(allReported !== undefined ? { allReported } : {}),
      ...(minChecks !== undefined ? { minChecks } : {}),
      ...(exclude.length > 0 ? { exclude } : {}),
      ...(workflowRef !== undefined ? { workflowRef } : {}),
    };
  }
  return next;
}

export function defineProjectKind(c: ProjectKindContribution): ProjectKindPreset {
  const frozen = deepFreeze(c);
  return (cur: ComposedKindDefaults): ComposedKindDefaults => {
    const docsPath = frozen.docsPath ?? cur.docsPath;
    const recipes = frozen.recipes ?? cur.recipes;
    const ci = mergeCi(cur.ci, frozen.ci);
    const productionCheck = frozen.productionCheck ?? cur.productionCheck;
    return deepFreeze({
      protocols:
        frozen.protocols !== undefined
          ? unionStrings(cur.protocols, frozen.protocols)
          : cur.protocols,
      measures:
        frozen.measures !== undefined ? unionMeasures(cur.measures, frozen.measures) : cur.measures,
      ...(docsPath !== undefined ? { docsPath } : {}),
      ...(recipes !== undefined ? { recipes } : {}),
      ...(ci !== undefined ? { ci } : {}),
      ...(productionCheck !== undefined ? { productionCheck } : {}),
    });
  };
}

const STANDARD_RECIPES: RepoRecipes = deepFreeze({
  check: cmd("just check"),
  build: cmd("just build"),
  lint: cmd("just lint"),
  typecheck: cmd("just typecheck"),
  test: cmd("just test"),
});
const lower = (id: string, unit: string): MeasureDecl => ({
  id: measureId(id),
  unit,
  better: "lower",
});
const LINT_WARNINGS = lower("lint-warnings", "warnings");
const TEST_DURATION = lower("test-duration", "ms");
const TYPECHECK_MS = lower("typecheck-duration", "ms");
const CLI_BIN_SIZE = lower("cli-binary-size", "bytes");
const BUILD_MS = lower("build-duration", "ms");
const notProd = (reason: string): ProductionCheck => ({ _tag: "NotProductionReady", reason });
const DEFAULT_ALL_REPORTED_CI: RepoCiConfig = deepFreeze({
  _tag: "Checks",
  allReported: true,
  minChecks: 1,
});

// Built-in kinds list only protocols defined today; health and release return in Phase 3.
export const BUILT_IN_PROJECT_KINDS: Readonly<Record<BuiltInKindName, ProjectKindPreset>> =
  Object.freeze({
    service: defineProjectKind({
      protocols: ["outcome"],
      recipes: STANDARD_RECIPES,
      ci: DEFAULT_ALL_REPORTED_CI,
      productionCheck: {
        _tag: "AgentJudgment",
        instructions: "Verify service health and deployed version in production",
      },
      measures: [LINT_WARNINGS, TEST_DURATION],
    }),
    library: defineProjectKind({
      protocols: ["outcome"],
      recipes: STANDARD_RECIPES,
      ci: DEFAULT_ALL_REPORTED_CI,
      productionCheck: notProd("library repo has no standalone deployment"),
      measures: [LINT_WARNINGS, TYPECHECK_MS],
    }),
    cli: defineProjectKind({
      protocols: ["outcome"],
      recipes: STANDARD_RECIPES,
      ci: DEFAULT_ALL_REPORTED_CI,
      productionCheck: notProd("cli repo is distributed as a binary"),
      measures: [LINT_WARNINGS, CLI_BIN_SIZE],
    }),
    docs: defineProjectKind({
      protocols: ["outcome"],
      docsPath: "docs",
      recipes: {
        check: cmd("just check"),
        build: na("docs repo has no compiled build artifact"),
        lint: cmd("just lint"),
        typecheck: na("docs repo has no typechecker"),
        test: na("docs repo has no unit test suite"),
      },
      ci: DEFAULT_ALL_REPORTED_CI,
      productionCheck: notProd("docs repo does not run as a service"),
      measures: [],
    }),
    monorepo: defineProjectKind({
      protocols: ["outcome"],
      recipes: STANDARD_RECIPES,
      ci: DEFAULT_ALL_REPORTED_CI,
      productionCheck: notProd("monorepo packages declare per-repo production checks"),
      measures: [BUILD_MS, TEST_DURATION],
    }),
  });

export const BUILT_IN_KIND_IDS: readonly KindId[] = Object.freeze(
  Object.keys(BUILT_IN_PROJECT_KINDS).map(kindId),
);

export interface ComposeProjectOptions {
  readonly pathPrefix?: readonly ConfigPathSegment[];
  readonly presets?: Readonly<Record<string, ProjectKindPreset>>;
  readonly defaultArea?: AreaId;
  readonly areaFix?: string;
}

function missingErr(
  path: readonly ConfigPathSegment[],
  reason: string,
  fix: string,
): ConfigValidationError {
  return { stage: "composition", path, code: "MissingResolvedField", reason, fix };
}

function resolveRepoDraft(
  repo: ProjectDraft["repos"][number],
  composed: ComposedKindDefaults,
  rp: readonly ConfigPathSegment[],
  errors: ConfigValidationError[],
): RepoConfigData | undefined {
  const docsPath = repo.docsPath ?? composed.docsPath;
  const recipes = repo.recipes ?? composed.recipes;
  const ci = repo.ci ?? composed.ci;
  const productionCheck = repo.productionCheck ?? composed.productionCheck;
  const measures = repo.measures ?? composed.measures;
  const req = (field: string, val: unknown): void => {
    if (val === undefined) {
      errors.push(
        missingErr(
          [...rp, field],
          `Repo "${repo.id}" has no resolved ${field}`,
          `Add a project kind supplying ${field} or set repos[*].${field}`,
        ),
      );
    }
  };
  req("recipes", recipes);
  req("ci", ci);
  req("productionCheck", productionCheck);
  if (recipes === undefined || ci === undefined || productionCheck === undefined) return undefined;
  return {
    id: repo.id,
    remote: repo.remote,
    defaultBranch: repo.defaultBranch,
    ...(repo.idealPath !== undefined ? { idealPath: repo.idealPath } : {}),
    ...(docsPath !== undefined ? { docsPath } : {}),
    ...(repo.releases !== undefined ? { releases: repo.releases } : {}),
    recipes,
    ci,
    productionCheck,
    measures: [...measures],
    ...(repo.measureCommand !== undefined ? { measureCommand: [...repo.measureCommand] } : {}),
    ...(repo.workspaceCacheFiles !== undefined
      ? { workspaceCacheFiles: [...repo.workspaceCacheFiles] }
      : {}),
    ...(repo.overrides !== undefined ? { overrides: repo.overrides } : {}),
  };
}

export function composeProjectDraft(
  draft: ProjectDraft,
  options?: ComposeProjectOptions,
): Result.Result<ProjectConfigData, readonly ConfigValidationError[]> {
  const prefix = options?.pathPrefix ?? [];
  const registry: Readonly<Record<string, ProjectKindPreset>> =
    options?.presets ?? BUILT_IN_PROJECT_KINDS;
  const known = Object.keys(registry).toSorted().join(", ");
  const errors: ConfigValidationError[] = [];

  const resolvedArea = draft.area ?? options?.defaultArea;
  if (resolvedArea === undefined) {
    errors.push({
      stage: "schema",
      path: [...prefix, "area"],
      code: "MissingField",
      reason: `Project "${draft.id}" is missing required field "area"`,
      fix: options?.areaFix ?? 'Add required field "area"',
    });
  }

  let composed: ComposedKindDefaults = EMPTY_DEFAULTS;
  for (let k = 0; k < draft.kinds.length; k += 1) {
    const id = draft.kinds[k];
    if (id === undefined) continue;
    const preset = Object.hasOwn(registry, id) ? registry[id] : undefined;
    if (preset === undefined) {
      errors.push({
        stage: "composition",
        path: [...prefix, "kinds", k],
        code: "UnknownProjectKind",
        reason: `Unknown project kind "${id}"`,
        fix: `Use one of the declared project kinds: ${known}`,
      });
    } else {
      composed = preset(composed);
    }
  }

  const [firstProto, ...restProtos] = draft.protocols ?? composed.protocols;
  if (firstProto === undefined) {
    errors.push(
      missingErr(
        [...prefix, "protocols"],
        `Project "${draft.id}" has no resolved protocols`,
        "Add a project kind supplying protocols or set projects[*].protocols",
      ),
    );
  }

  const resolvedRepos: RepoConfigData[] = [];
  for (let r = 0; r < draft.repos.length; r += 1) {
    const repo = draft.repos[r];
    if (repo === undefined) continue;
    const resolved = resolveRepoDraft(repo, composed, [...prefix, "repos", r], errors);
    if (resolved !== undefined) resolvedRepos.push(resolved);
  }

  const [firstRepo, ...restRepos] = resolvedRepos;
  if (
    errors.length > 0 ||
    firstProto === undefined ||
    firstRepo === undefined ||
    resolvedArea === undefined
  ) {
    return Result.fail(errors);
  }
  return Result.succeed(
    deepFreeze({
      id: draft.id,
      area: resolvedArea,
      kinds: [...draft.kinds],
      repos: [firstRepo, ...restRepos],
      doneWhen: draft.doneWhen,
      protocols: [firstProto, ...restProtos],
      productionReady: draft.productionReady,
      ...(draft.delivery === undefined ? {} : { delivery: draft.delivery }),
      ...(draft.cargoProofCache !== undefined ? { cargoProofCache: draft.cargoProofCache } : {}),
      ...(draft.overrides !== undefined ? { overrides: draft.overrides } : {}),
    }),
  );
}
