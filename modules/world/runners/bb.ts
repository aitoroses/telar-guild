import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  formatIsoUtc,
  type Runner,
  type RunnerReport,
  type RunnerSeatRef,
  type RunnerWork,
  type WorldPowers,
} from "telar/spec";
import { gitWorkspace } from "telar/std";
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
  parseBbProjectCreate,
  parseBbSectionCreate,
  parseBbSectionList,
  parseBbShow,
  parseBbSpawn,
  type BbShowResult,
} from "./bb-cli.ts";
import {
  MAX_RECENT_TURNS,
  buildHolder,
  cursorHolderFields,
  holderOverlayFrom,
  mergeRecentTurns,
  nonEmptyStr,
  parseUsageReply,
  readPollCursor,
  readSeatHolder,
  type BbHolderOverlay,
  type BbPollCursor,
  type BbRecentTurn,
} from "./bb-cursor.ts";
import { parseBbCompletedTurns, type BbCompletedTurnsResult } from "./bb-log.ts";
import {
  BB_RUNNER_ID,
  BbEffortSchema,
  BbOptionsSchema,
  type BbEffort,
  type BbOptions,
} from "./bb-options.ts";
import {
  BB_WORKTREE_PREFACE,
  prepareSeatEnvironment,
  projectGitRepos,
  requireRoot,
  resolveParentThread,
  resolveSectionName,
  seatProject,
  workspaceRoots,
} from "./bb-routing.ts";

export { BB_RUNNER_ID, BbEffortSchema, BbOptionsSchema, type BbEffort, type BbOptions };
export { resolveParentThread, resolveSectionName };

const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;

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
