import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  formatIsoUtc,
  type Runner,
  type RunnerHolder,
  type RunnerReport,
  type RunnerSeatRef,
  type RunnerWork,
  type WorldPowers,
} from "telar/spec";
import { gitWorkspace, type GitRepo, type GitWorkspaceRoots } from "telar/std";
import {
  BB_DEFAULT_BIN,
  bbArchiveArgs,
  bbLogArgs,
  bbProjectCreateArgs,
  bbSectionCreateArgs,
  bbSectionListArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadTitle,
  parseBbCompletedTurns,
  parseBbProjectCreate,
  parseBbSectionCreate,
  parseBbSectionList,
  parseBbShow,
  parseBbSpawn,
  type BbCompletedTurnsResult,
  type BbShowResult,
} from "./bb-cli.ts";

export const BB_RUNNER_ID = "guild/runner/bb/1" as const;

export const BbEffortSchema: Schema.Literals<readonly ["low", "medium", "high", "xhigh", "max"]> =
  Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

export type BbEffort = Schema.Schema.Type<typeof BbEffortSchema>;

export interface BbOptions {
  readonly bin?: string | undefined;
  readonly project?: string | undefined;
  readonly parentThread?: string | undefined;
  readonly section?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
  readonly usageCommand?: readonly [string, ...string[]] | undefined;
}

const PROVIDER_OPTION_KEY_RE = /^[^\s=]+$/;

const ProviderOptionValueSchema = Schema.NonEmptyString.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      value.includes("\0") ? "providerOptions value must not contain NUL" : undefined,
    ),
  ),
);

const optStr = (description: string, def?: string) =>
  Schema.optionalKey(
    Schema.NonEmptyString.pipe(
      Schema.annotate({ description, ...(def !== undefined ? { default: def } : {}) }),
    ),
  );

export const BbOptionsSchema: Schema.Top & Schema.Decoder<BbOptions> = Schema.Struct({
  bin: optStr("Executable name or path on `PATH` for the `bb` CLI.", BB_DEFAULT_BIN),
  project: optStr(
    "Passed as `--project <id>` on `bb thread spawn`. When unset, `bb project create --name <installation> --root <roots/config> --json` ensures a project automatically.",
  ),
  parentThread: optStr(
    "Passed as `--parent-thread <id>` on `bb thread spawn`. When unset, derived from active parent seat holders (`lead`, `area`, or `chief-of-staff`).",
  ),
  section: optStr(
    "Human section name override for top-level threads (`bb thread section list` and `create`, passed as `--section <id>` on `bb thread spawn`). Ignored for child threads with a parent thread.",
  ),
  provider: optStr("Passed as `--provider <id>` on `bb thread spawn` and reported as `provider`."),
  model: optStr("Passed as `--model <id>` on `bb thread spawn` and reported as `model`."),
  effort: Schema.optionalKey(
    BbEffortSchema.pipe(
      Schema.annotate({
        description:
          "Passed as `--reasoning-level <effort>` on `bb thread spawn` and reported as `effort`.",
      }),
    ),
  ),
  providerOptions: Schema.optionalKey(
    Schema.Record(Schema.String, ProviderOptionValueSchema).pipe(
      Schema.annotate({
        description:
          'Optional provider-specific options passed as repeatable `--option <key>=<value>` flags on `bb thread spawn` (for example `{ mode: "bypassPermissions" }` on Claude/Sol ACP providers so `telar answer` is not blocked by auto-mode classifiers).',
      }),
      Schema.check(
        Schema.makeFilter((record) => {
          const invalidKey = Object.keys(record).find(
            (k) => k.includes("\0") || !PROVIDER_OPTION_KEY_RE.test(k),
          );
          return invalidKey === undefined
            ? undefined
            : `providerOptions key ${JSON.stringify(invalidKey)} must be non-empty and contain no whitespace, "=", or NUL`;
        }),
      ),
    ),
  ),
  usageCommand: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.NonEmptyString).pipe(
      Schema.annotate({
        description:
          "Optional command `[executable, ...args]` invoked on idle/ended polls with `{ thread, turns }` JSON on stdin to enrich per-turn `usd` and `tokens.*` readings and `holder.{model,account,runtime}`.",
      }),
    ),
  ),
});

const ProjectRepoRuleSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  remote: Schema.NonEmptyString,
  defaultBranch: Schema.NonEmptyString,
});

const GuildRulesSchema = Schema.Struct({
  areas: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  projects: Schema.optionalKey(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        area: Schema.optionalKey(Schema.NonEmptyString),
        repos: Schema.Array(ProjectRepoRuleSchema),
      }),
    ),
  ),
});

type GuildRules = Schema.Schema.Type<typeof GuildRulesSchema>;

const decodeGuildRules = Schema.decodeUnknownResult(GuildRulesSchema);

function readGuildRules(read: WorldPowers["read"]): GuildRules {
  const decoded = decodeGuildRules(read.rules());
  return Result.isSuccess(decoded) ? decoded.success : {};
}

function multiAreaProjectArea(seat: RunnerSeatRef, rules: GuildRules): string | undefined {
  if ((rules.areas?.length ?? 0) <= 1) return undefined;
  if (seat.binding.kind !== "field" || seat.binding.field !== "project") return undefined;
  return rules.projects?.[seat.binding.value]?.area;
}

export function resolveParentThread(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  if (options.parentThread !== undefined) return options.parentThread;
  const seatThread = (role: string, eligibleFor?: string): string | undefined => {
    const seats = powers.read.seats({
      role,
      ...(eligibleFor !== undefined ? { eligibleFor } : {}),
    });
    for (const s of seats) {
      if (s.id === seat.seat) continue;
      const thread = s.holder?.["thread"];
      if (typeof thread === "string" && thread.length > 0) return thread;
    }
    return undefined;
  };
  const areaSeatThread = (areaId: string | undefined): string | undefined => {
    if (areaId === undefined) return undefined;
    for (const s of powers.read.seats({ role: "area" })) {
      if (s.id === seat.seat || s.binding.kind !== "ancestor") continue;
      if (powers.read.case(s.binding.case)?.data["area"] !== areaId) continue;
      const thread = s.holder?.["thread"];
      if (typeof thread === "string" && thread.length > 0) return thread;
    }
    return undefined;
  };
  const rules = readGuildRules(powers.read);
  const multiArea = (rules.areas?.length ?? 0) > 1;
  const caseId =
    seat.binding.kind === "case" || seat.binding.kind === "ancestor"
      ? seat.binding.case_id
      : undefined;
  switch (seat.role) {
    case "chief-of-staff":
    case "maintainer":
    case "user":
      return undefined;
    case "area":
    case "area-architect":
      return multiArea ? undefined : seatThread("chief-of-staff");
    case "lead":
    case "architect": {
      const projectArea = multiAreaProjectArea(seat, rules);
      if (projectArea !== undefined) return areaSeatThread(projectArea);
      return seatThread("chief-of-staff");
    }
    case "topic":
      return seatThread("area", caseId) ?? seatThread("chief-of-staff");
    case "builder":
    case "verifier":
    case "reviewer":
      return seatThread("lead", caseId) ?? seatThread("chief-of-staff");
    default:
      return undefined;
  }
}

