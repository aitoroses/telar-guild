import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  parseIsoUtc,
  type Runner,
  type RunnerDebt,
  type RunnerReport,
  type RunnerSeatRef,
  type WorldPowers,
  type WorldProcessResult,
} from "telar/spec";
import { gitWorkspace } from "telar/std";
import {
  bbArchiveArgs,
  bbProjectDeleteArgs,
  bbProjectThreadListArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadTitle,
  parseBbShow,
  parseBbShowFailure,
  parseBbSpawn,
} from "./bb-cli.ts";
import { cleanupSeatCpuBudget, materializeSeatCpuBudget } from "./bb-cpu.ts";
import {
  CURSOR_CLEARED,
  buildHolder,
  cursorHolderFields,
  holderOverlayFrom,
  nonEmptyStr,
  readPollCursor,
  readSeat,
} from "./bb-cursor.ts";
import { pollFailureFields, pollFailureKey } from "./bb-failover.ts";
import { pendingFindingsBlock } from "./bb-findings.ts";
import { redirectQuestions } from "./bb-interactions.ts";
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
  ensureBbProject,
  rotateBbThread,
  shouldIncludeHandoffOutput,
  truncateHandoffOutput,
  type BbCompactionTrigger,
  type BbSpawnOverrides,
  type RotateBbThreadInput,
} from "./bb-rotate.ts";
import { matchSeatRoutingRule, readAdoptedRoutingRules } from "./bb-routing-policy.ts";
import {
  BB_SEAT_CPU_NOTE,
  BB_WORKTREE_PREFACE,
  existingSeatEnvironment,
  prepareSeatEnvironment,
  projectGitRepos,
  resolveParentThread,
  seatProject,
  workspaceRoots,
} from "./bb-routing.ts";
import { parseBbThreadList, settleSeatThreads } from "./bb-seat-threads.ts";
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
  existingSeatEnvironment,
  resolveParentThread,
  rotateBbThread,
  shouldIncludeHandoffOutput,
  truncateHandoffOutput,
  type BbCompactionTrigger,
  type BbSpawnOverrides,
  type RotateBbThreadInput,
};

function runBbRaw(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef; env?: Readonly<Record<string, string>> },
): WorldProcessResult {
  const env =
    extra?.seat !== undefined || extra?.env !== undefined
      ? {
          ...extra?.env,
          ...(extra?.seat !== undefined
            ? { TELAR_SEAT: `${extra.seat.installation}/${extra.seat.seat}` }
            : {}),
        }
      : undefined;
  return powers.process({
    executable: bbBin(options),
    args,
    ...(extra?.stdin !== undefined ? { stdin: extra.stdin } : {}),
    ...(env !== undefined ? { env } : {}),
  });
}

function runBb(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef; env?: Readonly<Record<string, string>> },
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

/** The first prompt of a new context: the worktree preface, the pending findings, telar's prompt. */
function firstPrompt(hasWorktree: boolean, findings: string, prompt: string): string {
  return [hasWorktree ? `${BB_WORKTREE_PREFACE}\n${BB_SEAT_CPU_NOTE}` : "", findings, prompt]
    .filter((part) => part.length > 0)
    .join("\n\n");
}

function spawnFreshSeat(
  seat: RunnerSeatRef,
  prompt: string,
  findings: () => string,
  options: BbOptions,
  powers: WorldPowers,
  holderExtra?: Readonly<Record<string, string>>,
  providerId?: string,
): RunnerReport {
  const project = ensureBbProject(seat, options, powers, runBb);
  const title = bbThreadTitle(seat, powers.read);
  const seatEnvironment = existingSeatEnvironment(seat, powers);
  const isProjectSeat = seatProject(seat, powers) !== undefined;
  const adopted = settleSeatThreads({
    seat,
    title,
    project,
    environment: seatEnvironment,
    options,
    powers,
  });
  if (adopted !== undefined) {
    const budget = isProjectSeat ? materializeSeatCpuBudget(seat, powers) : undefined;
    const wakePrompt = firstPrompt(seatEnvironment.hasWorktree, findings(), prompt);
    runBb(options, bbTellArgs(adopted), powers, {
      stdin: wakePrompt,
      seat,
      ...(budget !== undefined ? { env: budget.env } : {}),
    });
    return {
      ref: adopted,
      state: "working",
      holder: buildHolder(adopted, options, providerId, undefined, holderExtra),
    };
  }
  const { dir: environment, hasWorktree } = prepareSeatEnvironment(seat, powers);
  const budget = isProjectSeat ? materializeSeatCpuBudget(seat, powers) : undefined;
  const wakePrompt = firstPrompt(hasWorktree, findings(), prompt);
  const args = bbSpawnArgs({
    title,
    project,
    environment,
    parentThread: resolveParentThread(seat, options, powers),
    provider: options.provider,
    model: options.model,
    effort: options.effort,
    providerOptions: options.providerOptions,
  });
  const { id } = parseBbSpawn(
    runBb(options, args, powers, {
      stdin: wakePrompt,
      seat,
      ...(budget !== undefined ? { env: budget.env } : {}),
    }),
  );
  return {
    ref: id,
    state: "working",
    holder: buildHolder(id, options, providerId, undefined, holderExtra),
  };
}

