import * as Schema from "effect/Schema";
import { ObserverError, defineObserver, type EvidenceRef, type Observer } from "telar/spec";
import type { GithubPullParams } from "telar/std";
import {
  MAX_PROD_LINES,
  ancestorDirs,
  evaluatePrProdSize,
  isProductionPath,
  parseGitattributesGenerated,
  type PrDiffFile,
} from "../prod-diff.ts";
import {
  GITHUB_PAGE_SIZE,
  GithubEntrySchema,
  GithubSchemeSchema,
  GithubSlugSchema,
  createGithubFetcher,
  fetchPages,
  isRec,
  nonEmpty,
  parseJson,
  resolveGithubPullTarget,
  withGithubGateErrors,
  type GhFetch,
  type Rec,
} from "./github-http.ts";

export const GITHUB_PR_PROD_SIZE_OBSERVER_ID = "guild/observe/github-pr-prod-size/1" as const;

export type GithubPrProdSizeParams = GithubPullParams & {
  readonly maxLines?: number;
};

const MAX_PULL_PAGES = 10;
const MAX_FILE_PAGES = 30;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const NonNegInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const ParamsSchema = Schema.Union([
  Schema.Struct({
    byRepo: Schema.Record(Schema.String, GithubEntrySchema),
    repo: Schema.optionalKey(Schema.String),
    head: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.NonEmptyString),
    apiScheme: Schema.optionalKey(GithubSchemeSchema),
    apiAuthority: Schema.optionalKey(Schema.String),
    maxLines: Schema.optionalKey(NonNegInt),
  }),
  Schema.Struct({
    owner: GithubSlugSchema,
    name: GithubSlugSchema,
    head: Schema.optionalKey(Schema.String),
    base: Schema.optionalKey(Schema.NonEmptyString),
    apiScheme: Schema.optionalKey(GithubSchemeSchema),
    apiAuthority: Schema.optionalKey(Schema.String),
    maxLines: Schema.optionalKey(NonNegInt),
  }),
]);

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
  const base = resolveGithubPullTarget(p, args);
  const rawMax = p.maxLines ?? args["maxLines"];
  if (typeof rawMax !== "number" || !Number.isInteger(rawMax) || rawMax < 0) {
    throw new ObserverError(
      "INVALID_OBSERVER_PARAMS",
      'missing non-negative integer field "maxLines"',
    );
  }
  return { ...base, maxLines: rawMax };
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
  const resp = fetchGh(`${repoBase}/contents/${attrPath}?ref=${head}`);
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
  observe: ({ args, params: p }, powers) =>
    withGithubGateErrors(() => {
      const { entry, head, maxLines, scheme, repoBase } = resolveTarget(p, args);
      const fetchGh = createGithubFetcher(powers, scheme);
      const fetchPulls = () =>
        fetchPages(
          fetchGh,
          (page) =>
            `${repoBase}/commits/${head}/pulls?per_page=${String(GITHUB_PAGE_SIZE)}&page=${String(page)}`,
          MAX_PULL_PAGES,
          {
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
        { label: `PR #${String(pr.number)} files` },
      );
      const files = parsePrFiles(rawFiles);
      const rootAttrs = fetchGitattributesText(fetchGh, repoBase, ".gitattributes", pr.headSha);
      const generatedPatterns =
        rootAttrs === undefined ? [] : parseGitattributesGenerated(rootAttrs);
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
    }),
});