export function resolveSectionName(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  if (options.section !== undefined) return options.section;
  if (seat.role === "area" || seat.role === "area-architect") {
    if (seat.binding.kind !== "ancestor") return undefined;
    const value = powers.read.case(seat.binding.case_id)?.data["area"];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  const rules = readGuildRules(powers.read);
  if (seat.role === "lead" || seat.role === "architect") {
    return multiAreaProjectArea(seat, rules);
  }
  if (seat.role === "chief-of-staff" || seat.role === "maintainer") {
    const areas = rules.areas;
    return areas !== undefined && areas.length === 1 && areas[0] !== undefined
      ? areas[0]
      : seat.installation;
  }
  return undefined;
}

const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;

function requireRoot(
  powers: WorldPowers,
  name: "config" | "home" | "repos" | "workspaces",
): string {
  const dir = powers.roots[name];
  if (typeof dir !== "string" || dir.length === 0) {
    throw new RunnerError(
      "RUNNER_ERROR",
      name === "config"
        ? 'missing root "config" on WorldPowers'
        : `missing granted root ${JSON.stringify(name)}; grant roots: [{ root: ${JSON.stringify(name)} }] to guild`,
    );
  }
  return dir;
}

function workspaceRoots(powers: WorldPowers): GitWorkspaceRoots {
  return {
    repos: requireRoot(powers, "repos"),
    workspaces: requireRoot(powers, "workspaces"),
  };
}

function seatProject(seat: RunnerSeatRef, powers: WorldPowers): string | undefined {
  const { binding } = seat;
  if (binding.kind === "field") {
    return binding.field === "project" && binding.value.length > 0 ? binding.value : undefined;
  }
  if (binding.kind === "case") {
    const value = powers.read.case(binding.case_id)?.data["project"];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  return undefined;
}

function projectGitRepos(
  project: string,
  powers: WorldPowers,
): Result.Result<readonly GitRepo[], string> {
  const decoded = decodeGuildRules(powers.read.rules());
  if (Result.isFailure(decoded)) {
    return Result.fail(`adopted rules are invalid: ${String(decoded.failure)}`);
  }
  const entry = decoded.success.projects?.[project];
  if (entry === undefined || entry.repos.length === 0) {
    return Result.fail(`project ${JSON.stringify(project)} has no repos in adopted rules`);
  }
  return Result.succeed(
    entry.repos.map((repo) => ({
      id: repo.id,
      url: repo.remote,
      base: repo.defaultBranch,
    })),
  );
}

const BB_WORKTREE_PREFACE = "Work directly in this seat worktree; do not copy the repo elsewhere.";

function prepareSeatEnvironment(
  seat: RunnerSeatRef,
  powers: WorldPowers,
): { readonly dir: string; readonly hasWorktree: boolean } {
  const project = seatProject(seat, powers);
  if (project === undefined) {
    return { dir: requireRoot(powers, "home"), hasWorktree: false };
  }
  const repos = projectGitRepos(project, powers);
  if (Result.isFailure(repos)) {
    throw new RunnerError("RUNNER_ERROR", repos.failure);
  }
  const workspace = gitWorkspace(powers, workspaceRoots(powers)).prepare({
    seat: seat.seat,
    branch: `seat/${seat.installation}/${seat.seat}`,
    repos: repos.success,
  });
  return {
    dir:
      workspace.repos.length === 1 && workspace.repos[0] !== undefined
        ? workspace.repos[0].dir
        : workspace.dir,
    hasWorktree: true,
  };
}

interface BbHolderOverlay {
  readonly model?: string | undefined;
  readonly account?: string | undefined;
  readonly runtime?: string | undefined;
}

const MAX_RECENT_TURNS = 32;

interface BbRecentTurn {
  readonly id: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly hasAdapterUsd: boolean;
}

interface BbPollCursor {
  readonly updatedAt?: string | undefined;
  readonly lastSeq?: number | undefined;
  readonly lastUsd?: number | undefined;
  readonly recentTurns?: readonly BbRecentTurn[] | undefined;
}

const USAGE_READING_KEYS = [
  "usd",
  "tokens.input",
  "tokens.output",
  "tokens.cacheRead",
  "tokens.cacheWrite",
] as const;

const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const nonEmptyStr = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim().length > 0 ? v : undefined;

function parseNonNegInt(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

function parseNonNegNum(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function readSeatHolder(
  ref: string,
  powers: Pick<WorldPowers, "read">,
): Readonly<Record<string, string>> | undefined {
  for (const seat of powers.read.seats()) {
    if (seat.phase === "active" && seat.holder?.["thread"] === ref) {
      return seat.holder;
    }
  }
  return undefined;
}

function holderOverlayFrom(
  holder: Readonly<Record<string, string>> | undefined,
): BbHolderOverlay | undefined {
  if (holder === undefined) return undefined;
  const model = nonEmptyStr(holder["model"]);
  const account = nonEmptyStr(holder["account"]);
  const runtime = nonEmptyStr(holder["runtime"]);
  if (model === undefined && account === undefined && runtime === undefined) return undefined;
  return {
    ...(model !== undefined ? { model } : {}),
    ...(account !== undefined ? { account } : {}),
    ...(runtime !== undefined ? { runtime } : {}),
  };
}

function parseRecentTurns(raw: string | undefined): readonly BbRecentTurn[] | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  const turns: BbRecentTurn[] = [];
  for (const item of parsed) {
    if (!isRec(item)) continue;
    const id = nonEmptyStr(item["id"]);
    const startedAt = nonEmptyStr(item["startedAt"]);
    const endedAt = nonEmptyStr(item["endedAt"]);
    if (id === undefined || startedAt === undefined || endedAt === undefined) continue;
    turns.push({
      id,
      startedAt,
      endedAt,
      hasAdapterUsd: item["hasAdapterUsd"] === true,
    });
  }
  return turns.length > 0 ? turns.slice(-MAX_RECENT_TURNS) : undefined;
}

function mergeRecentTurns(
  existing: readonly BbRecentTurn[] | undefined,
  added: readonly BbRecentTurn[],
): readonly BbRecentTurn[] | undefined {
  if (added.length === 0) return existing;
  const byId = new Map<string, BbRecentTurn>();
  for (const t of existing ?? []) byId.set(t.id, t);
  for (const t of added) {
    byId.delete(t.id);
    byId.set(t.id, t);
  }
  return Array.from(byId.values());
}

function readPollCursor(
  ref: string,
  holder: Readonly<Record<string, string>> | undefined,
): BbPollCursor {
  if (holder === undefined) return {};
  const pollThread = nonEmptyStr(holder["pollThread"]);
  if (pollThread !== undefined && pollThread !== ref) return {};
  const updatedAt = nonEmptyStr(holder["pollUpdatedAt"]);
  const lastSeq = parseNonNegInt(holder["pollLastSeq"]);
  const lastUsd = parseNonNegNum(holder["pollLastUsd"]);
  const recentTurns = parseRecentTurns(holder["pollRecentTurns"]);
  return {
    ...(updatedAt !== undefined ? { updatedAt } : {}),
    ...(lastSeq !== undefined ? { lastSeq } : {}),
    ...(lastUsd !== undefined ? { lastUsd } : {}),
    ...(recentTurns !== undefined ? { recentTurns } : {}),
  };
}

function cursorHolderFields(
  thread: string,
  cursor: BbPollCursor,
  resetFromOldThread: boolean,
): Readonly<Record<string, string>> {
  const hasRecentTurns = cursor.recentTurns !== undefined && cursor.recentTurns.length > 0;
  const hasAny =
    resetFromOldThread ||
    cursor.updatedAt !== undefined ||
    cursor.lastSeq !== undefined ||
    cursor.lastUsd !== undefined ||
    hasRecentTurns;
  if (!hasAny) return {};
  return {
    pollThread: thread,
    ...(cursor.updatedAt !== undefined ? { pollUpdatedAt: cursor.updatedAt } : {}),
    ...(cursor.lastSeq !== undefined
      ? { pollLastSeq: String(cursor.lastSeq) }
      : resetFromOldThread
        ? { pollLastSeq: "0" }
        : {}),
    ...(cursor.lastUsd !== undefined
      ? { pollLastUsd: String(cursor.lastUsd) }
      : resetFromOldThread
        ? { pollLastUsd: "0" }
        : {}),
    ...(hasRecentTurns
      ? { pollRecentTurns: JSON.stringify(cursor.recentTurns) }
      : resetFromOldThread
        ? { pollRecentTurns: "[]" }
        : {}),
  };
}

function parseUsageReply(stdout: string):
  | {
      readonly holder?: BbHolderOverlay | undefined;
      readonly readingsByTurn: ReadonlyMap<string, Readonly<Record<string, number>>>;
    }
  | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRec(parsed)) return undefined;

  let holder: BbHolderOverlay | undefined;
  if (isRec(parsed["holder"])) {
    const h = parsed["holder"];
    const model = nonEmptyStr(h["model"]);
    const account = nonEmptyStr(h["account"]);
    const runtime = nonEmptyStr(h["runtime"]);
    if (model !== undefined || account !== undefined || runtime !== undefined) {
      holder = {
        ...(model !== undefined ? { model } : {}),
        ...(account !== undefined ? { account } : {}),
        ...(runtime !== undefined ? { runtime } : {}),
      };
    }
  }

  const readingsByTurn = new Map<string, Readonly<Record<string, number>>>();
  if (Array.isArray(parsed["turns"])) {
    for (const item of parsed["turns"]) {
      if (!isRec(item)) continue;
      const id = nonEmptyStr(item["id"]);
      const raw = item["readings"];
      if (id === undefined || !isRec(raw)) continue;
      const clean: Record<string, number> = {};
      for (const key of USAGE_READING_KEYS) {
        const val = raw[key];
        if (typeof val === "number" && Number.isFinite(val) && val >= 0) {
          clean[key] = val;
        }
      }
      if (Object.keys(clean).length > 0) readingsByTurn.set(id, clean);
    }
  }

  return { ...(holder !== undefined ? { holder } : {}), readingsByTurn };
}

function buildHolder(
  thread: string,
  options: BbOptions,
  providerId?: string,
  overlay?: BbHolderOverlay,
  extra?: Readonly<Record<string, string>>,
): RunnerHolder {
  const provider = providerId ?? options.provider;
  const model = overlay?.model ?? options.model;
  return {
    ...extra,
    runner: "bb",
    thread,
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(options.effort !== undefined ? { effort: options.effort } : {}),
    ...(overlay?.account !== undefined ? { account: overlay.account } : {}),
    ...(overlay?.runtime !== undefined ? { runtime: overlay.runtime } : {}),
  };
}

function runBb(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef },
): string {
  const out = powers.process({
    executable: bbBin(options),
    args,
    ...(extra?.stdin !== undefined ? { stdin: extra.stdin } : {}),
    ...(extra?.seat !== undefined
      ? { env: { TELAR_SEAT: `${extra.seat.installation}/${extra.seat.seat}` } }
      : {}),
  });
  if (out.exitCode !== 0) {
    throw new RunnerError(
      "RUNNER_ERROR",
      `bb ${args.slice(0, 2).join(" ")} failed: ${out.stderr.trim()}`,
    );
  }
  return out.stdout;
}

