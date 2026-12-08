import {
  RunnerError,
  parseIsoUtc,
  type RunnerReport,
  type RunnerSeatRef,
  type WorldPowers,
  type WorldProcessResult,
} from "telar/spec";
import {
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbThreadOutputArgs,
  bbThreadReparentArgs,
  bbThreadTitle,
  parseBbProjectCreate,
  parseBbShow,
  parseBbSpawn,
} from "./bb-cli.ts";
import { materializeSeatCpuBudget } from "./bb-cpu.ts";
import { buildHolder, resetCursorHolderFields, type BbPollCursor } from "./bb-cursor.ts";
import type { BbEffort, BbOptions } from "./bb-options.ts";
import {
  BB_SEAT_CPU_NOTE,
  BB_WORKTREE_PREFACE,
  existingSeatEnvironment,
  requireRoot,
  resolveParentThread,
  seatProject,
} from "./bb-routing.ts";
import {
  listBbThreadGraph,
  ownSeatThreads,
  tryBb,
  type BbListedThread,
} from "./bb-seat-threads.ts";

export interface BbSpawnOverrides {
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
}

export interface BbCompactionTrigger {
  readonly reason: string;
}

type RunBb = (
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef; env?: Readonly<Record<string, string>> },
) => string;

/** The installation's one bb project: the team's `options.project`, or the idempotent `bb project create`. */
export function ensureBbProject(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: WorldPowers,
  runBb: RunBb,
): string {
  return (
    options.project ??
    parseBbProjectCreate(
      runBb(options, bbProjectCreateArgs(seat.installation, requireRoot(powers, "config")), powers),
    ).id
  );
}

export interface RotateBbThreadInput {
  readonly seat: RunnerSeatRef;
  readonly oldRef: string;
  readonly reason: string;
  readonly prompt: string;
  readonly options: BbOptions;
  readonly powers: WorldPowers;
  readonly rotations: number;
  readonly findings: string;
  readonly spawnOverrides?: BbSpawnOverrides | undefined;
  readonly holderExtra?: Readonly<Record<string, string>> | undefined;
  readonly includeLastOutput?: boolean | undefined;
  readonly runBb: RunBb;
}

const HANDOFF_OUTPUT_ROLES: ReadonlySet<string> = new Set([
  "chief-of-staff",
  "area",
  "topic",
  "lead",
  "architect",
]);

export const HANDOFF_OUTPUT_MAX_CHARS: number = 2500;

export const shouldIncludeHandoffOutput = (role: string): boolean => HANDOFF_OUTPUT_ROLES.has(role);

/** Truncates `bb thread output` cleanly to `maxChars` on a UTF-16 surrogate-safe line boundary. */
export function truncateHandoffOutput(
  raw: string | undefined,
  maxChars: number = HANDOFF_OUTPUT_MAX_CHARS,
): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length <= maxChars) return trimmed;
  const suffix = "\n…";
  let budget = Math.max(1, maxChars - suffix.length);
  const code = trimmed.charCodeAt(budget - 1);
  if (code >= 0xd800 && code <= 0xdbff) budget -= 1;
  const minLineBreak = Math.floor(budget * 0.6);
  const lastNl = trimmed.lastIndexOf("\n", budget);
  const cut = lastNl >= minLineBreak ? lastNl : budget;
  return `${trimmed.slice(0, cut).trimEnd()}${suffix}`;
}

const minutes = (ms: number): number => Math.floor(ms / 60_000);

/**
 * The one idle rule: a seat's thread is compacted when its last turn ended at least the account's
 * `cacheTtlMs` ago, unless the wake is continuing, the account sets no `cacheTtlMs`, or the thread
 * is running a turn. The host clock is the `bb thread show` process time.
 */
