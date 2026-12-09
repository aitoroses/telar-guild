import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { ObserverError, type WorldNetworkResponse, type WorldPowers } from "telar/spec";
import type { GithubPullEntry, GithubPullParams } from "telar/std";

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

const isSecretNotFound = (err: unknown): boolean =>
  (isRec(err) && err["code"] === "SECRET_NOT_FOUND") ||
  (err instanceof Error && err.message.includes("SECRET_NOT_FOUND"));

export type AuthMode = "env:GH_TOKEN" | "env:GITHUB_TOKEN" | "none";
export type GhFetch = (url: string, authErrorOn404: boolean) => WorldNetworkResponse;

export function createGithubFetcher(powers: WorldPowers, scheme: "http" | "https"): GhFetch {
  let resolvedAuth: AuthMode | undefined = scheme === "http" ? "none" : undefined;
  const call = (url: string, mode: AuthMode) =>
    powers.network({
      url,
      method: "GET",
      headers: GITHUB_HEADERS,
      ...(mode !== "none" ? { bearerSecret: mode } : {}),
    });

  return (url, authErrorOn404) => {
    let resp: WorldNetworkResponse | undefined;
    if (resolvedAuth !== undefined) {
      resp = call(url, resolvedAuth);
    } else {
      for (const mode of ["env:GH_TOKEN", "env:GITHUB_TOKEN", "none"] as const) {
        try {
          resp = call(url, mode);
          resolvedAuth = mode;
          break;
        } catch (err: unknown) {
          if (mode !== "none" && isSecretNotFound(err)) continue;
          throw err;
        }
      }
      if (resp === undefined)
        throw new ObserverError("GITHUB_AUTH_REQUIRED", `Unable to fetch ${url}`);
    }
    if (
      resolvedAuth === "none" &&
      scheme === "https" &&
      (resp.status === 401 || (authErrorOn404 && resp.status === 404))
    ) {
      throw new ObserverError(
        "GITHUB_AUTH_REQUIRED",
        `GitHub authentication required (set GH_TOKEN or GITHUB_TOKEN) to read ${url} (status ${String(resp.status)})`,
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
  readonly authErrorOn404: boolean;
  readonly label: string;
  readonly on422?: () => never;
}

export function fetchPage(
  fetchGh: GhFetch,
  url: string,
  options: FetchPagesOptions,
): readonly unknown[] {
  const resp = fetchGh(url, options.authErrorOn404);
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
  return parsed;
}

export function fetchPages(
  fetchGh: GhFetch,
  urlForPage: (page: number) => string,
  maxPages: number,
  options: FetchPagesOptions,
): readonly unknown[] {
  const all: unknown[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const parsed = fetchPage(fetchGh, urlForPage(page), options);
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