function ensureBbSection(name: string, options: BbOptions, powers: WorldPowers): string {
  const existing = parseBbSectionList(runBb(options, bbSectionListArgs(), powers)).find(
    (s) => s.name === name,
  );
  if (existing !== undefined) return existing.id;
  return parseBbSectionCreate(runBb(options, bbSectionCreateArgs(name), powers)).id;
}

function collectBbWork(
  shown: BbShowResult,
  options: BbOptions,
  powers: WorldPowers,
  cursor: BbPollCursor,
  existingOverlay: BbHolderOverlay | undefined,
): {
  readonly work?: readonly RunnerWork[] | undefined;
  readonly overlay?: BbHolderOverlay | undefined;
  readonly cursor?: BbPollCursor | undefined;
} {
  const logOut = powers.process({
    executable: bbBin(options),
    args: bbLogArgs(shown.id, cursor.lastSeq),
  });
  if (logOut.exitCode !== 0 || logOut.stdout.trim().length === 0) {
    return { overlay: existingOverlay };
  }
  let parsed: BbCompletedTurnsResult;
  try {
    parsed = parseBbCompletedTurns(logOut.stdout, cursor.lastUsd ?? 0, cursor.lastSeq);
  } catch (err) {
    if (err instanceof RunnerError) return { overlay: existingOverlay };
    throw err;
  }

  let usage: ReturnType<typeof parseUsageReply>;
  if (options.usageCommand !== undefined && parsed.turns.length > 0) {
    const [executable, ...args] = options.usageCommand;
    const usageOut = powers.process({
      executable,
      args,
      stdin: JSON.stringify({
        thread: shown.id,
        turns: parsed.turns.map(({ id, startedAt, endedAt }) => ({ id, startedAt, endedAt })),
      }),
    });
    if (usageOut.exitCode === 0 && usageOut.stdout.trim().length > 0) {
      usage = parseUsageReply(usageOut.stdout);
    }
  }

  const work: RunnerWork[] = parsed.turns.map((turn) => {
    const fromCmd = usage?.readingsByTurn.get(turn.id);
    const readings: Record<string, number> = {
      ...(turn.nativeUsd !== undefined ? { usd: turn.nativeUsd } : {}),
      ...fromCmd,
    };
    return {
      id: turn.id,
      startedAt: turn.startedAt,
      endedAt: turn.endedAt,
      ...(Object.keys(readings).length > 0 ? { evidence: { readings } } : {}),
    };
  });

  const addedTurns: BbRecentTurn[] = parsed.turns.map((turn) => ({
    id: turn.id,
    startedAt: turn.startedAt,
    endedAt: turn.endedAt,
    hasAdapterUsd: usage?.readingsByTurn.get(turn.id)?.["usd"] !== undefined,
  }));
  const allRecentTurns = mergeRecentTurns(cursor.recentTurns, addedTurns);
  const recentById = new Map((allRecentTurns ?? []).map((t) => [t.id, t]));
  const lastTurn = allRecentTurns?.at(-1);

  let hasUnconsumedTrailing = false;
  for (const ev of parsed.trailingNativeUsdEvents ?? []) {
    if (ev.deltaUsd <= 0) continue;
    const costSeq = ev.seq ?? parsed.lastSeq ?? shown.updatedAt ?? 0;
    if (ev.turnId !== undefined) {
      const matched = recentById.get(ev.turnId);
      if (matched !== undefined) {
        if (!matched.hasAdapterUsd) {
          work.push({
            id: `${matched.id}:cost:${costSeq}`,
            startedAt: matched.startedAt,
            endedAt: matched.endedAt,
            evidence: { readings: { usd: ev.deltaUsd } },
          });
        }
      } else if (options.usageCommand === undefined) {
        const at =
          ev.at ??
          (shown.updatedAt !== undefined ? formatIsoUtc(Math.trunc(shown.updatedAt)) : undefined);
        if (at !== undefined) {
          work.push({
            id: `${ev.turnId}:cost:${costSeq}`,
            startedAt: at,
            endedAt: at,
            evidence: { readings: { usd: ev.deltaUsd } },
          });
        } else {
          hasUnconsumedTrailing = true;
        }
      }
    } else if (lastTurn !== undefined) {
      if (!lastTurn.hasAdapterUsd) {
        work.push({
          id: `${lastTurn.id}:cost:${costSeq}`,
          startedAt: lastTurn.startedAt,
          endedAt: lastTurn.endedAt,
          evidence: { readings: { usd: ev.deltaUsd } },
        });
      }
    } else {
      hasUnconsumedTrailing = true;
    }
  }

  const nextSeq =
    parsed.lastSeq !== undefined
      ? cursor.lastSeq !== undefined
        ? Math.max(cursor.lastSeq, parsed.lastSeq)
        : parsed.lastSeq
      : cursor.lastSeq;
  const candidateUsd = !hasUnconsumedTrailing
    ? (parsed.streamCumulativeUsd ?? parsed.lastCumulativeUsd)
    : parsed.lastCumulativeUsd;
  const nextUsd =
    candidateUsd !== undefined
      ? cursor.lastUsd !== undefined
        ? Math.max(cursor.lastUsd, candidateUsd)
        : candidateUsd
      : cursor.lastUsd;
  const persistedRecentTurns = allRecentTurns?.slice(-MAX_RECENT_TURNS);
  const nextCursor: BbPollCursor = {
    ...(shown.updatedAt !== undefined
      ? { updatedAt: String(shown.updatedAt) }
      : cursor.updatedAt !== undefined
        ? { updatedAt: cursor.updatedAt }
        : {}),
    ...(nextSeq !== undefined ? { lastSeq: nextSeq } : {}),
    ...(nextUsd !== undefined ? { lastUsd: nextUsd } : {}),
    ...(persistedRecentTurns !== undefined ? { recentTurns: persistedRecentTurns } : {}),
  };
  const overlay: BbHolderOverlay | undefined =
    usage?.holder !== undefined ? { ...existingOverlay, ...usage.holder } : existingOverlay;
  return {
    ...(work.length > 0 ? { work } : {}),
    ...(overlay !== undefined ? { overlay } : {}),
    cursor: nextCursor,
  };
}

