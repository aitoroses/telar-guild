import * as Schema from "effect/Schema";
import { ObserverError, defineObserver, type EvidenceRef, type Observer } from "telar/spec";
import type { GithubPullParams } from "telar/std";
import {
  GITHUB_PAGE_SIZE,
  GithubPullParamsSchema,
  createGithubFetcher,
  fetchPage,
  fetchPages,
  isRec,
  nonEmpty,
  parseJson,
  resolveGithubPullTarget,
} from "./github-http.ts";

export const GITHUB_RELEASE_CONTAINS_OBSERVER_ID =
  "guild/observe/github-release-contains/1" as const;

export type GithubReleaseContainsParams = GithubPullParams;

const MAX_PULL_PAGES = 10;
const MAX_RELEASE_PAGES = 10;
const SHA40_RE = /^[0-9a-f]{40}$/i;
const ISO_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3})\d*)?(Z|[+-]\d{2}:\d{2})$/;

/** QuickJS-pure ISO-8601 timestamp parser (QuickJS sandboxes omit wall-clock `Date`). */
function parseIsoMs(iso: string): number | undefined {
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

function normalizeEvidenceAt(iso: string | undefined): string | undefined {
  if (iso === undefined) return undefined;
  const ms = parseIsoMs(iso);
  return ms === undefined ? undefined : formatIsoUtcMs(ms);
}

interface MergedPull {
  readonly number: number;
  readonly headSha: string;
  readonly baseRef?: string;
  readonly mergedAt: string;
  readonly mergeCommitSha: string;
}

interface PublishedRelease {
  readonly tagName: string;
  readonly publishedAt?: string;
  readonly url?: string;
}

function parseMergedPull(item: unknown): MergedPull | undefined {
  if (!isRec(item) || !isRec(item["head"])) return undefined;
  const num = item["number"];
  const headSha = nonEmpty(item["head"]["sha"]);
  const mergedAt = nonEmpty(item["merged_at"]);
  const mergeCommitSha = nonEmpty(item["merge_commit_sha"]);
  if (
    typeof num !== "number" ||
    !Number.isInteger(num) ||
    num <= 0 ||
    headSha === undefined ||
    mergedAt === undefined ||
    mergeCommitSha === undefined ||
    !SHA40_RE.test(mergeCommitSha)
  ) {
    return undefined;
  }
  const baseObj = isRec(item["base"]) ? item["base"] : undefined;
  const baseRef = baseObj !== undefined ? nonEmpty(baseObj["ref"]) : undefined;
  return {
    number: num,
    headSha,
    ...(baseRef !== undefined ? { baseRef } : {}),
    mergedAt,
    mergeCommitSha,
  };
}

function compareTimestamps(a: string, b: string): number {
  const aMs = parseIsoMs(a);
  const bMs = parseIsoMs(b);
  if (aMs !== undefined && bMs !== undefined) return aMs - bMs;
  return a < b ? -1 : a > b ? 1 : 0;
}

function selectMergedPull(
  rawList: readonly unknown[],
  head: string,
  base: string | undefined,
): MergedPull | undefined {
  const want = head.toLowerCase();
  const matches: MergedPull[] = [];
  for (const item of rawList) {
    const parsed = parseMergedPull(item);
    if (parsed === undefined || !parsed.headSha.toLowerCase().startsWith(want)) continue;
    if (base !== undefined && parsed.baseRef !== base) continue;
    matches.push(parsed);
  }
  if (matches.length === 0) return undefined;
  return matches.reduce((best, cur) => {
    const cmp = compareTimestamps(cur.mergedAt, best.mergedAt);
    if (cmp !== 0) return cmp > 0 ? cur : best;
    return cur.number > best.number ? cur : best;
  });
}

function parsePublishedRelease(item: unknown): PublishedRelease | undefined {
  if (!isRec(item)) return undefined;
  if (item["draft"] === true || item["prerelease"] === true) return undefined;
  const tagName = nonEmpty(item["tag_name"]);
  if (tagName === undefined) return undefined;
  const publishedAt = nonEmpty(item["published_at"]);
  const url = nonEmpty(item["html_url"]);
  return {
    tagName,
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    ...(url !== undefined ? { url } : {}),
  };
}

function isPublishedBeforeMerge(rel: PublishedRelease, mergedAt: string): boolean {
  if (rel.publishedAt === undefined) return false;
  const relMs = parseIsoMs(rel.publishedAt);
  const mergedMs = parseIsoMs(mergedAt);
  if (relMs === undefined || mergedMs === undefined) return false;
  return relMs < mergedMs;
}

/**
 * Observes whether a published (non-draft, non-prerelease) GitHub release tag contains the
 * merged pull request's merge commit via GitHub's `/compare/{mergeCommitSha}...{tag}` API.
 */
export const githubReleaseContainsObserver: Observer<
  typeof GITHUB_RELEASE_CONTAINS_OBSERVER_ID,
  GithubReleaseContainsParams
> = defineObserver({
  id: GITHUB_RELEASE_CONTAINS_OBSERVER_ID,
  params: Schema.toStandardSchemaV1(GithubPullParamsSchema),
  observe: ({ args, params: p }, powers) => {
    const { entry, head, scheme, repoBase } = resolveGithubPullTarget(p, args);
    const fetchGh = createGithubFetcher(powers, scheme);
    const rawPulls = fetchPages(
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
    const mergedPr = selectMergedPull(rawPulls, head, entry.base);
    if (mergedPr === undefined) {
      return {
        ok: null,
        unobservable: `no merged pull request with a merge commit found for head ${head}`,
      };
    }

    const shortSha = mergedPr.mergeCommitSha.slice(0, 7);
    let inspectedReleases = 0;
    let comparedReleases = 0;
    let searchComplete = false;

    for (let page = 1; page <= MAX_RELEASE_PAGES; page += 1) {
      const rawPage = fetchPage(
        fetchGh,
        `${repoBase}/releases?per_page=${String(GITHUB_PAGE_SIZE)}&page=${String(page)}`,
        { authErrorOn404: false, label: "releases" },
      );
      inspectedReleases += rawPage.length;
      let sawOlderPublished = false;
      let lastPublishedOlder = false;

      for (const item of rawPage) {
        const rel = parsePublishedRelease(item);
        if (rel === undefined) continue;
        if (isPublishedBeforeMerge(rel, mergedPr.mergedAt)) {
          sawOlderPublished = true;
          lastPublishedOlder = true;
          continue;
        }
        lastPublishedOlder = false;
        comparedReleases += 1;
        const resp = fetchGh(
          `${repoBase}/compare/${mergedPr.mergeCommitSha}...${encodeURIComponent(rel.tagName)}`,
          false,
        );
        if (resp.status === 404) continue;
        if (resp.status < 200 || resp.status >= 300) {
          throw new ObserverError(
            "GITHUB_API_ERROR",
            `GitHub compare API error for ${rel.tagName} (status ${String(resp.status)}): ${resp.body}`,
          );
        }
        const parsed = parseJson(resp.body);
        if (!isRec(parsed)) {
          throw new ObserverError(
            "INVALID_OBSERVER_RESPONSE",
            `GitHub compare response for ${rel.tagName} must be a JSON object`,
          );
        }
        const status = nonEmpty(parsed["status"]);
        if (status === "identical" || status === "ahead") {
          const refs: EvidenceRef[] = [
            {
              kind: "release",
              id: rel.tagName,
              ...(rel.url !== undefined ? { url: rel.url } : {}),
            },
            { kind: "commit", id: mergedPr.mergeCommitSha },
          ];
          const evidenceAt = normalizeEvidenceAt(rel.publishedAt);
          return {
            ok: true,
            evidence: {
              ...(evidenceAt !== undefined ? { at: evidenceAt } : {}),
              refs,
            },
          };
        }
      }

      if (rawPage.length < GITHUB_PAGE_SIZE || (sawOlderPublished && lastPublishedOlder)) {
        searchComplete = true;
        break;
      }
    }

    if (!searchComplete) {
      throw new ObserverError(
        "GITHUB_RELEASE_SEARCH_INCOMPLETE",
        `release search incomplete for merge commit ${shortSha} in ${entry.owner}/${entry.name}: exceeded ${String(MAX_RELEASE_PAGES)} pages (${String(inspectedReleases)} releases inspected, ${String(comparedReleases)} compared) without exhausting published releases`,
      );
    }

    return {
      ok: null,
      unobservable: `merge commit ${shortSha} is not yet in any published release of ${entry.owner}/${entry.name}`,
    };
  },
});
