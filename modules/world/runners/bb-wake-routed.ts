/** Routed wake execution (initial spawn, in-place update, idle compaction, account move, reactive tell failover). */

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
  bbProviderModelsArgs,
  bbShowArgs,
  bbTellArgs,
  bbThreadUpdateModelArgs,
  parseBbProviderDefault,
  parseBbProviderInventory,
  type ProviderCaps,
} from "./bb-cli.ts";
import {
  CURSOR_CLEARED,
  buildHolder,
  nonEmptyStr,
  readPollCursor,
  readRotations,
  readSeat,
} from "./bb-cursor.ts";
import {
  hasRecordedFailedAccounts,
  isCompactionUnsupportedError,
  isProviderLevelError,
  parseFailedAccounts,
  recordFailedAccount,
  serializeFailedAccounts,
} from "./bb-failover.ts";
import { failoverCooldownMs, type BbOptions } from "./bb-options.ts";
import {
  buildCompactionPrompt,
  idleCompaction,
  rotateBbThread,
  type BbSpawnOverrides,
} from "./bb-rotate.ts";
import {
  decideRoutedFollowUp,
  requireEligibleCandidate,
  resolveEligibleCandidates,
  type AdoptedRoutingRule,
  type AdoptedRoutingRules,
  type CurrentSeatRoute,
  type ResolvedRouteCandidate,
  type RoutedWakeDecision,
} from "../routing/index.ts";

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
  readonly spawnFreshSeat: (
    seat: RunnerSeatRef,
    prompt: string,
    findings: () => string,
    options: BbOptions,
    powers: WorldPowers,
    holderExtra?: Readonly<Record<string, string>>,
    providerId?: string,
  ) => RunnerReport;
}

interface ModelUpdate {
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}

/**
 * The in-place `bb thread update` for a model or effort change. A removed override becomes the
 * provider's default from `bb provider models`; when that probe fails, `undefined` (no update).
 */
function modelUpdateFor(
  decision: RoutedWakeDecision & { readonly kind: "stay" },
  options: BbOptions,
  powers: WorldPowers,
  runBbRaw: RoutedWakeDeps["runBbRaw"],
): ModelUpdate | undefined {
  const { candidate, modelChanged, effortChanged } = decision;
  const clearing =
    (modelChanged && candidate.model === undefined) ||
    (effortChanged && candidate.effort === undefined);
  let fallback: ModelUpdate = {};
  if (clearing) {
    let found: ModelUpdate | undefined;
    try {
      const out = runBbRaw(options, bbProviderModelsArgs(candidate.provider), powers);
      found = out.exitCode === 0 ? parseBbProviderDefault(out.stdout) : undefined;
    } catch {
      found = undefined;
    }
    if (found === undefined) return undefined;
    fallback = found;
  }
  const model = modelChanged ? (candidate.model ?? fallback.model) : undefined;
  const effort = effortChanged ? (candidate.effort ?? fallback.effort) : undefined;
  if ((modelChanged && model === undefined) || (effortChanged && effort === undefined)) {
    return undefined;
  }
  return { model, effort };
}

