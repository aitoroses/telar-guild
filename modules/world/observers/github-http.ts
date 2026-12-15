import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  ObserverError,
  type EvidenceRef,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import type { GithubPullEntry, GithubPullParams } from "telar/std";
import { GITHUB_TOKEN_SECRET_REF } from "../grants.ts";

export const SLUG_RE: RegExp = /^[^\s/?#]+$/;
export const SHA40_RE: RegExp = /^[0-9a-f]{40}$/i;
export const GITHUB_PAGE_SIZE = 100;
export const GITHUB_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  Accept: "application/vnd.github+json",
  "User-Agent": "telar-guild",
});

export type Rec = Readonly<Record<string, unknown>>;
export const isRec = (value: unknown): value is Rec =>
  Predicate.isObject(value) && !Array.isArray(value);
export const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3})\d*)?(Z|[+-]\d{2}:\d{2})$/;

/** QuickJS-pure ISO-8601 timestamp parser (QuickJS sandboxes omit wall-clock `Date`). */
export function parseIsoMs(iso: string): number | undefined {
  const m = ISO_TS_RE.exec(iso);
  if (m === null) return undefined;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const ms = m[7] === undefined ? 0 : Number(m[7].padEnd(3, "0"));
  const tz = m[8] ?? "Z";
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return undefined;
  }
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  const days = era * 146097 + doe - 719468;
  let offsetMin = 0;
  if (tz !== "Z") {
    const sign = tz[0] === "-" ? -1 : 1;
    offsetMin = sign * (Number(tz.slice(1, 3)) * 60 + Number(tz.slice(4, 6)));
  }
  return (((days * 24 + hour) * 60 + minute - offsetMin) * 60 + second) * 1000 + ms;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** QuickJS-pure canonical `YYYY-MM-DDTHH:MM:SS.sssZ` formatter for `evidence.at`. */
