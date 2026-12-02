import type { RunnerReport, RunnerSeatRef, RunnerWork, WorldPowers } from "telar/spec";
import {
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbThreadListChildrenArgs,
  bbThreadOutputArgs,
  bbThreadReparentArgs,
  bbThreadTitle,
  parseBbProjectCreate,
  parseBbShow,
  parseBbSpawn,
  parseBbThreadListIds,
  type BbShowResult,
} from "./bb-cli.ts";
import {
  buildHolder,
  cursorHolderFields,
  resetCursorHolderFields,
  type BbHolderOverlay,
  type BbPollCursor,
} from "./bb-cursor.ts";
import { bbBin, type BbEffort, type BbOptions } from "./bb-options.ts";
import {
  BB_WORKTREE_PREFACE,
  existingSeatEnvironment,
  requireRoot,
  resolveParentThread,
  resolveSectionName,
} from "./bb-routing.ts";
import { collectBbWork } from "./bb-usage.ts";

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

const formatUsdThreshold = (n: number): string => (n >= 0.01 || n === 0 ? n.toFixed(2) : String(n));

export const hasRotationPolicy = (options: BbOptions): boolean =>
  options.rotateAfterTurns !== undefined ||
  options.rotateAfterUsd !== undefined ||
  options.rotateAfterCacheRead !== undefined;

export function evaluateRotation(
  cursor: BbPollCursor,
  options: BbOptions,
): BbRotationTrigger | undefined {
  if (options.rotateAfterTurns !== undefined) {
    const turns = cursor.threadTurns ?? 0;
    if (turns >= options.rotateAfterTurns) {
      return { reason: `turns=${turns}>=${options.rotateAfterTurns}` };
    }
  }
  if (options.rotateAfterUsd !== undefined) {
    const usd = cursor.threadUsd ?? 0;
    if (usd >= options.rotateAfterUsd) {
      return {
        reason: `usd=${formatUsdThreshold(usd)}>=${formatUsdThreshold(options.rotateAfterUsd)}`,
      };
    }
  }
  if (options.rotateAfterCacheRead !== undefined) {
    const cacheRead = cursor.threadCacheRead ?? 0;
    if (cacheRead >= options.rotateAfterCacheRead) {
      return { reason: `cacheRead=${cacheRead}>=${options.rotateAfterCacheRead}` };
    }
  }
  return undefined;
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

function tryBb(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
): string | undefined {
  try {
    const out = powers.process({ executable: bbBin(options), args });
    return out.exitCode === 0 ? out.stdout : undefined;
  } catch {
    return undefined;
  }
}

export interface BbParkResult {
  readonly work?: readonly RunnerWork[] | undefined;
  readonly overlay?: BbHolderOverlay | undefined;
  readonly holderFields: Readonly<Record<string, string>>;
}

export function parkIdleBb(input: {
  readonly shown: BbShowResult;
  readonly updatedAt: number;
  readonly options: BbOptions;
  readonly powers: WorldPowers;
  readonly cursor: BbPollCursor;
  readonly overlay: BbHolderOverlay | undefined;
  readonly resetFromOldThread: boolean;
}): BbParkResult | undefined {
  const { shown, updatedAt, options, powers, cursor, overlay, resetFromOldThread } = input;
  if (tryBb(options, bbStopArgs(shown.id), powers) === undefined) return undefined;
  const afterStdout = tryBb(options, bbShowArgs(shown.id), powers);
  let afterShown: BbShowResult | undefined;
  if (afterStdout !== undefined) {
    try {
      afterShown = parseBbShow(afterStdout, shown.id);
    } catch {
      afterShown = undefined;
    }
  }
  const postStopUpdatedAt = afterShown?.updatedAt;
  const stamp = String(postStopUpdatedAt ?? updatedAt);
  if (
    afterShown !== undefined &&
    postStopUpdatedAt !== undefined &&
    postStopUpdatedAt !== updatedAt
  ) {
    const collected = collectBbWork(afterShown, options, powers, cursor, overlay);
    if (collected.cursor !== undefined) {
      return {
        ...(collected.work !== undefined && collected.work.length > 0
          ? { work: collected.work }
          : {}),
        ...(collected.overlay !== undefined ? { overlay: collected.overlay } : {}),
        holderFields: {
          ...cursorHolderFields(shown.id, collected.cursor, resetFromOldThread),
          pollThread: shown.id,
          pollUpdatedAt: stamp,
          parkedUpdatedAt: stamp,
        },
      };
    }
    return {
      ...(overlay !== undefined ? { overlay } : {}),
      holderFields: { pollThread: shown.id, parkedUpdatedAt: stamp },
    };
  }
  return {
    ...(overlay !== undefined ? { overlay } : {}),
    holderFields: { pollThread: shown.id, pollUpdatedAt: stamp, parkedUpdatedAt: stamp },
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

  // Best-effort post-spawn cleanup: discover and re-parent all live children (including hidden
  // threads) before archiving oldRef because `bb thread archive` cascades to descendants. Always
  // attempt `bb thread stop`, but skip `bb thread archive` whenever child discovery or any child
  // reparent fails so no active child seat can be archived by cascade.
  const listStdout = tryBb(effectiveOptions, bbThreadListChildrenArgs(oldRef), powers);
  const childIds = listStdout !== undefined ? parseBbThreadListIds(listStdout) : undefined;
  let safeToArchive = childIds !== undefined;
  if (childIds !== undefined) {
    for (const childId of childIds) {
      if (childId === oldRef || childId === newId) continue;
      if (tryBb(effectiveOptions, bbThreadReparentArgs(childId, newId), powers) === undefined) {
        safeToArchive = false;
      }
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
