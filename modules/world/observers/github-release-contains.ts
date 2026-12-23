import * as Schema from "effect/Schema";
import { ObserverError, defineObserver, type EvidenceRef, type Observer } from "telar/spec";
import type { GithubPullParams } from "telar/std";
import { parseIsoMs } from "../iso-time.ts";
import {
  GITHUB_PAGE_SIZE,
  GithubPullParamsSchema,
  SHA40_RE,
  createGithubFetcher,
  fetchPages,
  isRec,
  nonEmpty,
  normalizeEvidenceAt,
  parseJson,
  resolveGithubPullTarget,
  withGithubGateErrors,
  type GhFetch,
} from "./github-http.ts";

export const GITHUB_RELEASE_CONTAINS_OBSERVER_ID =
  "guild/observe/github-release-contains/1" as const;

export type GithubReleaseContainsParams = GithubPullParams;

const MAX_PULL_PAGES = 10;

interface MergedPull {
  readonly number: number;
  readonly headSha: string;
  readonly baseRef?: string;
  readonly mergedAt: string;
  readonly mergeCommitSha: string;
}

interface ReleaseAsset {
  readonly name: string;
  readonly downloadUrl: string;
  readonly size?: number;
  readonly digest?: string;
  readonly isBuildArtifact: boolean;
}