export function idleCompaction(input: {
  readonly ref: string;
  readonly cursor: BbPollCursor;
  readonly cacheTtlMs: number | undefined;
  readonly continuing: boolean;
  readonly options: BbOptions;
  readonly powers: WorldPowers;
  readonly runBbRaw: (
    options: BbOptions,
    args: readonly string[],
    powers: WorldPowers,
  ) => WorldProcessResult;
}): BbCompactionTrigger | undefined {
  const { ref, cursor, cacheTtlMs, continuing, options, powers, runBbRaw } = input;
  if (continuing || cacheTtlMs === undefined) return undefined;
  const ended = (cursor.recentTurns ?? []).flatMap((t) => {
    const ms = parseIsoUtc(t.endedAt);
    return ms === undefined ? [] : [ms];
  });
  if (ended.length === 0) return undefined;
  const lastEnded = Math.max(...ended);
  let out: WorldProcessResult;
  try {
    out = runBbRaw(options, bbShowArgs(ref), powers);
    if (out.exitCode !== 0 || parseBbShow(out.stdout, ref).state === "working") return undefined;
  } catch {
    return undefined;
  }
  const nowMs = parseIsoUtc(out.endedAt) ?? parseIsoUtc(out.startedAt);
  if (nowMs === undefined || nowMs - lastEnded < cacheTtlMs) return undefined;
  return { reason: `idle=${minutes(nowMs - lastEnded)}m>=ttl=${minutes(cacheTtlMs)}m` };
}

const withFindings = (lines: readonly string[], findings: string, prompt: string): string =>
  `${[...lines, ...(findings.length > 0 ? ["", findings] : [])].join("\n")}\n\n${prompt}`;

/** The first prompt after `bb thread tell --compact-first`: the same thread, a compacted context. */
export function buildCompactionPrompt(
  seat: RunnerSeatRef,
  reason: string,
  findings: string,
  prompt: string,
): string {
  return withFindings(
    [
      `You are seat ${seat.installation}/${seat.seat} (${seat.role}), continuing on the same thread after compaction (${reason}). Run telar show and continue.`,
    ],
    findings,
    prompt,
  );
}

export function buildRotatedPrompt(
  seat: RunnerSeatRef,
  oldRef: string,
  reason: string,
  hasWorktree: boolean,
  prompt: string,
  lastOutput?: string,
  findings = "",
): string {
  const lines = [
    `You are seat ${seat.installation}/${seat.seat} (${seat.role}) of a telar installation, continuing on a fresh thread rotated from ${oldRef} (${reason}).`,
    hasWorktree
      ? `${BB_WORKTREE_PREFACE} Your existing branch, commits, and files are preserved in this worktree; inspect \`git status\` / \`git diff\`, run \`telar show\`, and continue your work.`
      : "Run `telar show` and continue your work.",
    ...(hasWorktree ? [BB_SEAT_CPU_NOTE] : []),
  ];
  if (lastOutput !== undefined && lastOutput.length > 0) {
    lines.push("", "Last reply from the previous thread:", lastOutput);
  }
  return withFindings(lines, findings, prompt);
}

function applyOverrides(options: BbOptions, overrides: BbSpawnOverrides | undefined): BbOptions {
  if (overrides === undefined) return options;
  return {
    ...options,
    ...("provider" in overrides ? { provider: overrides.provider } : {}),
    ...("model" in overrides ? { model: overrides.model } : {}),
    ...("effort" in overrides ? { effort: overrides.effort } : {}),
    ...("providerOptions" in overrides ? { providerOptions: overrides.providerOptions } : {}),
  };
}