interface ProviderProbe {
  readonly availability?: ReadonlyMap<string, boolean> | undefined;
  readonly capabilities?: ReadonlyMap<string, ProviderCaps> | undefined;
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
    const inventory = out.exitCode === 0 ? parseBbProviderInventory(out.stdout) : undefined;
    return {
      ...(inventory !== undefined
        ? { availability: inventory.availability, capabilities: inventory.capabilities }
        : {}),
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

export function readBbSeatRoute(
  holder: Readonly<Record<string, string>> | undefined,
): CurrentSeatRoute {
  const account = nonEmptyStr(holder?.["routedAccount"]) ?? nonEmptyStr(holder?.["account"]);
  const provider = nonEmptyStr(holder?.["provider"]);
  const prefer = nonEmptyStr(holder?.["routedPrefer"]);
  const hasRoutedModel = holder !== undefined && "routedModel" in holder;
  const hasRoutedEffort = holder !== undefined && "routedEffort" in holder;
  const model = hasRoutedModel
    ? nonEmptyStr(holder["routedModel"])
    : nonEmptyStr(holder?.["model"]);
  const effort = hasRoutedEffort
    ? nonEmptyStr(holder["routedEffort"])
    : nonEmptyStr(holder?.["effort"]);
  return {
    ...(account !== undefined ? { account } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(prefer !== undefined ? { prefer } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
  };
}

export function routedHolderFields(
  candidate: ResolvedRouteCandidate,
  routedPrefer: string,
  failedAccounts?: Readonly<Record<string, string>>,
  clearMissing = false,
): Record<string, string> {
  const out: Record<string, string> = {
    account: candidate.account,
    routedAccount: candidate.account,
    routedPrefer,
    routedModel: candidate.model ?? CURSOR_CLEARED,
    routedEffort: candidate.effort ?? CURSOR_CLEARED,
  };
  if (clearMissing && candidate.model === undefined) out["model"] = CURSOR_CLEARED;
  if (clearMissing && candidate.effort === undefined) out["effort"] = CURSOR_CLEARED;
  if (failedAccounts !== undefined) {
    out["failedAccounts"] = serializeFailedAccounts(failedAccounts);
  }
  return out;
}

export function wakeRoutedBb(input: {
  readonly seat: RunnerSeatRef;
  readonly prompt: string;
  readonly findings: () => string;
  readonly ref: string | undefined;
  readonly continuing: boolean;
  readonly options: BbOptions;
  readonly powers: WorldPowers;
  readonly adoptedRules: AdoptedRoutingRules;
  readonly context: RouteContext;
  readonly rule: AdoptedRoutingRule;
  readonly deps: RoutedWakeDeps;
}): RunnerReport {
  const {
    seat,
    prompt,
    findings,
    ref,
    continuing,
    options,
    powers,
    adoptedRules,
    context,
    rule,
    deps,
  } = input;
  const { runBbRaw, runBb, spawnFreshSeat } = deps;

  const existingSeatHolder =
    ref === undefined
      ? powers.read.seats().find((s) => s.phase === "active" && s.id === seat.seat)?.holder
      : undefined;
  const failedPollThread =
    ref === undefined
      ? nonEmptyStr(existingSeatHolder?.["pollFailedEvidence"])?.split("|")[0]
      : undefined;
  const effectiveRef =
    ref ??
    (failedPollThread !== undefined &&
    failedPollThread === nonEmptyStr(existingSeatHolder?.["thread"])
      ? failedPollThread
      : undefined);
  const recoveredFromPollFail = ref === undefined && effectiveRef !== undefined;

  if (effectiveRef === undefined) {
    const probe = probeBbProviderList(options, powers, runBbRaw);
    const existingFailed = parseFailedAccounts(existingSeatHolder, probe.nowMs);
    const resolved = resolveEligibleCandidates({
      rule,
      rules: adoptedRules,
      context,
      failedAccounts: existingFailed,
      nowMs: probe.nowMs,
      providerAvailability: probe.availability,
    });
    const candidate = requireEligibleCandidate(seat, resolved);
    return spawnFreshSeat(
      seat,
      prompt,
      findings,
      toCandidateOptions(options, candidate),
      powers,
      {
        ...routedHolderFields(
          candidate,
          rule.prefer.account,
          Object.keys(existingFailed).length > 0 ? existingFailed : undefined,
        ),
        ...(probe.capabilities?.get(candidate.provider)?.compaction === false
          ? { compactionUnsupportedProvider: candidate.provider }
          : {}),
      },
      candidate.provider,
    );
  }

  const existingHolder = readSeat(effectiveRef, powers)?.holder;
  const rawFailed = parseFailedAccounts(existingHolder);
  const rawFailedCount = Object.keys(rawFailed).length;
  const currentRoute = readBbSeatRoute(existingHolder);
  const currentAccount = currentRoute.account;

  // Never call `bb provider list` just to prune cooldowns on a healthy sticky wake:
  // only read host clock via `bb thread show` when the current account itself is listed in
  // `failedAccounts` (so we can tell if its cooldown expired before deciding stay vs migrate).
  let nowMs: number | undefined;
  if (currentAccount !== undefined && rawFailed[currentAccount] !== undefined) {
    nowMs = probeHostNowMs(effectiveRef, options, powers, runBbRaw);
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
      current: currentRoute,
      failedAccounts,
      previousFailedAccounts: rawFailed,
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
      current: currentRoute,
      failedAccounts,
      previousFailedAccounts: rawFailed,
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
      oldRef: effectiveRef,
      reason,
      prompt,
      options,
      powers,
      rotations: readRotations(existingHolder),
      findings: findings(),
      spawnOverrides: toSpawnOverrides(candidate),
      holderExtra: {
        ...routedHolderFields(candidate, routedPrefer, nextFailed, true),
        compactionUnsupportedProvider:
          probe?.capabilities?.get(candidate.provider)?.compaction === false
            ? candidate.provider
            : CURSOR_CLEARED,
      },
      includeLastOutput: true,
      runBb,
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
    return rotateTo(
      requireEligibleCandidate(seat, reResolved),
      decision.reason,
      decision.routedPrefer,
      prunedFailed,
    );
  }

  const recordedCompactionUnsupported = nonEmptyStr(
    existingHolder?.["compactionUnsupportedProvider"],
  );
  const compactionUnsupported = recordedCompactionUnsupported === decision.candidate.provider;
  const staleCompactionUnsupported =
    recordedCompactionUnsupported !== undefined && !compactionUnsupported;

  const compaction = compactionUnsupported
    ? undefined
    : idleCompaction({
        ref: effectiveRef,
        cursor: readPollCursor(effectiveRef, existingHolder),
        cacheTtlMs: adoptedRules.accounts.get(decision.candidate.account)?.cacheTtlMs,
        continuing,
        options,
        powers,
        runBbRaw,
      });

  const modelUpdate =
    decision.modelChanged || decision.effortChanged
      ? modelUpdateFor(decision, options, powers, runBbRaw)
      : undefined;
  if (modelUpdate !== undefined) {
    runBb(options, bbThreadUpdateModelArgs(effectiveRef, modelUpdate), powers);
  }

  const tellPrompt =
    compaction !== undefined
      ? buildCompactionPrompt(seat, compaction.reason, findings(), prompt)
      : prompt;
  let tellOut = runBbRaw(options, bbTellArgs(effectiveRef, compaction !== undefined), powers, {
    stdin: tellPrompt,
    seat,
  });
  let compactionRefused = false;
  if (compaction !== undefined && tellOut.exitCode !== 0) {
    const errText = `${tellOut.stderr.trim()}\n${tellOut.stdout.trim()}`.trim();
    if (!isProviderLevelError(errText) && isCompactionUnsupportedError(errText)) {
      compactionRefused = true;
      tellOut = runBbRaw(options, bbTellArgs(effectiveRef, false), powers, {
        stdin: prompt,
        seat,
      });
    }
  }
  const tellNowMs = parseIsoUtc(tellOut.endedAt) ?? parseIsoUtc(tellOut.startedAt);
  if (tellOut.exitCode !== 0) {
    const errText = `${tellOut.stderr.trim()}\n${tellOut.stdout.trim()}`.trim();
    const failedCompactFirst = compaction !== undefined && !compactionRefused;
    if (isProviderLevelError(errText) || failedCompactFirst) {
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
    recoveredFromPollFail ||
    compaction !== undefined ||
    compactionRefused ||
    staleCompactionUnsupported ||
    modelUpdate !== undefined ||
    decision.failedAccountsChanged ||
    failedPruned ||
    nonEmptyStr(existingHolder?.["routedPrefer"]) !== decision.routedPrefer;
  if (!shouldUpdateHolder) return { ref: effectiveRef, state: "working" };

  // A change not applied keeps the routed model and effort, so the next wake retries it.
  const keptRoute =
    (decision.modelChanged || decision.effortChanged) && modelUpdate === undefined
      ? {
          routedModel: existingHolder?.["routedModel"] ?? CURSOR_CLEARED,
          routedEffort: existingHolder?.["routedEffort"] ?? CURSOR_CLEARED,
        }
      : undefined;
  const compactionUnsupportedField = compactionRefused
    ? { compactionUnsupportedProvider: decision.candidate.provider }
    : staleCompactionUnsupported
      ? { compactionUnsupportedProvider: CURSOR_CLEARED }
      : undefined;
  return {
    ref: effectiveRef,
    state: "working",
    holder: buildHolder(
      effectiveRef,
      toCandidateOptions(options, decision.candidate),
      decision.candidate.provider,
      undefined,
      {
        ...routedHolderFields(
          decision.candidate,
          decision.routedPrefer,
          hasRecordedFailedAccounts(existingHolder) || failedPruned ? finalFailed : undefined,
        ),
        ...(recoveredFromPollFail ? { pollFailedEvidence: CURSOR_CLEARED } : {}),
        ...(modelUpdate?.model !== undefined ? { model: modelUpdate.model } : {}),
        ...(modelUpdate?.effort !== undefined ? { effort: modelUpdate.effort } : {}),
        ...keptRoute,
        ...compactionUnsupportedField,
      },
    ),
  };
}
