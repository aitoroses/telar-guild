import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  ObserverError,
  type EvidenceRef,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import type { GithubPullEntry, GithubPullParams } from "telar/std";
import { UNMAPPED_LEGACY_REPO } from "../../primitives/index.ts";
import { GITHUB_TOKEN_SECRET_REF } from "../grants.ts";

export const SLUG_RE: RegExp = /^[^\s/?#]+$/;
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
  | "GITHUB_RATE_LIMITED"
  | "MISSING_REPO_ID";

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
    if (typeof repo !== "string" || repo.length === 0 || repo === UNMAPPED_LEGACY_REPO) {
      const allowed = Object.keys(p.byRepo).toSorted();
      throw new GithubGateBlockedError(
        "MISSING_REPO_ID",
        undefined,
        allowed.length > 0
          ? `outcome has no configured installation repo id (allowed: ${allowed.join(", ")}); reopen or stop the outcome`
          : "outcome has no configured installation repo id; reopen or stop the outcome",
      );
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
