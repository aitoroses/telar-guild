/** Provider-level failure classification and per-seat cooldown tracking (QuickJS-pure). */

import { formatIsoUtc, parseIsoUtc } from "telar/spec";
import { isRec, optStr, type BbShowFailure, type Rec } from "./bb-cli.ts";
import { CURSOR_CLEARED, nonEmptyStr } from "./bb-cursor.ts";

const PROVIDER_ERROR_PATTERNS: readonly RegExp[] = [
  /\b(?:quota|insufficient_quota|resource_exhausted)\b/i,
  /\brate[\s_-]?limit(?:ed|s|ing)?\b/i,
  /\btoo many requests\b/i,
  /\bhttp\s*429\b|\bstatus(?:\s*code)?[:=\s]+429\b|\berror\s*429\b|\b429\b/i,
  /\b(?:usage|plan|subscription|billing|credit|spend|spending|account)\s+limit\b/i,
  /\bcredit(?:s)?\s+(?:exhausted|depleted|insufficient|exceeded)\b/i,
  /\b(?:hit|reached|exceeded)\s+(?:your|the|its)?\s*(?:usage|rate|quota|plan|subscription|billing)?\s*limit\b/i,
  /\bauth(?:entication|orization)?\s+(?:expired|failed|error|invalid|required)\b/i,
  /\b(?:session|token|oauth|credentials?)\s+(?:expired|revoked|invalid)\b/i,
  /\bunauthorized\b|\bhttp\s*401\b|\bstatus(?:\s*code)?[:=\s]+401\b|\b401\b/i,
  /\binvalid[_\s]?api[_\s]?key\b|\bnot logged in\b|\bre-?authenticate\b/i,
  /\bprovider\b.{0,40}\b(?:unavailable|offline|overloaded|disabled|not available|down)\b/i,
  /\b(?:service|model|api|backend)\s+(?:temporarily\s+)?(?:unavailable|overloaded)\b/i,
  /\boverloaded(?:_error)?\b|\bat capacity\b/i,
  /\bhttp\s*(?:503|529)\b|\bstatus(?:\s*code)?[:=\s]+(?:503|529)\b/i,
];

export function parseFailedAccounts(
  holder: Readonly<Record<string, string>> | undefined,
  nowMs?: number,
): Record<string, string> {
  const raw = nonEmptyStr(holder?.["failedAccounts"]);
  if (raw === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRec(parsed)) return {};
  const out: Record<string, string> = {};
  for (const [accountId, until] of Object.entries(parsed)) {
    if (accountId.length === 0 || typeof until !== "string") continue;
    const untilMs = parseIsoUtc(until);
    if (untilMs === undefined) continue;
    if (nowMs !== undefined && untilMs <= nowMs) continue;
    out[accountId] = until;
  }
  return out;
}

export function hasRecordedFailedAccounts(
  holder: Readonly<Record<string, string>> | undefined,
): boolean {
  return Object.keys(parseFailedAccounts(holder)).length > 0;
}

export function serializeFailedAccounts(map: Readonly<Record<string, string>>): string {
  const keys = Object.keys(map).toSorted();
  if (keys.length === 0) return "{}";
  const sorted: Record<string, string> = {};
  for (const k of keys) {
    const val = map[k];
    if (val !== undefined) sorted[k] = val;
  }
  return JSON.stringify(sorted);
}

export function recordFailedAccount(
  existingHolder: Readonly<Record<string, string>> | undefined,
  accountId: string,
  nowMs: number,
  cooldownMs: number,
): Record<string, string> {
  const merged = parseFailedAccounts(existingHolder, nowMs);
  merged[accountId] = formatIsoUtc(nowMs + cooldownMs);
  return merged;
}

const COMPACTION_UNSUPPORTED_PATTERNS: readonly RegExp[] = [
  /\b(?:compaction_unsupported|unsupported_compaction|manual_compaction_unsupported)\b/i,
  /\b(?:does not|doesn't|do not|don't)\s+support\s+(?:manual\s+)?(?:context\s+)?compact(?:ion|ing)\b/i,
  /\b(?:manual\s+)?(?:context\s+)?compact(?:ion|ing)\s+(?:is\s+)?(?:not\s+supported|unsupported|disabled)\b/i,
  /\bno\s+manual\s+(?:context\s+)?compaction\b/i,
];

