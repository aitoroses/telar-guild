import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  parseIsoUtc,
  type Runner,
  type RunnerReport,
  type RunnerSeatRef,
  type WorldPowers,
  type WorldProcessResult,
} from "telar/spec";
import { gitWorkspace } from "telar/std";
import {
  bbArchiveArgs,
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
  parseBbShowFailure,
  parseBbSpawn,
} from "./bb-cli.ts";
import {
  CURSOR_CLEARED,
  buildHolder,
  cursorHolderFields,
  holderOverlayFrom,
  nonEmptyStr,
  readPollCursor,
  readRotationCount,
  readSeatHolder,
} from "./bb-cursor.ts";
import {
  extractBbLogErrorText,
  isProviderLevelError,
  recordFailedAccount,
  serializeFailedAccounts,
} from "./bb-failover.ts";
import {
  BB_RUNNER_ID,
  BbEffortSchema,
  BbOptionsSchema,
  DEFAULT_FAILOVER_COOLDOWN_MS,
  bbBin,
  failoverCooldownMs,
  type BbEffort,
  type BbOptions,
} from "./bb-options.ts";
import {
  HANDOFF_OUTPUT_MAX_CHARS,
  buildRotatedPrompt,
  evaluateRotation,
  hasRotationPolicy,
  rotateBbThread,
  shouldIncludeHandoffOutput,
  truncateHandoffOutput,
  tryParkIdleBb,
  type BbRotationTrigger,
  type BbSpawnOverrides,
  type RotateBbThreadInput,
} from "./bb-rotate.ts";
import { matchSeatRoutingRule, readAdoptedRoutingRules } from "./bb-routing-policy.ts";
import {
  BB_WORKTREE_PREFACE,
  existingSeatEnvironment,
  prepareSeatEnvironment,
  projectGitRepos,
  requireRoot,
  resolveParentThread,
  resolveSectionName,
  seatProject,
  workspaceRoots,
} from "./bb-routing.ts";
import { collectBbWork } from "./bb-usage.ts";
import { wakeRoutedBb } from "./bb-wake-routed.ts";

export {
  BB_RUNNER_ID,
  BbEffortSchema,
  BbOptionsSchema,
  DEFAULT_FAILOVER_COOLDOWN_MS,
  type BbEffort,
  type BbOptions,
};
export {
  HANDOFF_OUTPUT_MAX_CHARS,
  buildRotatedPrompt,
  evaluateRotation,
  existingSeatEnvironment,
  resolveParentThread,
  resolveSectionName,
  rotateBbThread,
  shouldIncludeHandoffOutput,
  truncateHandoffOutput,
  type BbRotationTrigger,
  type BbSpawnOverrides,
  type RotateBbThreadInput,
};

function runBbRaw(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef },
): WorldProcessResult {
  return powers.process({
    executable: bbBin(options),
    args,
    ...(extra?.stdin !== undefined ? { stdin: extra.stdin } : {}),
    ...(extra?.seat !== undefined
      ? { env: { TELAR_SEAT: `${extra.seat.installation}/${extra.seat.seat}` } }
      : {}),
  });
}