interface PublishedRelease {
  readonly tagName: string;
  readonly publishedAt?: string;
  readonly url?: string;
  readonly assets: readonly ReleaseAsset[];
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

const SOURCE_URL_RE = /\/(?:archive\/refs\/|tarball\/|zipball\/)/i;
const SOURCE_NAME_RE = /^source(?:[\s_-]+code)?(?:\.(?:zip|tar\.gz|tgz))?$/i;
const CHECKSUM_OR_SIG_RE =
  /(?:^|[-_.])(?:checksums?|sha256sums?|sha512sums?|shasums?|manifest)(?:\.[^.]+)?$|\.(?:sha256|sha512|md5|sig|asc|pem|sbom|spdx(?:\.json)?|cdx\.json|in-?toto\.jsonl)$/i;
const INSTALLER_SCRIPT_RE =
  /(?:^|[-_.])install(?:er)?\.(?:sh|ps1|bash|zsh|cmd|bat)$|\.(?:sh|ps1)$/i;

function isReleaseDownloadUrlForTag(downloadUrl: string, tagName: string): boolean {
  const marker = "/releases/download/";
  const idx = downloadUrl.indexOf(marker);
  if (idx === -1) return true;
  const rest = downloadUrl.slice(idx + marker.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return false;
  const rawTag = rest.slice(0, slash);
  return rawTag === tagName || rawTag === encodeURIComponent(tagName);
}

function isStrictReleaseDownloadUrl(
  downloadUrl: string,
  repoSlug: string,
  tagName: string,
  assetName: string,
): boolean {
  const prefix = "https://github.com/";
  if (!downloadUrl.startsWith(prefix)) return false;
  const rest = downloadUrl.slice(prefix.length);
  if (rest.includes("?") || rest.includes("#")) return false;
  const parts = rest.split("/");
  if (parts.length !== 6) return false;
  const [owner, name, releasesSeg, downloadSeg, rawTag, rawAsset] = parts;
  if (
    owner === undefined ||
    name === undefined ||
    releasesSeg !== "releases" ||
    downloadSeg !== "download" ||
    rawTag === undefined ||
    rawAsset === undefined
  ) {
    return false;
  }
  if (`${owner}/${name}`.toLowerCase() !== repoSlug.toLowerCase()) return false;
  if (rawTag !== tagName && rawTag !== encodeURIComponent(tagName)) return false;
  return rawAsset === assetName || rawAsset === encodeURIComponent(assetName);
}

function parseReleaseAssets(
  rawAssets: unknown,
  tagName: string,
  repoSlug: string,
  requireStrictProof: boolean,
): readonly ReleaseAsset[] {
  if (!Array.isArray(rawAssets)) return [];
  const parsed: ReleaseAsset[] = [];
  for (const item of rawAssets) {
    if (!isRec(item)) continue;
    const state = nonEmpty(item["state"]);
    if (requireStrictProof ? state !== "uploaded" : state !== undefined && state !== "uploaded") {
      continue;
    }
    const name = nonEmpty(item["name"]);
    const downloadUrl = nonEmpty(item["browser_download_url"]);
    if (name === undefined || downloadUrl === undefined) continue;
    if (!downloadUrl.startsWith("https://") && !downloadUrl.startsWith("http://")) continue;
    if (SOURCE_URL_RE.test(downloadUrl) || SOURCE_NAME_RE.test(name)) continue;
    if (requireStrictProof) {
      if (!isStrictReleaseDownloadUrl(downloadUrl, repoSlug, tagName, name)) continue;
    } else if (!isReleaseDownloadUrlForTag(downloadUrl, tagName)) {
      continue;
    }
    const rawSize = item["size"];
    if (requireStrictProof) {
      if (typeof rawSize !== "number" || !Number.isSafeInteger(rawSize) || rawSize <= 0) continue;
    } else if (
      rawSize !== undefined &&
      (typeof rawSize !== "number" || !Number.isSafeInteger(rawSize) || rawSize <= 0)
    ) {
      continue;
    }
    const digest = nonEmpty(item["digest"]);
    const isBuildArtifact = !CHECKSUM_OR_SIG_RE.test(name) && !INSTALLER_SCRIPT_RE.test(name);
    parsed.push({
      name,
      downloadUrl,
      ...(typeof rawSize === "number" ? { size: rawSize } : {}),
      ...(digest !== undefined ? { digest } : {}),
      isBuildArtifact,
    });
  }
  return parsed;
}

function parsePublishedRelease(
  item: unknown,
  repoSlug: string,
  requireStrictProof: boolean,
): PublishedRelease | undefined {
  if (!isRec(item)) return undefined;
  if (item["draft"] === true || item["prerelease"] === true) return undefined;
  const tagName = nonEmpty(item["tag_name"]);
  if (tagName === undefined) return undefined;
  const publishedAt = nonEmpty(item["published_at"]);
  const url = nonEmpty(item["html_url"]);
  const assets = parseReleaseAssets(item["assets"], tagName, repoSlug, requireStrictProof);
  return {
    tagName,
    ...(publishedAt !== undefined ? { publishedAt } : {}),
    ...(url !== undefined ? { url } : {}),
    assets,
  };
}

function formatArtifactRefId(asset: ReleaseAsset): string {
  const parts = [asset.name];
  if (asset.size !== undefined) parts.push(`size=${String(asset.size)}`);
  if (asset.digest !== undefined) parts.push(`digest=${asset.digest}`);
  return parts.join(";");
}

function fetchLatestPublishedRelease(
  fetchGh: GhFetch,
  repoBase: string,
  repoSlug: string,
  shortSha: string,
  requireStrictProof: boolean,
): PublishedRelease | { readonly ok: null; readonly unobservable: string } {
  const latestResp = fetchGh(`${repoBase}/releases/latest`);
  if (latestResp.status === 404) {
    return {
      ok: null,
      unobservable: `merge commit ${shortSha} is waiting for a published release: ${repoSlug} has no published latest release`,
    };
  }
  if (latestResp.status < 200 || latestResp.status >= 300) {
    throw new ObserverError(
      "GITHUB_API_ERROR",
      `GitHub latest release API error (status ${String(latestResp.status)}): ${latestResp.body}`,
    );
  }
  const latestJson = parseJson(latestResp.body);
  if (!isRec(latestJson)) {
    throw new ObserverError(
      "INVALID_OBSERVER_RESPONSE",
      "GitHub latest release response must be a JSON object",
    );
  }
  const latest = parsePublishedRelease(latestJson, repoSlug, requireStrictProof);
  if (latest === undefined) {
    return {
      ok: null,
      unobservable: `merge commit ${shortSha} is waiting for a published release: latest release of ${repoSlug} is not a published release`,
    };
  }
  return latest;
}

function verifyLatestReleaseContainsCommit(input: {
  readonly fetchGh: GhFetch;
  readonly repoBase: string;
  readonly repoSlug: string;
  readonly commitSha: string;
  readonly requireStrictProof: boolean;
}) {
  const { fetchGh, repoBase, repoSlug, commitSha, requireStrictProof } = input;
  const shortSha = commitSha.slice(0, 7);

  const latest = fetchLatestPublishedRelease(
    fetchGh,
    repoBase,
    repoSlug,
    shortSha,
    requireStrictProof,
  );
  if ("ok" in latest) return latest;

  const compareResp = fetchGh(
    `${repoBase}/compare/${commitSha}...${encodeURIComponent(latest.tagName)}`,
  );
  if (compareResp.status === 404) {
    return {
      ok: null,
      unobservable: `merge commit ${shortSha} could not be compared against latest published release ${latest.tagName} of ${repoSlug}`,
    };
  }
  if (compareResp.status < 200 || compareResp.status >= 300) {
    throw new ObserverError(
      "GITHUB_API_ERROR",
      `GitHub compare API error for ${latest.tagName} (status ${String(compareResp.status)}): ${compareResp.body}`,
    );
  }
  const compareJson = parseJson(compareResp.body);
  if (!isRec(compareJson)) {
    throw new ObserverError(
      "INVALID_OBSERVER_RESPONSE",
      `GitHub compare response for ${latest.tagName} must be a JSON object`,
    );
  }
  const status = nonEmpty(compareJson["status"]);
  if (status !== "identical" && status !== "ahead") {
    return {
      ok: null,
      unobservable: `merge commit ${shortSha} is not contained in latest published release ${latest.tagName} of ${repoSlug} (compare status: ${status ?? "unknown"})`,
    };
  }
  const mergeBaseObj = isRec(compareJson["merge_base_commit"])
    ? compareJson["merge_base_commit"]
    : undefined;
  const mergeBaseSha = mergeBaseObj !== undefined ? nonEmpty(mergeBaseObj["sha"]) : undefined;
  if (requireStrictProof) {
    if (
      mergeBaseSha === undefined ||
      !SHA40_RE.test(mergeBaseSha) ||
      mergeBaseSha.toLowerCase() !== commitSha.toLowerCase()
    ) {
      return {
        ok: null,
        unobservable: `merge commit ${shortSha} is not confirmed as merge base of latest published release ${latest.tagName} of ${repoSlug}`,
      };
    }
    const buildArtifacts = latest.assets.filter((asset) => asset.isBuildArtifact);
    if (buildArtifacts.length === 0) {
      return {
        ok: null,
        unobservable: `latest published release ${latest.tagName} of ${repoSlug} has no uploaded build artifacts yet`,
      };
    }
  } else if (
    mergeBaseSha !== undefined &&
    SHA40_RE.test(mergeBaseSha) &&
    mergeBaseSha.toLowerCase() !== commitSha.toLowerCase()
  ) {
    return {
      ok: null,
      unobservable: `merge commit ${shortSha} is not the merge base of latest published release ${latest.tagName} of ${repoSlug}`,
    };
  }

  const refs: EvidenceRef[] = [
    {
      kind: "release",
      id: latest.tagName,
      ...(latest.url !== undefined ? { url: latest.url } : {}),
    },
    { kind: "commit", id: commitSha },
    ...latest.assets.map((asset) => ({
      kind: "release-artifact",
      id: formatArtifactRefId(asset),
      url: asset.downloadUrl,
    })),
  ];
  const evidenceAt = normalizeEvidenceAt(latest.publishedAt);
  return {
    ok: true,
    evidence: {
      ...(evidenceAt !== undefined ? { at: evidenceAt } : {}),
      refs,
    },
  };
}

/**
 * Observes whether the repository's latest published GitHub release (`GET /releases/latest`,
 * which excludes drafts and prereleases) contains the merged pull request's merge commit (or an
 * explicitly verified stacked-merge squash commit) via GitHub's `/compare/{commit}...{tag}` API.
 */
export const githubReleaseContainsObserver: Observer<
  typeof GITHUB_RELEASE_CONTAINS_OBSERVER_ID,
  GithubReleaseContainsParams
> = defineObserver({
  id: GITHUB_RELEASE_CONTAINS_OBSERVER_ID,
  params: Schema.toStandardSchemaV1(GithubPullParamsSchema),
  observe: withGithubGateErrors(({ args, params: p }, powers) => {
    const { entry, head, scheme, repoBase } = resolveGithubPullTarget(p, args);
    const fetchGh = createGithubFetcher(powers, scheme);
    const repoSlug = `${entry.owner}/${entry.name}`;
    const directSquash = args["squash"];
    if (directSquash !== undefined) {
      if (typeof directSquash !== "string" || !SHA40_RE.test(directSquash)) {
        throw new ObserverError(
          "INVALID_OBSERVER_PARAMS",
          `invalid release squash SHA ${JSON.stringify(directSquash)}`,
        );
      }
      return verifyLatestReleaseContainsCommit({
        fetchGh,
        repoBase,
        repoSlug,
        commitSha: directSquash.toLowerCase(),
        requireStrictProof: true,
      });
    }

    const rawPulls = fetchPages(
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
    const mergedPr = selectMergedPull(rawPulls, head, entry.base);
    if (mergedPr === undefined) {
      return {
        ok: null,
        unobservable: `no merged pull request with a merge commit found for head ${head}`,
      };
    }

    return verifyLatestReleaseContainsCommit({
      fetchGh,
      repoBase,
      repoSlug,
      commitSha: mergedPr.mergeCommitSha,
      requireStrictProof: false,
    });
  }),
});