function wakeBb(
  seat: RunnerSeatRef,
  prompt: string,
  ref: string | undefined,
  options: BbOptions,
  powers: WorldPowers,
): RunnerReport {
  if (ref !== undefined) {
    runBb(options, bbTellArgs(ref), powers, { stdin: prompt, seat });
    return { ref, state: "working" };
  }
  const { dir: environment, hasWorktree } = prepareSeatEnvironment(seat, powers);
  const wakePrompt = hasWorktree ? `${BB_WORKTREE_PREFACE}\n\n${prompt}` : prompt;
  const project =
    options.project ??
    parseBbProjectCreate(
      runBb(options, bbProjectCreateArgs(seat.installation, requireRoot(powers, "config")), powers),
    ).id;
  const title = bbThreadTitle(seat, powers.read);
  const parentThread = resolveParentThread(seat, options, powers);
  const sectionName =
    parentThread === undefined ? resolveSectionName(seat, options, powers) : undefined;
  const section =
    sectionName !== undefined ? ensureBbSection(sectionName, options, powers) : undefined;
  const args = bbSpawnArgs({
    title,
    project,
    environment,
    parentThread,
    section,
    provider: options.provider,
    model: options.model,
    effort: options.effort,
    providerOptions: options.providerOptions,
  });
  const { id } = parseBbSpawn(runBb(options, args, powers, { stdin: wakePrompt, seat }));
  return { ref: id, state: "working", holder: buildHolder(id, options) };
}