export function rotateBbThread(input: RotateBbThreadInput): RunnerReport {
  const {
    seat,
    oldRef,
    reason,
    prompt,
    options,
    powers,
    rotations,
    findings,
    spawnOverrides,
    holderExtra,
    includeLastOutput,
    runBb,
  } = input;
  const effectiveOptions = applyOverrides(options, spawnOverrides);
  const { dir: environment, hasWorktree } = existingSeatEnvironment(seat, powers);
  const lastOutput =
    includeLastOutput === true && shouldIncludeHandoffOutput(seat.role)
      ? truncateHandoffOutput(tryBb(effectiveOptions, bbThreadOutputArgs(oldRef), powers))
      : undefined;
  const rotatedPrompt = buildRotatedPrompt(
    seat,
    oldRef,
    reason,
    hasWorktree,
    prompt,
    lastOutput,
    findings,
  );
  const project = ensureBbProject(seat, effectiveOptions, powers, runBb);
  const title = bbThreadTitle(seat, powers.read);
  // `bb thread archive` cascades to children, so every child must move before its thread is
  // archived. Check that before spawning: a failed listing, or a child whose lifecycle its thread
  // owns (it cannot be re-parented), keeps the seat on oldRef.
  const graph = listBbThreadGraph(effectiveOptions, powers);
  if (graph === undefined) {
    throw new RunnerError("RUNNER_ERROR", `account move off ${oldRef}: bb thread list failed`);
  }
  const refuse = (why: string): never => {
    throw new RunnerError("RUNNER_ERROR", `account move off ${oldRef}: ${why}`);
  };
  const movable = (owner: string): readonly BbListedThread[] => {
    const children = graph.children(owner).filter((c) => c.id !== owner);
    const owned = children.find((c) => c.lifecycleOwnerId === owner);
    if (owned !== undefined) refuse(`child ${owned.id} has ${owner} as lifecycle owner`);
    return children;
  };

  // A failed earlier move can leave a stray copy of the seat's thread. Fold each one into oldRef
  // first (its children move to oldRef, then it is archived), so a retry never adds a thread.
  const children = new Map(movable(oldRef).map((c) => [c.id, c]));
  const environmentRef = { dir: environment, hasWorktree };
  const own = ownSeatThreads(graph, { seat, title, project, environment: environmentRef, powers });
  const strays = own.threads.filter((t) => t.id !== oldRef);
  // In a shared environment another seat with this role and binding may own those threads: never
  // archive them, and never spawn past them, since that could add a thread.
  if (own.ambiguous && strays.length > 0) {
    refuse(
      `${strays.length} unheld thread(s) titled "${title}" may belong to another seat with this role and binding`,
    );
  }
  for (const stray of strays) {
    for (const child of movable(stray.id)) {
      if (child.id === oldRef) refuse(`${oldRef} is a child of the stray thread ${stray.id}`);
      if (tryBb(effectiveOptions, bbThreadReparentArgs(child.id, oldRef), powers) === undefined) {
        refuse(`re-parenting ${child.id} off the stray thread ${stray.id} failed`);
      }
      children.set(child.id, child);
    }
    tryBb(effectiveOptions, bbStopArgs(stray.id), powers);
    if (tryBb(effectiveOptions, bbArchiveArgs(stray.id), powers) === undefined) {
      refuse(`archiving the stray thread ${stray.id} failed`);
    }
  }

  const args = bbSpawnArgs({
    title,
    project,
    environment,
    parentThread: resolveParentThread(seat, effectiveOptions, powers),
    provider: effectiveOptions.provider,
    model: effectiveOptions.model,
    effort: effectiveOptions.effort,
    providerOptions: effectiveOptions.providerOptions,
  });
  const budget =
    seatProject(seat, powers) !== undefined ? materializeSeatCpuBudget(seat, powers) : undefined;
  const { id: newId } = parseBbSpawn(
    runBb(effectiveOptions, args, powers, {
      stdin: rotatedPrompt,
      seat,
      ...(budget !== undefined ? { env: budget.env } : {}),
    }),
  );

  const moving = [...children.values()];
  const moved: string[] = [];
  for (const child of moving) {
    if (tryBb(effectiveOptions, bbThreadReparentArgs(child.id, newId), powers) === undefined) break;
    moved.push(child.id);
  }
  let failed: string | undefined;
  if (moved.length < moving.length) {
    failed = `re-parenting ${moving[moved.length]?.id} failed`;
  } else {
    tryBb(effectiveOptions, bbStopArgs(oldRef), powers);
    if (tryBb(effectiveOptions, bbArchiveArgs(oldRef), powers) === undefined) {
      failed = `archiving ${oldRef} failed`;
    }
  }
  if (failed !== undefined) {
    undoMove({ oldRef, newId, moved, options: effectiveOptions, powers });
    refuse(failed);
  }

  return {
    ref: newId,
    state: "working",
    holder: buildHolder(newId, effectiveOptions, undefined, undefined, {
      ...resetCursorHolderFields(newId, rotations + 1),
      ...holderExtra,
    }),
  };
}

/**
 * Puts a failed account move back: the moved children return to oldRef and the replacement is
 * stopped and archived, so the seat keeps one thread. A child that cannot return keeps the
 * replacement unarchived, since archiving it would archive that child too. The next account move
 * folds that stray replacement into oldRef before it spawns.
 */
function undoMove(input: {
  readonly oldRef: string;
  readonly newId: string;
  readonly moved: readonly string[];
  readonly options: BbOptions;
  readonly powers: WorldPowers;
}): void {
  const { oldRef, newId, moved, options, powers } = input;
  const returned = moved.filter(
    (id) => tryBb(options, bbThreadReparentArgs(id, oldRef), powers) !== undefined,
  );
  tryBb(options, bbStopArgs(newId), powers);
  if (returned.length === moved.length) tryBb(options, bbArchiveArgs(newId), powers);
}
