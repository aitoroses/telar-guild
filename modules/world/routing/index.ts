/** Runtime-agnostic account and provider routing policy (QuickJS-pure). */

import { RunnerError, parseIsoUtc, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import {
  resolveRoutingRule,
  type Effort,
  type RouteContext,
  type RouteScopeLike,
} from "../../config/index.ts";
import { seatProject } from "../workspace/index.ts";

type Rec = Readonly<Record<string, unknown>>;

const optStr = (o: Rec, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" && v.length > 0 ? v : undefined;
};

export interface AdoptedAccount {
  readonly id: string;
  readonly provider: string;
  readonly defaultModel?: string | undefined;
  readonly defaultEffort?: Effort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
  readonly allowedAreas?: readonly string[] | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly enabled: boolean;
}

export interface AdoptedRouteTarget {
  readonly account: string;
  readonly model?: string | undefined;
  readonly effort?: Effort | undefined;
}

export interface AdoptedRoutingRule {
  readonly match: RouteScopeLike;
  readonly prefer: AdoptedRouteTarget;
  readonly fallback?: readonly AdoptedRouteTarget[] | undefined;
}

export interface AdoptedRoutingRules {
  readonly areas?: readonly string[] | undefined;
  readonly projectAreas: Readonly<Record<string, string>>;
  readonly accounts: ReadonlyMap<string, AdoptedAccount>;
  readonly routing: readonly AdoptedRoutingRule[];
}

export interface ResolvedRouteCandidate {
  readonly account: string;
  readonly provider: string;
  readonly model?: string | undefined;
  readonly effort?: Effort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
}

export interface CurrentSeatRoute {
  readonly account?: string | undefined;
  readonly provider?: string | undefined;
  readonly prefer?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
}

export interface RoutedWakeStay {
  readonly kind: "stay";
  readonly candidate: ResolvedRouteCandidate;
  readonly routedPrefer: string;
  readonly modelChanged: boolean;
  readonly effortChanged: boolean;
  readonly failedAccounts: Readonly<Record<string, string>>;
  readonly failedAccountsChanged: boolean;
}

export interface RoutedWakeMigrate {
  readonly kind: "migrate";
  readonly candidate: ResolvedRouteCandidate;
  readonly routedPrefer: string;
  readonly reason: string;
  readonly failedAccounts: Readonly<Record<string, string>>;
}

export type RoutedWakeDecision = RoutedWakeStay | RoutedWakeMigrate;

/** Resolves `(area, project, topicKind, role, estimatedLines)` for a seat from its binding and adopted rules (§3.1). */
function resolveSeatRouteContext(
  seat: RunnerSeatRef,
  rules: AdoptedRoutingRules,
  powers: Pick<WorldPowers, "read">,
): RouteContext {
  const project = seatProject(seat, powers);
  let area: string | undefined = project !== undefined ? rules.projectAreas[project] : undefined;
  let topicKind: string | undefined;
  let estimatedLines: number | undefined;
  if (seat.binding.kind === "case" || seat.binding.kind === "ancestor") {
    const boundCase = powers.read.case(seat.binding.case_id);
    if (boundCase !== undefined) {
      area ??= optStr(boundCase.data, "area");
      if (seat.binding.kind === "case" && boundCase.protocol === "conversation") {
        topicKind = optStr(boundCase.data, "kind");
      }
      if (seat.binding.kind === "case") {
        const size = boundCase.data["estimatedLines"];
        if (typeof size === "number" && Number.isFinite(size) && size >= 0) estimatedLines = size;
      }
    }
  }
  if (area === undefined && rules.areas?.length === 1) area = rules.areas[0];
  return {
    role: seat.role,
    ...(project !== undefined ? { project } : {}),
    ...(area !== undefined ? { area } : {}),
    ...(topicKind !== undefined ? { topicKind } : {}),
    ...(estimatedLines !== undefined ? { estimatedLines } : {}),
  };
}

export function resolveEligibleCandidates(input: {
  readonly rule: AdoptedRoutingRule;
  readonly rules: AdoptedRoutingRules;
  readonly context: RouteContext;
  readonly failedAccounts: Readonly<Record<string, string>>;
  readonly nowMs?: number | undefined;
  readonly providerAvailability?: ReadonlyMap<string, boolean> | undefined;
}): { readonly eligible: readonly ResolvedRouteCandidate[]; readonly skipped: readonly string[] } {
  const { rule, rules, context, failedAccounts, nowMs, providerAvailability } = input;
  const eligible: ResolvedRouteCandidate[] = [];
  const skipped: string[] = [];
  for (const target of [rule.prefer, ...(rule.fallback ?? [])]) {
    const acct = rules.accounts.get(target.account);
    if (acct === undefined) {
      skipped.push(`${target.account}(missing)`);
      continue;
    }
    if (!acct.enabled) {
      skipped.push(`${acct.id}(disabled)`);
      continue;
    }
    if (
      acct.allowedAreas !== undefined &&
      (context.area === undefined || !acct.allowedAreas.includes(context.area))
    ) {
      skipped.push(`${acct.id}(disallowed-area:${context.area ?? "unresolved"})`);
      continue;
    }
    const failedUntil = failedAccounts[acct.id];
    const untilMs = failedUntil !== undefined ? parseIsoUtc(failedUntil) : undefined;
    if (untilMs !== undefined && (nowMs === undefined || nowMs < untilMs)) {
      skipped.push(`${acct.id}(cooldown-until:${failedUntil})`);
      continue;
    }
    if (providerAvailability !== undefined && providerAvailability.get(acct.provider) !== true) {
      skipped.push(`${acct.id}(provider-unavailable:${acct.provider})`);
      continue;
    }
    const [model, effort] = [
      target.model ?? acct.defaultModel,
      target.effort ?? acct.defaultEffort,
    ];
    eligible.push({
      account: acct.id,
      provider: acct.provider,
      ...(model !== undefined ? { model } : {}),
      ...(effort !== undefined ? { effort } : {}),
      ...(acct.providerOptions !== undefined ? { providerOptions: acct.providerOptions } : {}),
    });
  }
  return { eligible, skipped };
}

export function requireEligibleCandidate(
  seat: RunnerSeatRef,
  result: {
    readonly eligible: readonly ResolvedRouteCandidate[];
    readonly skipped: readonly string[];
  },
): ResolvedRouteCandidate {
  const first = result.eligible[0];
  if (first === undefined) {
    throw new RunnerError(
      "NO_ELIGIBLE_ACCOUNT",
      `no eligible account for seat ${seat.installation}/${seat.seat} (${seat.role}); skipped: ${result.skipped.join(", ") || "(none)"}`,
    );
  }
  return first;
}

export function matchSeatRoutingRule(
  seat: RunnerSeatRef,
  rules: AdoptedRoutingRules,
  powers: Pick<WorldPowers, "read">,
): { readonly context: RouteContext; readonly rule: AdoptedRoutingRule } | undefined {
  if (rules.routing.length === 0) return undefined;
  const context = resolveSeatRouteContext(seat, rules, powers);
  const rule = resolveRoutingRule(rules.routing, context);
  return rule !== undefined ? { context, rule } : undefined;
}

function failedAccountsDiffer(
  previous: Readonly<Record<string, string>> | undefined,
  next: Readonly<Record<string, string>>,
): boolean {
  if (previous === undefined) return false;
  const prevKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return true;
  return prevKeys.some((k) => previous[k] !== next[k]);
}

export function decideRoutedFollowUp(input: {
  readonly seat: RunnerSeatRef;
  readonly rule: AdoptedRoutingRule;
  readonly rules: AdoptedRoutingRules;
  readonly context: RouteContext;
  readonly current: CurrentSeatRoute;
  readonly failedAccounts: Readonly<Record<string, string>>;
  readonly previousFailedAccounts?: Readonly<Record<string, string>> | undefined;
  readonly nowMs?: number | undefined;
  readonly providerAvailability?: ReadonlyMap<string, boolean> | undefined;
}): RoutedWakeDecision {
  const { seat, rule, current, failedAccounts, previousFailedAccounts } = input;
  const resolved = resolveEligibleCandidates(input);
  const preferred = requireEligibleCandidate(seat, resolved);
  const currentAccount = current.account;
  const currentProvider = current.provider;
  const previousPrefer = current.prefer;
  const preferAccount = rule.prefer.account;
  const currentCandidate =
    currentAccount !== undefined
      ? resolved.eligible.find((c) => c.account === currentAccount)
      : undefined;

  const sameProvider =
    currentCandidate !== undefined &&
    (currentProvider === undefined || currentCandidate.provider === currentProvider);
  const stickyHealthy =
    currentCandidate !== undefined &&
    sameProvider &&
    (currentAccount === preferAccount ||
      (previousPrefer !== undefined && preferAccount === previousPrefer));

  if (stickyHealthy) {
    // A removed override is a change too: the wake sets the provider default in place.
    const modelChanged = currentCandidate.model !== current.model;
    const effortChanged = currentCandidate.effort !== current.effort;
    const failedAccountsChanged = failedAccountsDiffer(previousFailedAccounts, failedAccounts);
    return {
      kind: "stay",
      candidate: currentCandidate,
      routedPrefer: preferAccount,
      modelChanged,
      effortChanged,
      failedAccounts,
      failedAccountsChanged,
    };
  }

  const reason =
    currentAccount === undefined
      ? `route-adopt:${preferred.account}`
      : currentCandidate === undefined
        ? `account-failover:${currentAccount}->${preferred.account}`
        : !sameProvider
          ? `provider-switch:${currentProvider ?? "unknown"}->${preferred.provider}`
          : `account-switch:${currentAccount}->${preferred.account}`;
  return {
    kind: "migrate",
    candidate: preferred,
    routedPrefer: preferAccount,
    reason,
    failedAccounts,
  };
}
