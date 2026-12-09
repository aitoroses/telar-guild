import {
  ObserverError,
  PowerError,
  fakeFiles,
  fakeRead,
  type WorldNetworkRequest,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { GITHUB_RELEASE_CONTAINS_OBSERVER_ID, githubReleaseContainsObserver } from "../index.ts";

const HEAD = "abc1234";
const MERGE_SHA = "a".repeat(40);
const MERGED_AT = "2026-12-01T10:00:00Z";

function fakePowers(handler: (req: WorldNetworkRequest) => WorldNetworkResponse): WorldPowers {
  return {
    network: handler,
    files: fakeFiles(),
    read: fakeRead(),
    roots: {},
    process: () => {
      throw new Error("process power not expected");
    },
  };
}

function jsonResp(status: number, body: unknown): WorldNetworkResponse {
  return {
    status,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    startedAt: "2026-12-09T00:00:00.000Z",
    endedAt: "2026-12-09T00:00:00.001Z",
  };
}

const DEFAULT_PARAMS = {
  apiScheme: "http" as const,
  apiAuthority: "127.0.0.1:9999",
  byRepo: { api: { owner: "acme", name: "api", base: "main" } },
};

const MERGED_PULL = {
  number: 42,
  state: "closed",
  head: { sha: HEAD },
  base: { ref: "main" },
  merged_at: MERGED_AT,
  merge_commit_sha: MERGE_SHA,
};

function releaseItem(
  tag: string,
  publishedAt: string | null,
  extra: Readonly<Record<string, unknown>> = {},
) {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: publishedAt,
    html_url: `https://github.com/acme/api/releases/tag/${tag}`,
    ...extra,
  };
}

function observeRelease(handler: (req: WorldNetworkRequest) => WorldNetworkResponse) {
  return githubReleaseContainsObserver.observe(
    {
      check: "release.published",
      args: { repo: "api", head: HEAD },
      params: DEFAULT_PARAMS,
    },
    fakePowers(handler),
  );
}

