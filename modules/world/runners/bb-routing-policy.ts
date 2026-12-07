/** Runtime account/provider routing policy for bb-hosted seats (QuickJS-pure). */

import { RunnerError, parseIsoUtc, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import { resolveRoutingRule, type RouteContext, type RouteScopeLike } from "../../config/index.ts";
import { isRec, optStr, type Rec } from "./bb-cli.ts";
import { CURSOR_CLEARED, nonEmptyStr } from "./bb-cursor.ts";
import { serializeFailedAccounts } from "./bb-failover.ts";
import type { BbEffort } from "./bb-options.ts";
import { seatProject } from "./bb-routing.ts";

export interface AdoptedAccount {
  readonly id: string;
  readonly provider: string;
  readonly defaultModel?: string | undefined;
  readonly defaultEffort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
  readonly allowedAreas?: readonly string[] | undefined;
  readonly cacheTtlMs?: number | undefined;
  readonly enabled: boolean;
}

export interface AdoptedRouteTarget {
  readonly account: string;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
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
  readonly effort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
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

const EFFORT_BY_NAME: Readonly<Record<string, BbEffort>> = {
  low: "low",
  medium: "medium",
  high: "high",
  xhigh: "xhigh",
  max: "max",
};

function optEffort(rec: Rec, key: string): BbEffort | undefined {
  const val = optStr(rec, key);
  return val !== undefined ? EFFORT_BY_NAME[val] : undefined;
}

function parseStringRecord(val: unknown): Readonly<Record<string, string>> | undefined {
  if (!isRec(val)) return undefined;
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === "string" && v.length > 0) {
      out[k] = v;
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function parseRouteTarget(raw: unknown): AdoptedRouteTarget | undefined {
  if (!isRec(raw)) return undefined;
  const account = optStr(raw, "account");
  if (account === undefined) return undefined;
  const [model, effort] = [optStr(raw, "model"), optEffort(raw, "effort")];
  return {
    account,
    ...(model !== undefined ? { model } : {}),
    ...(effort !== undefined ? { effort } : {}),
  };
}

const filterNonEmptyStrings = (val: unknown): readonly string[] | undefined =>
  Array.isArray(val)
    ? val.filter((a): a is string => typeof a === "string" && a.length > 0)
    : undefined;

/** Reads `areas`, `projects[*].area`, `accounts[]`, and `routing[]` from unfiltered `powers.read.rules()`. */
export function readAdoptedRoutingRules(read: WorldPowers["read"]): AdoptedRoutingRules {
  const raw = read.rules();
  const projectAreas: Record<string, string> = {};
  const accounts = new Map<string, AdoptedAccount>();
  const routing: AdoptedRoutingRule[] = [];
  if (!isRec(raw)) return { projectAreas, accounts, routing };

  const rawAreas = filterNonEmptyStrings(raw["areas"]);
  const areas = rawAreas !== undefined && rawAreas.length > 0 ? rawAreas : undefined;
  if (isRec(raw["projects"])) {
    for (const [projectId, entry] of Object.entries(raw["projects"])) {
      const area = isRec(entry) ? optStr(entry, "area") : undefined;
      if (area !== undefined) projectAreas[projectId] = area;
    }
  }
  if (Array.isArray(raw["accounts"])) {
    for (const item of raw["accounts"]) {
      if (!isRec(item)) continue;
      const [id, provider] = [optStr(item, "id"), optStr(item, "provider")];
      if (id === undefined || provider === undefined) continue;
      const [defaultModel, defaultEffort, providerOptions, allowedAreas] = [
        optStr(item, "defaultModel"),
        optEffort(item, "defaultEffort"),
        parseStringRecord(item["providerOptions"]),
        filterNonEmptyStrings(item["allowedAreas"]),
      ];
      const cacheTtlMs = item["cacheTtlMs"];
      accounts.set(id, {
        id,
        provider,
        enabled: item["enabled"] !== false,
        ...(defaultModel !== undefined ? { defaultModel } : {}),
        ...(defaultEffort !== undefined ? { defaultEffort } : {}),
        ...(providerOptions !== undefined ? { providerOptions } : {}),
        ...(allowedAreas !== undefined ? { allowedAreas } : {}),
        ...(Number.isSafeInteger(cacheTtlMs) && Number(cacheTtlMs) > 0
          ? { cacheTtlMs: Number(cacheTtlMs) }
          : {}),
      });
    }
  }
  if (Array.isArray(raw["routing"])) {
    for (const item of raw["routing"]) {
      if (!isRec(item)) continue;
      const [rawMatch, prefer] = [item["match"], parseRouteTarget(item["prefer"])];
      if (!isRec(rawMatch) || prefer === undefined) continue;
      const [area, project, topicKind, role] = [
        optStr(rawMatch, "area"),
        optStr(rawMatch, "project"),
        optStr(rawMatch, "topicKind"),
        optStr(rawMatch, "role"),
      ];
      const maxEstimatedLines = nonNegativeInt(rawMatch["maxEstimatedLines"]);
      const fallback = Array.isArray(item["fallback"])
        ? item["fallback"]
            .map(parseRouteTarget)
            .filter((t): t is AdoptedRouteTarget => t !== undefined)
        : undefined;
      routing.push({
        match: {
          ...(area !== undefined ? { area } : {}),
          ...(project !== undefined ? { project } : {}),
          ...(topicKind !== undefined ? { topicKind } : {}),
          ...(role !== undefined ? { role } : {}),
          ...(maxEstimatedLines !== undefined ? { maxEstimatedLines } : {}),
        },
        prefer,
        ...(fallback !== undefined && fallback.length > 0 ? { fallback } : {}),
      });
    }
  }
  return { ...(areas !== undefined ? { areas } : {}), projectAreas, accounts, routing };
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

/** Resolves `(area, project, topicKind, role, estimatedLines)` for a seat from its binding and adopted rules (§3.1). */
export function resolveSeatRouteContext(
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

export function decideRoutedFollowUp(input: {
  readonly seat: RunnerSeatRef;
  readonly rule: AdoptedRoutingRule;
  readonly rules: AdoptedRoutingRules;
  readonly context: RouteContext;
  readonly existingHolder: Readonly<Record<string, string>> | undefined;
  readonly failedAccounts: Readonly<Record<string, string>>;
  readonly rawFailedCount: number;
  readonly nowMs?: number | undefined;
  readonly providerAvailability?: ReadonlyMap<string, boolean> | undefined;
}): RoutedWakeDecision {
  const { seat, rule, existingHolder, failedAccounts, rawFailedCount } = input;
  const resolved = resolveEligibleCandidates(input);
  const preferred = requireEligibleCandidate(seat, resolved);
  const currentAccount =
    nonEmptyStr(existingHolder?.["routedAccount"]) ?? nonEmptyStr(existingHolder?.["account"]);
  const currentProvider = nonEmptyStr(existingHolder?.["provider"]);
  const previousPrefer = nonEmptyStr(existingHolder?.["routedPrefer"]);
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
    const hasRoutedModel = existingHolder !== undefined && "routedModel" in existingHolder;
    const hasRoutedEffort = existingHolder !== undefined && "routedEffort" in existingHolder;
    const currentModel = hasRoutedModel
      ? nonEmptyStr(existingHolder["routedModel"])
      : nonEmptyStr(existingHolder?.["model"]);
    const currentEffort = hasRoutedEffort
      ? nonEmptyStr(existingHolder["routedEffort"])
      : nonEmptyStr(existingHolder?.["effort"]);
    const modelRemoved = currentModel !== undefined && currentCandidate.model === undefined;
    const effortRemoved = currentEffort !== undefined && currentCandidate.effort === undefined;
    if (modelRemoved || effortRemoved) {
      const cleared = [
        ...(modelRemoved ? ["model"] : []),
        ...(effortRemoved ? ["effort"] : []),
      ].join("+");
      return {
        kind: "migrate",
        candidate: currentCandidate,
        routedPrefer: preferAccount,
        reason: `override-cleared:${cleared}`,
        failedAccounts,
      };
    }
    const modelChanged =
      currentCandidate.model !== undefined && currentCandidate.model !== currentModel;
    const effortChanged =
      currentCandidate.effort !== undefined && currentCandidate.effort !== currentEffort;
    const failedAccountsChanged =
      rawFailedCount !== Object.keys(failedAccounts).length ||
      (rawFailedCount > 0 &&
        existingHolder?.["failedAccounts"] !== serializeFailedAccounts(failedAccounts));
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