export function isProviderLevelError(text: string | undefined): boolean {
  if (text === undefined || text.trim().length === 0) return false;
  return PROVIDER_ERROR_PATTERNS.some((re) => re.test(text));
}

export function isCompactionUnsupportedError(text: string | undefined): boolean {
  if (text === undefined || text.trim().length === 0) return false;
  if (isProviderLevelError(text)) return false;
  return COMPACTION_UNSUPPORTED_PATTERNS.some((re) => re.test(text));
}

function readEventErrorText(data: Rec | undefined): string | undefined {
  if (data === undefined) return undefined;
  const parts: string[] = [];
  for (const key of ["error", "errorMessage", "message", "reason", "detail", "code"]) {
    const raw = data[key];
    if (typeof raw === "string" && raw.trim().length > 0) {
      parts.push(raw.trim());
    } else if (isRec(raw)) {
      for (const sub of ["code", "message", "error", "detail", "reason"]) {
        const s = optStr(raw, sub);
        if (s !== undefined && s.trim().length > 0) parts.push(s.trim());
      }
    }
  }
  return parts.length > 0 ? parts.join(": ") : undefined;
}

/** Extracts provider/turn error text from the latest failed event in `bb thread log --json`. */
export function extractBbLogErrorText(stdout: string | undefined): string | undefined {
  if (stdout === undefined || stdout.trim().length === 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const events: readonly unknown[] | undefined = Array.isArray(parsed)
    ? parsed
    : isRec(parsed) && Array.isArray(parsed["events"])
      ? parsed["events"]
      : undefined;
  if (events === undefined) return undefined;
  let latestError: string | undefined;
  for (const item of events) {
    if (!isRec(item)) continue;
    const type = optStr(item, "type");
    const data = isRec(item["data"]) ? item["data"] : undefined;
    if (type === "turn/completed") {
      const status = data !== undefined ? optStr(data, "status") : undefined;
      latestError =
        status === "error" || status === "failed" || data?.["error"] !== undefined
          ? readEventErrorText(data)
          : undefined;
    } else if (type === "turn/failed" || type === "thread/error" || type === "error") {
      const errText = readEventErrorText(data ?? item);
      if (errText !== undefined) latestError = errText;
    }
  }
  return latestError;
}

export function pollFailureKey(
  threadId: string,
  updatedAt: number | undefined,
  lastSeq: number | undefined,
): string {
  return `${threadId}|${updatedAt !== undefined ? String(updatedAt) : ""}|${String(lastSeq ?? -1)}`;
}

export function pollFailureFields(input: {
  readonly showFailure: BbShowFailure;
  readonly existingHolder: Readonly<Record<string, string>> | undefined;
  readonly prevFailedEvidence: string | undefined;
  readonly failureKey: string;
  readonly pollNowMs: number | undefined;
  readonly cooldownMs: number;
  readonly rawLog: string | undefined;
}): Readonly<Record<string, string>> | undefined {
  const {
    showFailure,
    existingHolder,
    prevFailedEvidence,
    failureKey,
    pollNowMs,
    cooldownMs,
    rawLog,
  } = input;
  if (!showFailure.isError) {
    return prevFailedEvidence !== undefined ? { pollFailedEvidence: CURSOR_CLEARED } : undefined;
  }
  const accountId =
    nonEmptyStr(existingHolder?.["routedAccount"]) ?? nonEmptyStr(existingHolder?.["account"]);
  if (accountId === undefined || pollNowMs === undefined || failureKey === prevFailedEvidence) {
    return undefined;
  }
  const logErr = extractBbLogErrorText(rawLog);
  const combinedErr = [showFailure.errorText, logErr]
    .filter((s): s is string => s !== undefined && s.length > 0)
    .join(" | ");
  if (!isProviderLevelError(combinedErr)) return undefined;
  const updated = recordFailedAccount(existingHolder, accountId, pollNowMs, cooldownMs);
  return {
    failedAccounts: serializeFailedAccounts(updated),
    pollFailedEvidence: failureKey,
  };
}