function wakeBb(
  seat: RunnerSeatRef,
  prompt: string,
  debts: readonly RunnerDebt[],
  ref: string | undefined,
  continuing: boolean,
  options: BbOptions,
  powers: WorldPowers,
): RunnerReport {
  const findings = (): string => pendingFindingsBlock(debts, powers.read);
  const adoptedRules = readAdoptedRoutingRules(powers.read);
  const matched = matchSeatRoutingRule(seat, adoptedRules, powers);
  if (matched !== undefined) {
    return wakeRoutedBb({
      seat,
      prompt,
      findings,
      ref,
      continuing,
      options,
      powers,
      adoptedRules,
      context: matched.context,
      rule: matched.rule,
      deps: { runBbRaw, runBb, spawnFreshSeat },
    });
  }
  if (ref !== undefined) {
    const budget =
      seatProject(seat, powers) !== undefined ? materializeSeatCpuBudget(seat, powers) : undefined;
    runBb(options, bbTellArgs(ref), powers, {
      stdin: prompt,
      seat,
      ...(budget !== undefined ? { env: budget.env } : {}),
    });
    return { ref, state: "working" };
  }
  return spawnFreshSeat(seat, prompt, findings, options, powers);
}

function pollBb(ref: string, options: BbOptions, powers: WorldPowers): RunnerReport {
  const seat = readSeat(ref, powers);
  const report = pollThread(ref, options, powers, seat?.holder);
  return seat === undefined ? report : redirectQuestions(report, seat, options, powers);
}

function pollThread(
  ref: string,
  options: BbOptions,
  powers: WorldPowers,
  existingHolder: Readonly<Record<string, string>> | undefined,
): RunnerReport {
  const showOut = runBbRaw(options, bbShowArgs(ref), powers);
  if (showOut.exitCode !== 0) {
    throw new RunnerError("RUNNER_ERROR", `bb thread show failed: ${showOut.stderr.trim()}`);
  }
  const shown = parseBbShow(showOut.stdout, ref);
  const showFailure = parseBbShowFailure(showOut.stdout);
  const existingOverlay = holderOverlayFrom(existingHolder);
  const prevFailedEvidence = nonEmptyStr(existingHolder?.["pollFailedEvidence"]);
  const resetFromOldThread =
    existingHolder !== undefined &&
    nonEmptyStr(existingHolder["pollThread"]) !== undefined &&
    existingHolder["pollThread"] !== shown.id;
  if (shown.state === "working") {
    const clearFields =
      prevFailedEvidence !== undefined ? { pollFailedEvidence: CURSOR_CLEARED } : undefined;
    return {
      ref: shown.id,
      state: shown.state,
      holder: buildHolder(shown.id, options, shown.providerId, existingOverlay, clearFields),
    };
  }
  const showNowMs = parseIsoUtc(showOut.endedAt) ?? parseIsoUtc(showOut.startedAt);
  const cursor = readPollCursor(ref, existingHolder);
  const preKey = pollFailureKey(shown.id, shown.updatedAt, cursor.lastSeq);
  const sameUpdatedAt =
    shown.updatedAt !== undefined && String(shown.updatedAt) === cursor.updatedAt;
  if (sameUpdatedAt && (!showFailure.isError || prevFailedEvidence === preKey)) {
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
  const failureFields = pollFailureFields({
    showFailure,
    existingHolder,
    prevFailedEvidence,
    failureKey: pollFailureKey(
      shown.id,
      shown.updatedAt,
      collected.cursor?.lastSeq ?? cursor.lastSeq,
    ),
    pollNowMs: showNowMs ?? shown.updatedAt,
    cooldownMs: failoverCooldownMs(options),
    rawLog: collected.rawLog,
  });
  const extraFields =
    cursorFields !== undefined || failureFields !== undefined
      ? { ...cursorFields, ...failureFields }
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
  if (project !== undefined) {
    cleanupSeatCpuBudget(seat, powers);
  }
  const repos = project !== undefined ? projectGitRepos(project, powers) : undefined;
  if (repos !== undefined && Result.isSuccess(repos)) {
    gitWorkspace(powers, workspaceRoots(powers)).remove({
      seat: seat.seat,
      repos: repos.success.map((repo) => repo.id),
    });
  }
  if (options.project === undefined) deleteEmptyBbProject(seat, options, powers);
}

/**
 * Deletes the runner-created bb project, with its archived threads, once no unarchived thread is
 * left in it: the last seat a scratch or quickstart installation ends. A project the team set in
 * `options.project` is never deleted. A listing that fails deletes nothing and fails the end, so
 * telar keeps the seat open and `telar retire` retries the cleanup.
 */
function deleteEmptyBbProject(seat: RunnerSeatRef, options: BbOptions, powers: WorldPowers): void {
  const project = ensureBbProject(seat, options, powers, runBb);
  const listed = runBbRaw(options, bbProjectThreadListArgs(project), powers);
  const unarchived = listed.exitCode === 0 ? parseBbThreadList(listed.stdout) : undefined;
  if (unarchived === undefined) {
    throw new RunnerError(
      "RUNNER_ERROR",
      `bb thread list --project ${project} failed, so project cleanup did not run: ${listed.stderr.trim()}`,
    );
  }
  if (unarchived.length > 0) return;
  runBb(options, bbProjectDeleteArgs(project), powers);
}

export const bbRunner: Runner<typeof BB_RUNNER_ID, BbOptions> = defineRunner({
  id: BB_RUNNER_ID,
  options: Schema.toStandardSchemaV1(BbOptionsSchema, {
    parseOptions: { onExcessProperty: "error" },
  }),
  wake: (input, powers) =>
    wakeBb(
      input.seat,
      input.prompt,
      input.debts,
      input.ref,
      input.continuing,
      input.options,
      powers,
    ),
  poll: ({ ref, options }, powers) => pollBb(ref, options, powers),
  end: ({ seat, ref, options }, powers) => endBb(seat, ref, options, powers),
});
