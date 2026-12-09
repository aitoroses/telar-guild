import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  ObserverError,
  defineObserver,
  type EvidenceRef,
  type Observer,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import type { GithubPullEntry, GithubPullParams } from "telar/std";
import {
  MAX_PROD_LINES,
  ancestorDirs,
  evaluatePrProdSize,
  isProductionPath,
  parseGitattributesGenerated,
  type PrDiffFile,
} from "../prod-diff.ts";

export const GITHUB_PR_PROD_SIZE_OBSERVER_ID = "guild/observe/github-pr-prod-size/1" as const;

export type GithubPrProdSizeParams = GithubPullParams & {
  readonly maxLines?: number;
};

const SLUG_RE = /^[^\s/?#]+$/;
const GITHUB_PAGE_SIZE = 100;
const MAX_PULL_PAGES = 10;
const MAX_FILE_PAGES = 30;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const GITHUB_HEADERS = Object.freeze({
  Accept: "application/vnd.github+json",
  "User-Agent": "telar-guild",
});

type Rec = Readonly<Record<string, unknown>>;
const isRec = (value: unknown): value is Rec => Predicate.isObject(value) && !Array.isArray(value);
const nonEmpty = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const Slug = Schema.String.check(Schema.isPattern(SLUG_RE));
const Scheme = Schema.Literals(["http", "https"]);
const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const EntrySchema = Schema.Struct({
  owner: Slug,
  name: Slug,
  head: Schema.optionalKey(Schema.String),
  base: Schema.optionalKey(Schema.NonEmptyString),
  apiScheme: Schema.optionalKey(Scheme),
  apiAuthority: Schema.optionalKey(Schema.String),
});
const ParamsSchema = Schema.Union([
  Schema.Struct({
    byRepo: Schema.Record(Schema.String, EntrySchema),
    repo: Schema.optionalKey(Schema.String),
    head: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.NonEmptyString),
    apiScheme: Schema.optionalKey(Scheme),
    apiAuthority: Schema.optionalKey(Schema.String),
    maxLines: Schema.optionalKey(NonNegInt),
  }),
  Schema.Struct({
    ...EntrySchema.fields,
    maxLines: Schema.optionalKey(NonNegInt),
  }),
]);

const isSecretNotFound = (err: unknown): boolean =>
  (isRec(err) && err["code"] === "SECRET_NOT_FOUND") ||
  (err instanceof Error && err.message.includes("SECRET_NOT_FOUND"));