describe("githubReleaseContainsObserver", () => {
  it("exposes the canonical observer id", () => {
    expect(GITHUB_RELEASE_CONTAINS_OBSERVER_ID).toBe("guild/observe/github-release-contains/1");
    expect(githubReleaseContainsObserver.id).toBe(GITHUB_RELEASE_CONTAINS_OBSERVER_ID);
  });

  it("returns ok: true with release and commit refs when a published release is ahead or identical", () => {
    for (const status of ["identical", "ahead"] as const) {
      const seenUrls: string[] = [];
      const res = observeRelease((req) => {
        seenUrls.push(req.url);
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        if (req.url.includes("/releases?")) {
          return jsonResp(200, [
            releaseItem("v1.2.0", "2026-12-02T12:30:00+02:00"),
            releaseItem("v1.0.0", "2026-11-20T00:00:00Z"),
          ]);
        }
        if (req.url.includes(`/compare/${MERGE_SHA}...v1.2.0`)) {
          return jsonResp(200, { status });
        }
        throw new Error(`unexpected URL ${req.url}`);
      });

      expect(res, status).toEqual({
        ok: true,
        evidence: {
          at: "2026-12-02T10:30:00.000Z",
          refs: [
            {
              kind: "release",
              id: "v1.2.0",
              url: "https://github.com/acme/api/releases/tag/v1.2.0",
            },
            { kind: "commit", id: MERGE_SHA },
          ],
        },
      });
      // Older release (published_at < merged_at) is never compared.
      expect(seenUrls.some((u) => u.includes("v1.0.0"))).toBe(false);
    }
  });

  it("ignores draft and prerelease tags and falls through to the next published release", () => {
    const comparedTags: string[] = [];
    const res = observeRelease((req) => {
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      if (req.url.includes("/releases?")) {
        return jsonResp(200, [
          releaseItem("v2.0.0-rc.1", "2026-12-04T10:00:00Z", { prerelease: true }),
          releaseItem("v1.9.0", "2026-12-03T10:00:00Z", { draft: true }),
          releaseItem("v1.3.0", "2026-12-02T10:00:00Z"),
        ]);
      }
      const tag = req.url.split("...").at(-1) ?? "";
      comparedTags.push(tag);
      return jsonResp(200, { status: tag === "v1.3.0" ? "ahead" : "behind" });
    });

    expect(comparedTags).toEqual(["v1.3.0"]);
    expect(res.ok).toBe(true);
  });

  it("returns ok: null with an explicit unobservable reason when releases are behind, diverged, draft, prerelease, or absent", () => {
    const scenarios: readonly {
      readonly name: string;
      readonly releases: readonly unknown[];
      readonly compareStatus?: "behind" | "diverged";
    }[] = [
      { name: "no releases", releases: [] },
      {
        name: "only draft and prerelease",
        releases: [
          releaseItem("v2.0.0-beta.1", "2026-12-03T10:00:00Z", { prerelease: true }),
          releaseItem("v1.5.0", "2026-12-02T10:00:00Z", { draft: true }),
        ],
      },
      {
        name: "published release behind",
        releases: [releaseItem("v1.1.0", "2026-12-02T10:00:00Z")],
        compareStatus: "behind",
      },
      {
        name: "published release diverged",
        releases: [releaseItem("v1.1.0", "2026-12-02T10:00:00Z")],
        compareStatus: "diverged",
      },
    ];

    for (const sc of scenarios) {
      const res = observeRelease((req) => {
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        if (req.url.includes("/releases?")) return jsonResp(200, sc.releases);
        if (req.url.includes("/compare/")) {
          return jsonResp(200, { status: sc.compareStatus ?? "behind" });
        }
        throw new Error(`unexpected URL ${req.url}`);
      });

      expect(res.ok, sc.name).toBeNull();
      expect(res.unobservable, sc.name).toBe(
        `merge commit ${MERGE_SHA.slice(0, 7)} is not yet in any published release of acme/api`,
      );
    }
  });

  it("returns ok: null when no merged PR with a 40-hex merge commit exists on the base branch", () => {
    const res = observeRelease((req) => {
      if (req.url.includes(`/commits/${HEAD}/pulls`)) {
        return jsonResp(200, [
          { ...MERGED_PULL, merged_at: null, merge_commit_sha: null },
          { ...MERGED_PULL, base: { ref: "release-branch" } },
          { ...MERGED_PULL, merge_commit_sha: "not-40-hex" },
        ]);
      }
      throw new Error(`unexpected URL ${req.url}`);
    });

    expect(res).toEqual({
      ok: null,
      unobservable: `no merged pull request with a merge commit found for head ${HEAD}`,
    });
  });

  it("encodes tags containing slashes, checks releases missing published_at, and skips 404 compare tags", () => {
    const seenUrls: string[] = [];
    const res = observeRelease((req) => {
      seenUrls.push(req.url);
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      if (req.url.includes("/releases?")) {
        return jsonResp(200, [releaseItem("pkg/deleted", null), releaseItem("pkg/v1.0.0", null)]);
      }
      if (req.url.includes("pkg%2Fdeleted")) return jsonResp(404, { message: "Not Found" });
      if (req.url.includes("pkg%2Fv1.0.0")) return jsonResp(200, { status: "identical" });
      throw new Error(`unexpected URL ${req.url}`);
    });

    expect(seenUrls.some((u) => u.includes("pkg%2Fv1.0.0"))).toBe(true);
    expect(res).toEqual({
      ok: true,
      evidence: {
        refs: [
          {
            kind: "release",
            id: "pkg/v1.0.0",
            url: "https://github.com/acme/api/releases/tag/pkg/v1.0.0",
          },
          { kind: "commit", id: MERGE_SHA },
        ],
      },
    });
  });

  it("falls back from GH_TOKEN to GITHUB_TOKEN to unauthenticated public GET and surfaces GITHUB_AUTH_REQUIRED on 401/404", () => {
    const attempts: (string | undefined)[] = [];
    const res = githubReleaseContainsObserver.observe(
      {
        check: "release.published",
        args: { repo: "api", head: HEAD },
        params: { byRepo: { api: { owner: "acme", name: "api", base: "main" } } },
      },
      fakePowers((req) => {
        attempts.push(req.bearerSecret);
        if (req.bearerSecret === "env:GH_TOKEN" || req.bearerSecret === "env:GITHUB_TOKEN") {
          throw new PowerError("SECRET_NOT_FOUND", `missing ${req.bearerSecret}`);
        }
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        if (req.url.includes("/releases?")) {
          return jsonResp(200, [releaseItem("v1.0.0", "2026-12-02T00:00:00Z")]);
        }
        return jsonResp(200, { status: "ahead" });
      }),
    );

    expect(attempts).toEqual(["env:GH_TOKEN", "env:GITHUB_TOKEN", undefined, undefined, undefined]);
    expect(res.ok).toBe(true);

    expect(() =>
      githubReleaseContainsObserver.observe(
        {
          check: "release.published",
          args: { repo: "api", head: HEAD },
          params: { byRepo: { api: { owner: "acme", name: "api", base: "main" } } },
        },
        fakePowers((req) => {
          if (req.bearerSecret !== undefined) {
            throw new PowerError("SECRET_NOT_FOUND", `missing ${req.bearerSecret}`);
          }
          return jsonResp(404, { message: "Not Found" });
        }),
      ),
    ).toThrow(ObserverError);
  });

  it("finds a containing published release beyond ten diverged maintenance releases", () => {
    const releases = [
      ...Array.from({ length: 10 }, (_, i) =>
        releaseItem(
          `v1.0.${String(10 - i)}`,
          `2026-12-02T10:${String(20 - i).padStart(2, "0")}:00Z`,
        ),
      ),
      releaseItem("v2.0.0", "2026-12-02T10:00:00Z"),
    ];
    const compared: string[] = [];
    const res = observeRelease((req) => {
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      if (req.url.includes("/releases?per_page=100&page=1")) return jsonResp(200, releases);
      if (req.url.includes("/compare/")) {
        const tag = req.url.split("...").at(-1) ?? "";
        compared.push(tag);
        return jsonResp(200, { status: tag === "v2.0.0" ? "ahead" : "diverged" });
      }
      throw new Error(`unexpected URL ${req.url}`);
    });

    expect(compared).toHaveLength(11);
    expect(res).toEqual({
      ok: true,
      evidence: {
        at: "2026-12-02T10:00:00.000Z",
        refs: [
          {
            kind: "release",
            id: "v2.0.0",
            url: "https://github.com/acme/api/releases/tag/v2.0.0",
          },
          { kind: "commit", id: MERGE_SHA },
        ],
      },
    });
  });

  it("scans releases page by page, finds a containing tag on page 2, and stops on page 1 once matched or past merged_at", () => {
    // 1) Match on page 2 after 100 diverged post-merge releases on page 1.
    const page1Diverged = Array.from({ length: 100 }, (_, i) =>
      releaseItem(`v1.${String(i)}.0`, "2026-12-02T12:00:00Z"),
    );
    const page2Match = [releaseItem("v2.0.0", "2026-12-02T11:00:00Z")];
    const pagesFetchedForMatch: number[] = [];
    const resPage2 = observeRelease((req) => {
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      const pageMatch = /\/releases\?per_page=100&page=(\d+)/.exec(req.url);
      if (pageMatch !== null) {
        const page = Number(pageMatch[1]);
        pagesFetchedForMatch.push(page);
        return jsonResp(200, page === 1 ? page1Diverged : page2Match);
      }
      if (req.url.includes("/compare/")) {
        const tag = req.url.split("...").at(-1) ?? "";
        return jsonResp(200, { status: tag === "v2.0.0" ? "identical" : "diverged" });
      }
      throw new Error(`unexpected URL ${req.url}`);
    });
    expect(pagesFetchedForMatch).toEqual([1, 2]);
    expect(resPage2.ok).toBe(true);
    expect(resPage2.evidence?.refs?.[0]?.id).toBe("v2.0.0");

    // 2) Full page 1 whose first item matches stops without fetching page 2.
    const pagesFetchedEarlyMatch: number[] = [];
    const resEarlyMatch = observeRelease((req) => {
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      const pageMatch = /\/releases\?per_page=100&page=(\d+)/.exec(req.url);
      if (pageMatch !== null) {
        const page = Number(pageMatch[1]);
        pagesFetchedEarlyMatch.push(page);
        if (page > 1) throw new Error("should not fetch page 2 when page 1 matched");
        return jsonResp(200, [
          releaseItem("v3.0.0", "2026-12-02T12:00:00Z"),
          ...Array.from({ length: 99 }, (_, i) =>
            releaseItem(`v0.${String(99 - i)}.0`, "2026-11-01T00:00:00Z"),
          ),
        ]);
      }
      if (req.url.includes(`/compare/${MERGE_SHA}...v3.0.0`)) {
        return jsonResp(200, { status: "ahead" });
      }
      throw new Error(`unexpected URL ${req.url}`);
    });
    expect(pagesFetchedEarlyMatch).toEqual([1]);
    expect(resEarlyMatch.ok).toBe(true);

    // 3) Full page 1 ending with releases older than merged_at stops after page 1 as a complete search.
    const pagesFetchedPastMerge: number[] = [];
    const resPastMerge = observeRelease((req) => {
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      const pageMatch = /\/releases\?per_page=100&page=(\d+)/.exec(req.url);
      if (pageMatch !== null) {
        const page = Number(pageMatch[1]);
        pagesFetchedPastMerge.push(page);
        if (page > 1) throw new Error("should not fetch page 2 once page 1 passed merged_at");
        return jsonResp(200, [
          releaseItem("v1.1.0", "2026-12-02T00:00:00Z"),
          ...Array.from({ length: 99 }, (_, i) =>
            releaseItem(`v0.${String(99 - i)}.0`, "2026-11-01T00:00:00Z"),
          ),
        ]);
      }
      if (req.url.includes(`/compare/${MERGE_SHA}...v1.1.0`)) {
        return jsonResp(200, { status: "behind" });
      }
      throw new Error(`unexpected URL ${req.url}`);
    });
    expect(pagesFetchedPastMerge).toEqual([1]);
    expect(resPastMerge).toEqual({
      ok: null,
      unobservable: `merge commit ${MERGE_SHA.slice(0, 7)} is not yet in any published release of acme/api`,
    });
  });

  it("throws GITHUB_RELEASE_SEARCH_INCOMPLETE instead of returning not-yet-released when release pagination hits the page limit", () => {
    let caught: unknown;
    try {
      observeRelease((req) => {
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        const pageMatch = /\/releases\?per_page=100&page=(\d+)/.exec(req.url);
        if (pageMatch !== null) {
          const page = Number(pageMatch[1]);
          return jsonResp(
            200,
            Array.from({ length: 100 }, (_, i) =>
              releaseItem(`v${String(page)}.${String(i)}.0`, "2026-12-02T12:00:00Z"),
            ),
          );
        }
        if (req.url.includes("/compare/")) return jsonResp(200, { status: "diverged" });
        throw new Error(`unexpected URL ${req.url}`);
      });
    } catch (err: unknown) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ObserverError);
    if (caught instanceof ObserverError) {
      expect(caught.code).toBe("GITHUB_RELEASE_SEARCH_INCOMPLETE");
      expect(caught.message).toContain(MERGE_SHA.slice(0, 7));
      expect(caught.message).toContain("acme/api");
      expect(caught.message).toContain("release search incomplete");
    }
  });
});
