/** Routed wake execution (initial spawn, in-place update, hot migration, reactive tell failover). */

import {
  RunnerError,
  parseIsoUtc,
  type RunnerReport,
  type RunnerSeatRef,
  type WorldPowers,
  type WorldProcessResult,
} from "telar/spec";
import type { RouteContext } from "../../config/index.ts";
import {
  bbProviderListArgs,
  bbShowArgs,
  bbTellArgs,
  bbThreadUpdateModelArgs,
  parseBbProviderAvailability,
} from "./bb-cli.ts";
import {
  buildHolder,
  nonEmptyStr,
  readPollCursor,
  readRotationCount,
  readSeatHolder,
} from "./bb-cursor.ts";
import {
  hasRecordedFailedAccounts,
  isProviderLevelError,
  parseFailedAccounts,
  recordFailedAccount,
  serializeFailedAccounts,
} from "./bb-failover.ts";
import { failoverCooldownMs, type BbOptions } from "./bb-options.ts";
import {
  evaluateRotation,
  hasRotationPolicy,
  rotateBbThread,
  type BbSpawnOverrides,
} from "./bb-rotate.ts";
import { threadIsActive } from "./bb-seat-threads.ts";
import {
  decideRoutedFollowUp,
  requireEligibleCandidate,
  resolveEligibleCandidates,
  routedHolderFields,
  type AdoptedRoutingRule,
  type AdoptedRoutingRules,
  type ResolvedRouteCandidate,
  type RoutedWakeDecision,
} from "./bb-routing-policy.ts";

export interface RoutedWakeDeps {
  readonly runBbRaw: (
    options: BbOptions,
    args: readonly string[],
    powers: WorldPowers,
    extra?: { stdin?: string; seat?: RunnerSeatRef },
  ) => WorldProcessResult;
  readonly runBb: (
    options: BbOptions,
    args: readonly string[],
    powers: WorldPowers,
    extra?: { stdin?: string; seat?: RunnerSeatRef },
  ) => string;
  readonly ensureBbSection: (name: string, options: BbOptions, powers: WorldPowers) => string;
  readonly spawnFreshSeat: (
    seat: RunnerSeatRef,
    prompt: string,
    options: BbOptions,
    powers: WorldPowers,
    holderExtra?: Readonly<Record<string, string>>,
    providerId?: string,
  ) => RunnerReport;
}

interface ProviderProbe {
  readonly availability?: ReadonlyMap<string, boolean> | undefined;
  readonly nowMs?: number | undefined;
}

function probeBbProviderList(
  options: BbOptions,
  powers: WorldPowers,
  runBbRaw: RoutedWakeDeps["runBbRaw"],
): ProviderProbe {
  try {
    const out = runBbRaw(options, bbProviderListArgs(), powers);
    const nowMs = parseIsoUtc(out.endedAt) ?? parseIsoUtc(out.startedAt);
    const availability = out.exitCode === 0 ? parseBbProviderAvailability(out.stdout) : undefined;
    return {
      ...(availability !== undefined ? { availability } : {}),
      ...(nowMs !== undefined ? { nowMs } : {}),
    };
  } catch {
    return {};
  }
}

function probeHostNowMs(
  ref: string,
  options: BbOptions,
  powers: WorldPowers,
  runBbRaw: RoutedWakeDeps["runBbRaw"],
): number | undefined {
  try {
    const out = runBbRaw(options, bbShowArgs(ref), powers);
    return parseIsoUtc(out.endedAt) ?? parseIsoUtc(out.startedAt);
  } catch {
    return undefined;
  }
}

const toSpawnOverrides = (c: ResolvedRouteCandidate): BbSpawnOverrides => ({
  provider: c.provider,
  model: c.model,
  effort: c.effort,
  providerOptions: c.providerOptions,
});

const toCandidateOptions = (options: BbOptions, c: ResolvedRouteCandidate): BbOptions => ({
  ...options,
  provider: c.provider,
  model: c.model,
  effort: c.effort,
  providerOptions: c.providerOptions,
});

