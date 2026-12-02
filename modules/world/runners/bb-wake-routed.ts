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
} from "./bb-failover.ts";
import { failoverCooldownMs, type BbOptions } from "./bb-options.ts";
import {
  evaluateRotation,
  hasRotationPolicy,
  rotateBbThread,
  type BbSpawnOverrides,
} from "./bb-rotate.ts";
import {
  decideRoutedFollowUp,
  requireEligibleCandidate,
  resolveEligibleCandidates,
  routedHolderFields,
  type AdoptedRoutingRule,
  type AdoptedRoutingRules,
  type ResolvedRouteCandidate,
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
  let probe: ProviderProbe | undefined;
  const ensureProbe = (): ProviderProbe => {
    if (probe === undefined) probe = probeBbProviderList(options, powers, runBbRaw);
    return probe;
  };
  if (rawFailedCount > 0) ensureProbe();
  const failedAccounts =
    probe?.nowMs !== undefined ? parseFailedAccounts(existingHolder, probe.nowMs) : rawFailed;

  const decision = decideRoutedFollowUp({
    seat,
    rule,
    rules: adoptedRules,
    context,
    existingHolder,
    failedAccounts,
    rawFailedCount,
    nowMs: probe?.nowMs,
    providerAvailability: probe?.availability,
  });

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
    const reResolved = resolveEligibleCandidates({
      rule,
      rules: adoptedRules,
      context,
      failedAccounts,
      nowMs: probed.nowMs,
      providerAvailability: probed.availability,
    });
    const target = requireEligibleCandidate(seat, reResolved);
    return rotateTo(target, decision.reason, decision.routedPrefer, decision.failedAccounts);
  }

  if (hasRotationPolicy(options)) {
    const cursor = readPollCursor(ref, existingHolder);
    const trigger = evaluateRotation(cursor, options);
    if (trigger !== undefined) {
      const probed = ensureProbe();
      const reResolved = resolveEligibleCandidates({
        rule,
        rules: adoptedRules,
        context,
        failedAccounts: decision.failedAccounts,
        nowMs: probed.nowMs,
        providerAvailability: probed.availability,
      });
      const sameAccount = reResolved.eligible.find((c) => c.account === decision.candidate.account);
      const target = sameAccount ?? requireEligibleCandidate(seat, reResolved);
      return rotateTo(target, trigger.reason, decision.routedPrefer, decision.failedAccounts);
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
  if (tellOut.exitCode !== 0) {
    const errText = `${tellOut.stderr.trim()}\n${tellOut.stdout.trim()}`.trim();
    if (isProviderLevelError(errText)) {
      const nowMs = parseIsoUtc(tellOut.endedAt) ?? parseIsoUtc(tellOut.startedAt);
      const nextFailed =
        nowMs !== undefined
          ? recordFailedAccount(
              existingHolder,
              decision.candidate.account,
              nowMs,
              failoverCooldownMs(options),
            )
          : { ...decision.failedAccounts };
      const probed = ensureProbe();
      const reResolved = resolveEligibleCandidates({
        rule,
        rules: adoptedRules,
        context,
        failedAccounts: nextFailed,
        nowMs: nowMs ?? probed.nowMs,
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

  const shouldUpdateHolder =
    decision.modelChanged ||
    decision.effortChanged ||
    decision.failedAccountsChanged ||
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
        hasRecordedFailedAccounts(existingHolder) || decision.failedAccountsChanged
          ? decision.failedAccounts
          : undefined,
      ),
    ),
  };
}