function formatIsoUtcMs(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const frac = ((ms % 1000) + 1000) % 1000;
  const days = Math.floor(totalSec / 86400);
  const rem = totalSec - days * 86400;
  const hour = Math.floor(rem / 3600);
  const minute = Math.floor((rem % 3600) / 60);
  const second = rem % 60;
  const z = days + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365,
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp + (mp < 10 ? 3 : -9);
  const year = month <= 2 ? y + 1 : y;
  return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}T${pad2(hour)}:${pad2(minute)}:${pad2(second)}.${String(frac).padStart(3, "0")}Z`;
}

export function normalizeEvidenceAt(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined;
  const ms = parseIsoMs(iso);
  return ms === undefined ? undefined : formatIsoUtcMs(ms);
}

export const GithubSlugSchema: Schema.Decoder<string> = Schema.String.check(
  Schema.isPattern(SLUG_RE),
);
export const GithubSchemeSchema: Schema.Decoder<"http" | "https"> = Schema.Literals([
  "http",
  "https",
]);

const GithubEntryStruct = Schema.Struct({
  owner: GithubSlugSchema,
  name: GithubSlugSchema,
  head: Schema.optionalKey(Schema.String),
  base: Schema.optionalKey(Schema.NonEmptyString),
  apiScheme: Schema.optionalKey(GithubSchemeSchema),
  apiAuthority: Schema.optionalKey(Schema.String),
});

export const GithubEntrySchema: Schema.Decoder<GithubPullEntry> = GithubEntryStruct;

export const GithubPullParamsSchema: Schema.Decoder<GithubPullParams> = Schema.Union([
  Schema.Struct({
    byRepo: Schema.Record(Schema.String, GithubEntryStruct),
    repo: Schema.optionalKey(Schema.String),
    head: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.NonEmptyString),
    apiScheme: Schema.optionalKey(GithubSchemeSchema),
    apiAuthority: Schema.optionalKey(Schema.String),
  }),
  GithubEntryStruct,
]);

const MAX_ERROR_MESSAGE_CHARS = 240;

export type GithubGateBlockCode =
  | "GITHUB_AUTH_MISSING"
  | "SECRET_NOT_FOUND"
  | "GITHUB_AUTH_FAILED"
  | "GITHUB_RATE_LIMITED";

export class GithubGateBlockedError extends Error {
  readonly code: GithubGateBlockCode;
  readonly status?: number;
  constructor(code: GithubGateBlockCode, status: number | undefined, message: string) {
    super(message);
    this.name = "GithubGateBlockedError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export function extractGithubAuthPowerCode(
  err: unknown,
): "GITHUB_AUTH_MISSING" | "SECRET_NOT_FOUND" | undefined {
  const code = isRec(err) ? err["code"] : undefined;
  if (code === "GITHUB_AUTH_MISSING" || code === "SECRET_NOT_FOUND") return code;
  if (err instanceof Error) {
    if (err.message.includes("GITHUB_AUTH_MISSING")) return "GITHUB_AUTH_MISSING";
    if (err.message.includes("SECRET_NOT_FOUND")) return "SECRET_NOT_FOUND";
  }
  return undefined;
}

function summarizeErrorMessage(raw: string, fallback: string): string {
  const collapsed = raw.replaceAll(/\s+/g, " ").trim();
  const chosen = collapsed.length > 0 ? collapsed : fallback;
  return chosen.length <= MAX_ERROR_MESSAGE_CHARS
    ? chosen
    : `${chosen.slice(0, MAX_ERROR_MESSAGE_CHARS - 3)}...`;
}

function extractGithubErrorMessage(body: string, fallback: string): string {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRec(parsed)) {
      const msg = nonEmpty(parsed["message"]);
      if (msg !== undefined) return summarizeErrorMessage(msg, fallback);
    }
  } catch {
    // Non-JSON body; fall back to plain text summary.
  }
  return summarizeErrorMessage(body, fallback);
}

function isRateLimitResponse(resp: WorldNetworkResponse): boolean {
  if (resp.status === 429) return true;
  if (resp.status !== 403) return false;
  for (const [key, value] of Object.entries(resp.headers)) {
    if (key.toLowerCase() === "x-ratelimit-remaining" && value.trim() === "0") return true;
  }
  return resp.body.toLowerCase().includes("rate limit");
}

export function githubGateBlockedResult(err: GithubGateBlockedError): {
  readonly ok: false;
  readonly evidence: {
    readonly status?: number;
    readonly refs: readonly [EvidenceRef];
  };
} {
  return {
    ok: false,
    evidence: {
      ...(err.status !== undefined ? { status: err.status } : {}),
      refs: [{ kind: "observer-error", id: `${err.code}: ${err.message}` }],
    },
  };
}

export function withGithubGateErrors<Args extends readonly unknown[], R>(
  fn: (...args: Args) => R,
): (...args: Args) => R | ReturnType<typeof githubGateBlockedResult> {
  return (...args) => {
    try {
      return fn(...args);
    } catch (err: unknown) {
      if (err instanceof GithubGateBlockedError) return githubGateBlockedResult(err);
      throw err;
    }
  };
}

export type GhFetch = (url: string) => WorldNetworkResponse;

export function createGithubFetcher(powers: WorldPowers, scheme: "http" | "https"): GhFetch {
  return (url) => {
    let resp: WorldNetworkResponse;
    try {
      resp = powers.network({
        url,
        method: "GET",
        headers: GITHUB_HEADERS,
        ...(scheme === "https" ? { bearerSecret: GITHUB_TOKEN_SECRET_REF } : {}),
      });
    } catch (err: unknown) {
      const authCode = extractGithubAuthPowerCode(err);
      if (authCode !== undefined) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new GithubGateBlockedError(
          authCode,
          undefined,
          summarizeErrorMessage(detail, `GitHub authentication missing for ${url}`),
        );
      }
      throw err;
    }
    if (resp.status === 401) {
      throw new GithubGateBlockedError(
        "GITHUB_AUTH_FAILED",
        401,
        extractGithubErrorMessage(resp.body, `GitHub authentication failed for ${url}`),
      );
    }
    if (isRateLimitResponse(resp)) {
      throw new GithubGateBlockedError(
        "GITHUB_RATE_LIMITED",
        resp.status,
        extractGithubErrorMessage(resp.body, `GitHub rate limit exceeded for ${url}`),
      );
    }
    return resp;
  };
}

export function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch (err: unknown) {
    throw new ObserverError("INVALID_OBSERVER_RESPONSE", `invalid GitHub JSON: ${String(err)}`);
  }
}

export interface FetchPagesOptions {
  readonly label: string;
  readonly on422?: () => never;
}

export function fetchPages(
  fetchGh: GhFetch,
  urlForPage: (page: number) => string,
  maxPages: number,
  options: FetchPagesOptions,
): readonly unknown[] {
  const all: unknown[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const resp = fetchGh(urlForPage(page));
    if (resp.status === 422 && options.on422 !== undefined) options.on422();
    if (resp.status < 200 || resp.status >= 300) {
      throw new ObserverError(
        "GITHUB_API_ERROR",
        `GitHub ${options.label} API error (status ${String(resp.status)}): ${resp.body}`,
      );
    }
    const parsed = parseJson(resp.body);
    if (!Array.isArray(parsed)) {
      throw new ObserverError(
        "INVALID_OBSERVER_RESPONSE",
        `GitHub ${options.label} response must be a JSON array`,
      );
    }
    for (const item of parsed) all.push(item);
    if (parsed.length < GITHUB_PAGE_SIZE) return all;
  }
  throw new ObserverError(
    "GITHUB_API_ERROR",
    `GitHub ${options.label} pagination exceeded ${String(maxPages)} pages (${String(all.length)} items fetched)`,
  );
}

export interface ResolvedGithubPullTarget {
  readonly entry: GithubPullEntry;
  readonly head: string;
  readonly scheme: "http" | "https";
  readonly repoBase: string;
}

export function resolveGithubPullTarget(p: GithubPullParams, args: Rec): ResolvedGithubPullTarget {
  let entry: GithubPullEntry;
  if ("byRepo" in p) {
    const repo = p.repo ?? args["repo"];
    if (typeof repo !== "string" || repo.length === 0) {
      throw new ObserverError("INVALID_OBSERVER_PARAMS", 'missing string "repo" for byRepo lookup');
    }
    const found = p.byRepo[repo];
    if (found === undefined) {
      throw new ObserverError(
        "INVALID_OBSERVER_PARAMS",
        `no observer entry in byRepo for "${repo}"`,
      );
    }
    entry = found;
  } else {
    entry = p;
  }
  const head = nonEmpty(entry.head) ?? nonEmpty(p.head) ?? nonEmpty(args["head"]);
  if (head === undefined || !SLUG_RE.test(head)) {
    throw new ObserverError(
      "INVALID_OBSERVER_PARAMS",
      head === undefined
        ? 'missing non-empty string field "head"'
        : `invalid commit head "${head}"`,
    );
  }
  const scheme = entry.apiScheme ?? p.apiScheme ?? "https";
  const authority = nonEmpty(entry.apiAuthority) ?? nonEmpty(p.apiAuthority) ?? "api.github.com";
  return {
    entry,
    head,
    scheme,
    repoBase: `${scheme}://${authority}/repos/${entry.owner}/${entry.name}`,
  };
}