/** QuickJS-pure UTF-8 base64 decoder (GitHub Contents API wraps lines with newlines). */
export function decodeBase64Utf8(encoded: string): string {
  const bytes: number[] = [];
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < encoded.length; i += 1) {
    const idx = BASE64_ALPHABET.indexOf(encoded[i] ?? "");
    if (idx === -1) continue;
    buf = (buf << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 0xff);
    }
  }
  let out = "";
  for (let i = 0; i < bytes.length;) {
    const b0 = bytes[i++] ?? 0;
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      out += String.fromCharCode(((b0 & 0x1f) << 6) | ((bytes[i++] ?? 0) & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | ((bytes[i++] ?? 0) & 0x3f),
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++] ?? 0;
      const b2 = bytes[i++] ?? 0;
      const cp =
        (((b0 & 0x07) << 18) |
          ((b1 & 0x3f) << 12) |
          ((b2 & 0x3f) << 6) |
          ((bytes[i++] ?? 0) & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      out += String.fromCharCode(b0);
    }
  }
  return out;
}

type AuthMode = "env:GH_TOKEN" | "env:GITHUB_TOKEN" | "none";
type GhFetch = (url: string, authErrorOn404: boolean) => WorldNetworkResponse;

function createGithubFetcher(powers: WorldPowers, scheme: "http" | "https"): GhFetch {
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

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch (err: unknown) {
    throw new ObserverError("INVALID_OBSERVER_RESPONSE", `invalid GitHub JSON: ${String(err)}`);
  }
}

function fetchPages(
  fetchGh: GhFetch,
  urlForPage: (page: number) => string,
  maxPages: number,
  options: {
    readonly authErrorOn404: boolean;
    readonly label: string;
    readonly on422?: () => never;
  },
): readonly unknown[] {
  const all: unknown[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const resp = fetchGh(urlForPage(page), options.authErrorOn404);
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

interface MatchedPull {
  readonly number: number;
  readonly headSha: string;
  readonly baseRef?: string;
  readonly baseSha?: string;
  readonly state?: string;
  readonly url?: string;
}

function parsePullItem(item: unknown): MatchedPull | undefined {
  if (!isRec(item) || !isRec(item["head"])) return undefined;
  const sha = nonEmpty(item["head"]["sha"]);
  const num = item["number"];
  if (sha === undefined || typeof num !== "number" || !Number.isInteger(num) || num <= 0) {
    return undefined;
  }
  const baseObj = isRec(item["base"]) ? item["base"] : undefined;
  const baseRef = baseObj !== undefined ? nonEmpty(baseObj["ref"]) : undefined;
  const baseSha = baseObj !== undefined ? nonEmpty(baseObj["sha"]) : undefined;
  const state = nonEmpty(item["state"]);
  const url = nonEmpty(item["html_url"]);
  return {
    number: num,
    headSha: sha,
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(baseSha !== undefined ? { baseSha } : {}),
    ...(state !== undefined ? { state } : {}),
    ...(url !== undefined ? { url } : {}),
  };
}

function selectTargetPull(
  rawList: readonly unknown[],
  head: string,
  base: string | undefined,
): MatchedPull | undefined {
  const want = head.toLowerCase();
  const matches: MatchedPull[] = [];
  for (const item of rawList) {
    const parsed = parsePullItem(item);
    if (parsed === undefined || !parsed.headSha.toLowerCase().startsWith(want)) continue;
    matches.push(parsed);
  }
  if (matches.length === 0) return undefined;
  const open = matches.filter((m) => m.state === "open");
  const byState = open.length > 0 ? open : matches;
  const onBase = base !== undefined ? byState.filter((m) => m.baseRef === base) : [];
  const pool = onBase.length > 0 ? onBase : byState;
  return pool.reduce((best, cur) => (cur.number > best.number ? cur : best));
}

function findPullByNumber(rawList: readonly unknown[], prNumber: number): MatchedPull | undefined {
  for (const item of rawList) {
    const parsed = parsePullItem(item);
    if (parsed !== undefined && parsed.number === prNumber) return parsed;
  }
  return undefined;
}

function resolveTarget(p: GithubPrProdSizeParams, args: Rec) {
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
  const rawMax = p.maxLines ?? args["maxLines"];
  if (typeof rawMax !== "number" || !Number.isInteger(rawMax) || rawMax < 0) {
    throw new ObserverError(
      "INVALID_OBSERVER_PARAMS",
      'missing non-negative integer field "maxLines"',
    );
  }
  const scheme = entry.apiScheme ?? p.apiScheme ?? "https";
  const authority = nonEmpty(entry.apiAuthority) ?? nonEmpty(p.apiAuthority) ?? "api.github.com";
  return {
    entry,
    head,
    maxLines: rawMax,
    scheme,
    repoBase: `${scheme}://${authority}/repos/${entry.owner}/${entry.name}`,
  };
}

function parsePrFiles(rawFiles: readonly unknown[]): readonly PrDiffFile[] {
  const files: PrDiffFile[] = [];
  for (const item of rawFiles) {
    if (!isRec(item)) continue;
    const filename = nonEmpty(item["filename"]);
    if (filename === undefined) continue;
    const additions = typeof item["additions"] === "number" ? item["additions"] : undefined;
    const deletions = typeof item["deletions"] === "number" ? item["deletions"] : undefined;
    const changes = typeof item["changes"] === "number" ? item["changes"] : undefined;
    files.push({
      filename,
      ...(additions !== undefined ? { additions } : {}),
      ...(deletions !== undefined ? { deletions } : {}),
      ...(changes !== undefined ? { changes } : {}),
    });
  }
  return files;
}

function fetchGitattributesText(
  fetchGh: GhFetch,
  repoBase: string,
  attrPath: string,
  head: string,
): string | undefined {
  const resp = fetchGh(`${repoBase}/contents/${attrPath}?ref=${head}`, false);
  if (resp.status === 404) return undefined;
  if (resp.status < 200 || resp.status >= 300) {
    return attrPath === ".gitattributes" ? undefined : "* -linguist-generated\n";
  }
  const parsed = parseJson(resp.body);
  if (!isRec(parsed)) return undefined;
  const content = parsed["content"];
  if (typeof content !== "string" || content.length === 0) return undefined;
  return nonEmpty(parsed["encoding"]) === "base64" ? decodeBase64Utf8(content) : content;
}

function fetchNestedGitattributes(
  fetchGh: GhFetch,
  repoBase: string,
  head: string,
  files: readonly PrDiffFile[],
  generatedPatterns: readonly string[],
): Readonly<Record<string, string>> | undefined {
  if (generatedPatterns.length === 0) return undefined;
  const dirs = new Set<string>();
  for (const file of files) {
    if (isProductionPath(file.filename) && !isProductionPath(file.filename, generatedPatterns)) {
      for (const dir of ancestorDirs(file.filename)) dirs.add(dir);
    }
  }
  if (dirs.size === 0) return undefined;
  const nested: Record<string, string> = {};
  for (const dir of dirs) {
    const text = fetchGitattributesText(fetchGh, repoBase, `${dir}/.gitattributes`, head);
    if (text !== undefined) nested[dir] = text;
  }
  return Object.keys(nested).length > 0 ? nested : undefined;
}

/**
 * Observes a GitHub pull request's real production diff size against `min(maxLines, 1000)` using
 * the shared production-path classifier and `.gitattributes` `linguist-generated` marks.
 */
export const githubPrProdSizeObserver: Observer<
  typeof GITHUB_PR_PROD_SIZE_OBSERVER_ID,
  GithubPrProdSizeParams
> = defineObserver({
  id: GITHUB_PR_PROD_SIZE_OBSERVER_ID,
  params: Schema.toStandardSchemaV1(ParamsSchema),
  observe: ({ args, params: p }, powers) => {
    const { entry, head, maxLines, scheme, repoBase } = resolveTarget(p, args);
    const fetchGh = createGithubFetcher(powers, scheme);
    const fetchPulls = () =>
      fetchPages(
        fetchGh,
        (page) =>
          `${repoBase}/commits/${head}/pulls?per_page=${String(GITHUB_PAGE_SIZE)}&page=${String(page)}`,
        MAX_PULL_PAGES,
        {
          authErrorOn404: true,
          label: "pulls",
          on422: () => {
            throw new ObserverError(
              "GITHUB_UNKNOWN_COMMIT",
              `head ${head} is not in ${entry.owner}/${entry.name}; push it or check the repo`,
            );
          },
        },
      );
    const pr = selectTargetPull(fetchPulls(), head, entry.base);
    if (pr === undefined) {
      return {
        ok: null,
        unobservable: `no pull request has head ${head} in ${entry.owner}/${entry.name}${entry.base === undefined ? "" : ` into ${entry.base}`}`,
      };
    }
    const rawFiles = fetchPages(
      fetchGh,
      (page) =>
        `${repoBase}/pulls/${String(pr.number)}/files?per_page=${String(GITHUB_PAGE_SIZE)}&page=${String(page)}`,
      MAX_FILE_PAGES,
      { authErrorOn404: false, label: `PR #${String(pr.number)} files` },
    );
    const files = parsePrFiles(rawFiles);
    const rootAttrs = fetchGitattributesText(fetchGh, repoBase, ".gitattributes", pr.headSha);
    const generatedPatterns = rootAttrs === undefined ? [] : parseGitattributesGenerated(rootAttrs);
    const nestedGitattributes = fetchNestedGitattributes(
      fetchGh,
      repoBase,
      pr.headSha,
      files,
      generatedPatterns,
    );
    const after = findPullByNumber(fetchPulls(), pr.number);
    if (
      after === undefined ||
      after.headSha !== pr.headSha ||
      after.baseSha !== pr.baseSha ||
      after.baseRef !== pr.baseRef
    ) {
      return {
        ok: null,
        unobservable: `PR #${String(pr.number)} head or base changed during diff collection`,
      };
    }
    const evaluated = evaluatePrProdSize(files, {
      approvedSize: maxLines,
      hardCap: MAX_PROD_LINES,
      prNumber: pr.number,
      generatedPatterns,
      ...(nestedGitattributes !== undefined ? { nestedGitattributes } : {}),
    });
    const refs: EvidenceRef[] = [
      {
        kind: "pull-request",
        id: String(pr.number),
        ...(pr.url !== undefined ? { url: pr.url } : {}),
      },
      { kind: "commit", id: pr.headSha },
      ...(evaluated.ok || evaluated.error === undefined
        ? []
        : [{ kind: "size-refusal", id: evaluated.error }]),
    ];
    return {
      ok: evaluated.ok,
      evidence: {
        refs,
        readings: {
          prodLines: evaluated.prodLines,
          prodFiles: evaluated.prodFiles,
          totalLines: evaluated.totalLines,
          limit: evaluated.limit,
          approvedSize: evaluated.approvedSize,
          hardCap: evaluated.hardCap,
        },
      },
    };
  },
});