function pollBb(ref: string, options: BbOptions, powers: WorldPowers): RunnerReport {
  const shown = parseBbShow(runBb(options, bbShowArgs(ref), powers), ref);
  const existingHolder = readSeatHolder(ref, powers);
  const existingOverlay = holderOverlayFrom(existingHolder);
  if (shown.state === "working") {
    return {
      ref: shown.id,
      state: shown.state,
      holder: buildHolder(shown.id, options, shown.providerId, existingOverlay),
    };
  }
  const cursor = readPollCursor(ref, existingHolder);
  if (shown.updatedAt !== undefined && String(shown.updatedAt) === cursor.updatedAt) {
    return { ref: shown.id, state: shown.state };
  }
  const resetFromOldThread =
    existingHolder !== undefined &&
    nonEmptyStr(existingHolder["pollThread"]) !== undefined &&
    existingHolder["pollThread"] !== shown.id;
  const collected = collectBbWork(shown, options, powers, cursor, existingOverlay);
  const cursorFields =
    collected.cursor !== undefined
      ? cursorHolderFields(shown.id, collected.cursor, resetFromOldThread)
      : undefined;
  if (shown.state === "ended") {
    return {
      ref: shown.id,
      state: "ended",
      ...(collected.overlay !== undefined
        ? { holder: buildHolder(shown.id, options, shown.providerId, collected.overlay) }
        : {}),
      ...(collected.work !== undefined && collected.work.length > 0
        ? { work: collected.work }
        : {}),
    };
  }
  return {
    ref: shown.id,
    state: shown.state,
    holder: buildHolder(shown.id, options, shown.providerId, collected.overlay, cursorFields),
    ...(collected.work !== undefined && collected.work.length > 0 ? { work: collected.work } : {}),
  };
}

function endBb(seat: RunnerSeatRef, ref: string, options: BbOptions, powers: WorldPowers): void {
  runBb(options, bbStopArgs(ref), powers);
  runBb(options, bbArchiveArgs(ref), powers);
  const project = seatProject(seat, powers);
  if (project === undefined) return;
  const repos = projectGitRepos(project, powers);
  if (Result.isFailure(repos)) return;
  gitWorkspace(powers, workspaceRoots(powers)).remove({
    seat: seat.seat,
    repos: repos.success.map((repo) => repo.id),
  });
}

export const bbRunner: Runner<typeof BB_RUNNER_ID, BbOptions> = defineRunner({
  id: BB_RUNNER_ID,
  options: Schema.toStandardSchemaV1(BbOptionsSchema, {
    parseOptions: { onExcessProperty: "error" },
  }),
  wake: ({ seat, prompt, ref, options }, powers) => wakeBb(seat, prompt, ref, options, powers),
  poll: ({ ref, options }, powers) => pollBb(ref, options, powers),
  end: ({ seat, ref, options }, powers) => endBb(seat, ref, options, powers),
});
