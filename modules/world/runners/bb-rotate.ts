import type { RunnerReport, RunnerSeatRef, WorldPowers } from "telar/spec";
import {
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbThreadListChildrenArgs,
  bbThreadReparentArgs,
  bbThreadTitle,
  parseBbProjectCreate,
  parseBbSpawn,
  parseBbThreadListIds,
} from "./bb-cli.ts";
import { buildHolder, resetCursorHolderFields, type BbPollCursor } from "./bb-cursor.ts";
import { bbBin, type BbEffort, type BbOptions } from "./bb-options.ts";
import {
  BB_WORKTREE_PREFACE,
  existingSeatEnvironment,
  requireRoot,
  resolveParentThread,
  resolveSectionName,
} from "./bb-routing.ts";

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
  readonly runBb: (
    options: BbOptions,
    args: readonly string[],
    powers: WorldPowers,
    extra?: { stdin?: string; seat?: RunnerSeatRef },
  ) => string;
  readonly ensureBbSection: (name: string, options: BbOptions, powers: WorldPowers) => string;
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
): string {
  const lines = [
    `You are seat ${seat.installation}/${seat.seat} (${seat.role}) of a telar installation, continuing on a fresh thread rotated from ${oldRef} (${reason}).`,
    hasWorktree
      ? `${BB_WORKTREE_PREFACE} Your existing branch, commits, and files are preserved in this worktree; inspect \`git status\` / \`git diff\`, run \`telar show\`, and continue your work.`
      : "Run `telar show` and continue your work.",
  ];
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
    runBb,
    ensureBbSection,
  } = input;
  const effectiveOptions = applyOverrides(options, spawnOverrides);
  const { dir: environment, hasWorktree } = existingSeatEnvironment(seat, powers);
  const rotatedPrompt = buildRotatedPrompt(seat, oldRef, reason, hasWorktree, prompt);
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
    holder: buildHolder(
      newId,
      effectiveOptions,
      undefined,
      undefined,
      resetCursorHolderFields(newId, nextRotationCount),
    ),
  };
}
