import {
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
import { buildHolder, resetCursorHolderFields, type BbPollCursor } from "./bb-cursor.ts";
import type { BbEffort, BbOptions } from "./bb-options.ts";
import {
  BB_WORKTREE_PREFACE,
  existingSeatEnvironment,
  requireRoot,
  resolveParentThread,
  resolveSectionName,
} from "./bb-routing.ts";
import { listBbThreadGraph, tryBb } from "./bb-seat-threads.ts";

export interface BbSpawnOverrides {
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
}

export interface BbRotationTrigger {
  readonly reason: string;
}

export interface RotateBbThreadInput {
  readonly seat: RunnerSeatRef;
  readonly oldRef: string;
  readonly reason: string;
  readonly prompt: string;
  readonly options: BbOptions;
  readonly powers: WorldPowers;
  readonly rotationCount: number;
  readonly spawnOverrides?: BbSpawnOverrides | undefined;
  readonly holderExtra?: Readonly<Record<string, string>> | undefined;
  readonly includeLastOutput?: boolean | undefined;
  readonly runBb: (
    options: BbOptions,
    args: readonly string[],
    powers: WorldPowers,
    extra?: { stdin?: string; seat?: RunnerSeatRef },
  ) => string;
  readonly ensureBbSection: (name: string, options: BbOptions, powers: WorldPowers) => string;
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
 * The one idle rule: a seat's thread rotates when its last turn ended at least the account's
 * `cacheTtlMs` ago, unless the wake is continuing, the account sets no `cacheTtlMs`, or the thread
 * is running a turn. The host clock is the `bb thread show` process time.
 */
export function idleRotation(input: {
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
}): BbRotationTrigger | undefined {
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

export function buildRotatedPrompt(
  seat: RunnerSeatRef,
  oldRef: string,
  reason: string,
  hasWorktree: boolean,
  prompt: string,
  lastOutput?: string,
): string {
  const lines = [
    `You are seat ${seat.installation}/${seat.seat} (${seat.role}) of a telar installation, continuing on a fresh thread rotated from ${oldRef} (${reason}).`,
    hasWorktree
      ? `${BB_WORKTREE_PREFACE} Your existing branch, commits, and files are preserved in this worktree; inspect \`git status\` / \`git diff\`, run \`telar show\`, and continue your work.`
      : "Run `telar show` and continue your work.",
  ];
  if (lastOutput !== undefined && lastOutput.length > 0) {
    lines.push("", "Last reply from the previous thread:", lastOutput);
  }
  return `${lines.join("\n")}\n\n${prompt}`;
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
    rotationCount,
    spawnOverrides,
    holderExtra,
    includeLastOutput,
    runBb,
    ensureBbSection,
  } = input;
  const effectiveOptions = applyOverrides(options, spawnOverrides);
  const { dir: environment, hasWorktree } = existingSeatEnvironment(seat, powers);
  const lastOutput =
    includeLastOutput === true && shouldIncludeHandoffOutput(seat.role)
      ? truncateHandoffOutput(tryBb(effectiveOptions, bbThreadOutputArgs(oldRef), powers))
      : undefined;
  const rotatedPrompt = buildRotatedPrompt(seat, oldRef, reason, hasWorktree, prompt, lastOutput);
  const project =
    effectiveOptions.project ??
    parseBbProjectCreate(
      runBb(
        effectiveOptions,
        bbProjectCreateArgs(seat.installation, requireRoot(powers, "config")),
        powers,
      ),
    ).id;
  const nextRotationCount = rotationCount + 1;
  const title = `${bbThreadTitle(seat, powers.read)} · r${nextRotationCount}`;
  const parentThread = resolveParentThread(seat, effectiveOptions, powers);
  const sectionName =
    parentThread === undefined ? resolveSectionName(seat, effectiveOptions, powers) : undefined;
  const section =
    sectionName !== undefined ? ensureBbSection(sectionName, effectiveOptions, powers) : undefined;
  const args = bbSpawnArgs({
    title,
    project,
    environment,
    parentThread,
    section,
    provider: effectiveOptions.provider,
    model: effectiveOptions.model,
    effort: effectiveOptions.effort,
    providerOptions: effectiveOptions.providerOptions,
  });
  const { id: newId } = parseBbSpawn(
    runBb(effectiveOptions, args, powers, { stdin: rotatedPrompt, seat }),
  );

  // Best-effort post-spawn cleanup: `bb thread archive` cascades to descendants, so before archiving
  // oldRef re-parent every child whose subtree is not disposable (it holds a seat's thread, a running
  // thread, a thread no runner made, or one inside the grace window). A lifecycle-owned child cannot
  // be re-parented. Always attempt `bb thread stop`, but skip `bb thread archive` whenever the
  // listing or any rescue fails.
  const graph = listBbThreadGraph(effectiveOptions, powers);
  let safeToArchive = graph !== undefined;
  for (const child of graph?.children(oldRef) ?? []) {
    if (child.id === oldRef || child.id === newId || graph?.disposable(child.id) === true) continue;
    if (
      child.lifecycleOwnerId === oldRef ||
      tryBb(effectiveOptions, bbThreadReparentArgs(child.id, newId), powers) === undefined
    ) {
      safeToArchive = false;
    }
  }
  tryBb(effectiveOptions, bbStopArgs(oldRef), powers);
  if (safeToArchive) {
    tryBb(effectiveOptions, bbArchiveArgs(oldRef), powers);
  }

  return {
    ref: newId,
    state: "working",
    holder: buildHolder(newId, effectiveOptions, undefined, undefined, {
      ...resetCursorHolderFields(newId, nextRotationCount),
      ...holderExtra,
    }),
  };
}