function runBb(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef },
): string {
  const out = runBbRaw(options, args, powers, extra);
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

function spawnFreshSeat(
  seat: RunnerSeatRef,
  prompt: string,
  options: BbOptions,
  powers: WorldPowers,
  holderExtra?: Readonly<Record<string, string>>,
  providerId?: string,
): RunnerReport {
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
  return {
    ref: id,
    state: "working",
    holder: buildHolder(id, options, providerId, undefined, holderExtra),
  };
}

function wakeBb(
  seat: RunnerSeatRef,
  prompt: string,
  ref: string | undefined,
  options: BbOptions,
  powers: WorldPowers,
): RunnerReport {
  const adoptedRules = readAdoptedRoutingRules(powers.read);
  const matched = matchSeatRoutingRule(seat, adoptedRules, powers);
  if (matched !== undefined) {
    return wakeRoutedBb({
      seat,
      prompt,
      ref,
      options,
      powers,
      adoptedRules,
      context: matched.context,
      rule: matched.rule,
      deps: { runBbRaw, runBb, ensureBbSection, spawnFreshSeat },
    });
  }
  if (ref !== undefined) {
    if (hasRotationPolicy(options)) {
      const existingHolder = readSeatHolder(ref, powers);
      const cursor = readPollCursor(ref, existingHolder);
      const trigger = evaluateRotation(cursor, options);
      if (trigger !== undefined) {
        return rotateBbThread({
          seat,
          oldRef: ref,
          reason: trigger.reason,
          prompt,
          options,
          powers,
          rotationCount: readRotationCount(existingHolder),
          runBb,
          ensureBbSection,
        });
      }
    }
    runBb(options, bbTellArgs(ref), powers, { stdin: prompt, seat });
    return { ref, state: "working" };
  }
  return spawnFreshSeat(seat, prompt, options, powers);
}

function pollFailureKey(
  threadId: string,
  updatedAt: number | undefined,
  lastSeq: number | undefined,
): string {
  return `${threadId}|${updatedAt !== undefined ? String(updatedAt) : ""}|${String(lastSeq ?? -1)}`;
}

function pollBb(ref: string, options: BbOptions, powers: WorldPowers): RunnerReport {
  const showOut = runBbRaw(options, bbShowArgs(ref), powers);
  if (showOut.exitCode !== 0) {
    throw new RunnerError("RUNNER_ERROR", `bb thread show failed: ${showOut.stderr.trim()}`);
  }
  const shown = parseBbShow(showOut.stdout, ref);
  const showFailure = parseBbShowFailure(showOut.stdout);
  const existingHolder = readSeatHolder(ref, powers);
  const existingOverlay = holderOverlayFrom(existingHolder);
  const prevFailedEvidence = nonEmptyStr(existingHolder?.["pollFailedEvidence"]);
  const resetFromOldThread =
    existingHolder !== undefined &&
    nonEmptyStr(existingHolder["pollThread"]) !== undefined &&
    existingHolder["pollThread"] !== shown.id;
  const prevParkedUpdatedAt = resetFromOldThread
    ? undefined
    : nonEmptyStr(existingHolder?.["parkedUpdatedAt"]);
  if (shown.state === "working") {
    const clearFields =
      prevFailedEvidence !== undefined || prevParkedUpdatedAt !== undefined
        ? {
            ...(prevFailedEvidence !== undefined ? { pollFailedEvidence: CURSOR_CLEARED } : {}),
            ...(prevParkedUpdatedAt !== undefined ? { parkedUpdatedAt: CURSOR_CLEARED } : {}),
          }
        : undefined;
    return {
      ref: shown.id,
      state: shown.state,
      holder: buildHolder(shown.id, options, shown.providerId, existingOverlay, clearFields),
    };
  }
  const showNowMs = parseIsoUtc(showOut.endedAt) ?? parseIsoUtc(showOut.startedAt);
  const shouldParkIdle =
    options.parkIdleAfterMs !== undefined &&
    shown.state === "idle" &&
    !showFailure.isError &&
    shown.updatedAt !== undefined &&
    showNowMs !== undefined &&
    showNowMs - shown.updatedAt >= options.parkIdleAfterMs &&
    prevParkedUpdatedAt !== String(shown.updatedAt);
  const cursor = readPollCursor(ref, existingHolder);
  const preKey = pollFailureKey(shown.id, shown.updatedAt, cursor.lastSeq);
  const sameUpdatedAt =
    shown.updatedAt !== undefined && String(shown.updatedAt) === cursor.updatedAt;
  if (sameUpdatedAt && (!showFailure.isError || prevFailedEvidence === preKey)) {
    if (shouldParkIdle && shown.updatedAt !== undefined) {
      const parkedStamp = tryParkIdleBb(shown.id, shown.updatedAt, options, powers);
      if (parkedStamp !== undefined) {
        return {
          ref: shown.id,
          state: shown.state,
          holder: buildHolder(shown.id, options, shown.providerId, existingOverlay, {
            pollThread: shown.id,
            pollUpdatedAt: parkedStamp,
            parkedUpdatedAt: parkedStamp,
          }),
        };
      }
    }
    return { ref: shown.id, state: shown.state };
  }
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
  const accountId =
    nonEmptyStr(existingHolder?.["routedAccount"]) ?? nonEmptyStr(existingHolder?.["account"]);
  const pollNowMs = showNowMs ?? shown.updatedAt;
  const failureKey = pollFailureKey(
    shown.id,
    shown.updatedAt,
    collected.cursor?.lastSeq ?? cursor.lastSeq,
  );
  let failedAccountsJson: string | undefined;
  let nextFailedEvidence: string | undefined;
  if (showFailure.isError) {
    if (accountId !== undefined && pollNowMs !== undefined && failureKey !== prevFailedEvidence) {
      const logErr = extractBbLogErrorText(collected.rawLog);
      const combinedErr = [showFailure.errorText, logErr]
        .filter((s): s is string => s !== undefined && s.length > 0)
        .join(" | ");
      if (isProviderLevelError(combinedErr)) {
        const updated = recordFailedAccount(
          existingHolder,
          accountId,
          pollNowMs,
          failoverCooldownMs(options),
        );
        failedAccountsJson = serializeFailedAccounts(updated);
        nextFailedEvidence = failureKey;
      }
    }
  } else if (prevFailedEvidence !== undefined) {
    nextFailedEvidence = CURSOR_CLEARED;
  }
  const parkedStamp =
    shouldParkIdle && collected.cursor !== undefined && shown.updatedAt !== undefined
      ? tryParkIdleBb(shown.id, shown.updatedAt, options, powers)
      : undefined;
  const extraFields =
    cursorFields !== undefined ||
    failedAccountsJson !== undefined ||
    nextFailedEvidence !== undefined ||
    parkedStamp !== undefined
      ? {
          ...cursorFields,
          ...(failedAccountsJson !== undefined ? { failedAccounts: failedAccountsJson } : {}),
          ...(nextFailedEvidence !== undefined ? { pollFailedEvidence: nextFailedEvidence } : {}),
          ...(parkedStamp !== undefined
            ? { pollThread: shown.id, pollUpdatedAt: parkedStamp, parkedUpdatedAt: parkedStamp }
            : {}),
        }
      : undefined;
  return {
    ref: shown.id,
    state: shown.state,
    holder: buildHolder(shown.id, options, shown.providerId, collected.overlay, extraFields),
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