export function wakeRoutedBb(input: {
  readonly seat: RunnerSeatRef;
  readonly prompt: string;
  readonly ref: string | undefined;
  readonly options: BbOptions;
  readonly powers: WorldPowers;
  readonly adoptedRules: AdoptedRoutingRules;
  readonly context: RouteContext;
  readonly rule: AdoptedRoutingRule;
  readonly deps: RoutedWakeDeps;
}): RunnerReport {
  const { seat, prompt, ref, options, powers, adoptedRules, context, rule, deps } = input;
  const { runBbRaw, runBb, ensureBbSection, spawnFreshSeat } = deps;

  if (ref === undefined) {
    const probe = probeBbProviderList(options, powers, runBbRaw);
    const resolved = resolveEligibleCandidates({
      rule,
      rules: adoptedRules,
      context,
      failedAccounts: {},
      nowMs: probe.nowMs,
      providerAvailability: probe.availability,
    });
    const candidate = requireEligibleCandidate(seat, resolved);
    return spawnFreshSeat(
      seat,
      prompt,
      toCandidateOptions(options, candidate),
      powers,
      routedHolderFields(candidate, rule.prefer.account),
      candidate.provider,
    );
  }

  const existingHolder = readSeatHolder(ref, powers);
  const rawFailed = parseFailedAccounts(existingHolder);
  const rawFailedCount = Object.keys(rawFailed).length;
  const currentAccount =
    nonEmptyStr(existingHolder?.["routedAccount"]) ?? nonEmptyStr(existingHolder?.["account"]);

  // Never call `bb provider list` just to prune cooldowns on a healthy sticky wake:
  // only read host clock via `bb thread show` when the current account itself is listed in
  // `failedAccounts` (so we can tell if its cooldown expired before deciding stay vs migrate).
  let nowMs: number | undefined;
  if (currentAccount !== undefined && rawFailed[currentAccount] !== undefined) {
    nowMs = probeHostNowMs(ref, options, powers, runBbRaw);
  }
  let failedAccounts = nowMs !== undefined ? parseFailedAccounts(existingHolder, nowMs) : rawFailed;

  let probe: ProviderProbe | undefined;
  const ensureProbe = (): ProviderProbe => {
    if (probe === undefined) probe = probeBbProviderList(options, powers, runBbRaw);
    return probe;
  };

  let decision: RoutedWakeDecision;
  try {
    decision = decideRoutedFollowUp({
      seat,
      rule,
      rules: adoptedRules,
      context,
      existingHolder,
      failedAccounts,
      rawFailedCount,
      nowMs,
    });
  } catch (err) {
    if (
      !(err instanceof RunnerError) ||
      err.code !== "NO_ELIGIBLE_ACCOUNT" ||
      rawFailedCount === 0 ||
      nowMs !== undefined
    ) {
      throw err;
    }
    const probed = ensureProbe();
    nowMs = probed.nowMs;
    failedAccounts = nowMs !== undefined ? parseFailedAccounts(existingHolder, nowMs) : rawFailed;
    decision = decideRoutedFollowUp({
      seat,
      rule,
      rules: adoptedRules,
      context,
      existingHolder,
      failedAccounts,
      rawFailedCount,
      nowMs,
      providerAvailability: probed.availability,
    });
  }

  const rotateTo = (
    candidate: ResolvedRouteCandidate,
    reason: string,
    routedPrefer: string,
    nextFailed: Readonly<Record<string, string>>,
  ): RunnerReport =>
    rotateBbThread({
      seat,
      oldRef: ref,
      reason,
      prompt,
      options,
      powers,
      rotationCount: readRotationCount(existingHolder),
      spawnOverrides: toSpawnOverrides(candidate),
      holderExtra: routedHolderFields(candidate, routedPrefer, nextFailed, true),
      includeLastOutput: true,
      runBb,
      ensureBbSection,
    });

  if (decision.kind === "migrate") {
    const probed = ensureProbe();
    const effectiveNowMs = nowMs ?? probed.nowMs;
    const prunedFailed =
      effectiveNowMs !== undefined
        ? parseFailedAccounts(existingHolder, effectiveNowMs)
        : decision.failedAccounts;
    const reResolved = resolveEligibleCandidates({
      rule,
      rules: adoptedRules,
      context,
      failedAccounts: prunedFailed,
      nowMs: effectiveNowMs,
      providerAvailability: probed.availability,
    });
    const target = decision.reason.startsWith("override-cleared:")
      ? (reResolved.eligible.find((c) => c.account === decision.candidate.account) ??
        requireEligibleCandidate(seat, reResolved))
      : requireEligibleCandidate(seat, reResolved);
    return rotateTo(target, decision.reason, decision.routedPrefer, prunedFailed);
  }

  if (hasRotationPolicy(options)) {
    const cursor = readPollCursor(ref, existingHolder);
    const trigger = evaluateRotation(cursor, options);
    if (trigger !== undefined && !threadIsActive(ref, options, powers)) {
      const probed = ensureProbe();
      const effectiveNowMs = nowMs ?? probed.nowMs;
      const prunedFailed =
        effectiveNowMs !== undefined
          ? parseFailedAccounts(existingHolder, effectiveNowMs)
          : decision.failedAccounts;
      const reResolved = resolveEligibleCandidates({
        rule,
        rules: adoptedRules,
        context,
        failedAccounts: prunedFailed,
        nowMs: effectiveNowMs,
        providerAvailability: probed.availability,
      });
      const sameAccount = reResolved.eligible.find((c) => c.account === decision.candidate.account);
      const target = sameAccount ?? requireEligibleCandidate(seat, reResolved);
      return rotateTo(target, trigger.reason, decision.routedPrefer, prunedFailed);
    }
  }

  if (decision.modelChanged || decision.effortChanged) {
    runBb(
      options,
      bbThreadUpdateModelArgs(ref, {
        ...(decision.modelChanged ? { model: decision.candidate.model } : {}),
        ...(decision.effortChanged ? { effort: decision.candidate.effort } : {}),
      }),
      powers,
    );
  }

  const tellOut = runBbRaw(options, bbTellArgs(ref), powers, { stdin: prompt, seat });
  const tellNowMs = parseIsoUtc(tellOut.endedAt) ?? parseIsoUtc(tellOut.startedAt);
  if (tellOut.exitCode !== 0) {
    const errText = `${tellOut.stderr.trim()}\n${tellOut.stdout.trim()}`.trim();
    if (isProviderLevelError(errText)) {
      const nextFailed =
        tellNowMs !== undefined
          ? recordFailedAccount(
              existingHolder,
              decision.candidate.account,
              tellNowMs,
              failoverCooldownMs(options),
            )
          : { ...decision.failedAccounts };
      const probed = ensureProbe();
      const reResolved = resolveEligibleCandidates({
        rule,
        rules: adoptedRules,
        context,
        failedAccounts: nextFailed,
        nowMs: tellNowMs ?? probed.nowMs,
        providerAvailability: probed.availability,
      });
      const fallback = requireEligibleCandidate(seat, reResolved);
      return rotateTo(
        fallback,
        `tell-failover:${decision.candidate.account}->${fallback.account}`,
        decision.routedPrefer,
        nextFailed,
      );
    }
    throw new RunnerError("RUNNER_ERROR", `bb thread tell failed: ${tellOut.stderr.trim()}`);
  }

  // Prune any expired failedAccounts using `tellOut`'s host timestamp without any extra bb call.
  const effectiveNowMs = tellNowMs ?? nowMs;
  const finalFailed =
    rawFailedCount > 0 && effectiveNowMs !== undefined
      ? parseFailedAccounts(existingHolder, effectiveNowMs)
      : decision.failedAccounts;
  const failedPruned =
    rawFailedCount > 0 &&
    (Object.keys(finalFailed).length !== rawFailedCount ||
      existingHolder?.["failedAccounts"] !== serializeFailedAccounts(finalFailed));

  const shouldUpdateHolder =
    decision.modelChanged ||
    decision.effortChanged ||
    decision.failedAccountsChanged ||
    failedPruned ||
    nonEmptyStr(existingHolder?.["routedPrefer"]) !== decision.routedPrefer;
  if (!shouldUpdateHolder) return { ref, state: "working" };

  return {
    ref,
    state: "working",
    holder: buildHolder(
      ref,
      toCandidateOptions(options, decision.candidate),
      decision.candidate.provider,
      undefined,
      routedHolderFields(
        decision.candidate,
        decision.routedPrefer,
        hasRecordedFailedAccounts(existingHolder) || failedPruned ? finalFailed : undefined,
      ),
    ),
  };
}
