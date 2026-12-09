import {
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

  it("returns ok: true with normalized evidence when /releases/latest is identical or ahead of the merge commit", () => {
    for (const status of ["identical", "ahead"] as const) {
      const seenUrls: string[] = [];
      const res = observeRelease((req) => {
        seenUrls.push(req.url);
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        if (req.url.endsWith("/releases/latest")) {
          return jsonResp(200, releaseItem("v1.2.0", "2026-12-02T12:30:00+02:00"));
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
      // Exactly one pulls call, one /releases/latest call, and one /compare call (never paginates /releases).
      expect(seenUrls).toHaveLength(3);
      expect(seenUrls.some((u) => u.includes("/releases?"))).toBe(false);
    }
  });

  it("returns ok: null with an explicit unobservable reason reporting what was checked when /releases/latest is missing, behind, diverged, or non-published", () => {
    const shortSha = MERGE_SHA.slice(0, 7);
    const scenarios: readonly {
      readonly name: string;
      readonly latestResp: WorldNetworkResponse;
      readonly compareResp?: WorldNetworkResponse;
      readonly expectedReason: string;
    }[] = [
      {
        name: "no published release (404)",
        latestResp: jsonResp(404, { message: "Not Found" }),
        expectedReason: `merge commit ${shortSha} is waiting for a published release: acme/api has no published latest release`,
      },
      {
        name: "defensive guard on prerelease",
        latestResp: jsonResp(
          200,
          releaseItem("v2.0.0-beta.1", "2026-12-03T10:00:00Z", { prerelease: true }),
        ),
        expectedReason: `merge commit ${shortSha} is waiting for a published release: latest release of acme/api is not a published release`,
      },
      {
        name: "defensive guard on draft",
        latestResp: jsonResp(200, releaseItem("v1.5.0", "2026-12-02T10:00:00Z", { draft: true })),
        expectedReason: `merge commit ${shortSha} is waiting for a published release: latest release of acme/api is not a published release`,
      },
      {
        name: "latest release behind",
        latestResp: jsonResp(200, releaseItem("v1.1.0", "2026-12-02T10:00:00Z")),
        compareResp: jsonResp(200, { status: "behind" }),
        expectedReason: `merge commit ${shortSha} is not contained in latest published release v1.1.0 of acme/api (compare status: behind)`,
      },
      {
        name: "latest release diverged",
        latestResp: jsonResp(200, releaseItem("v1.1.0", "2026-12-02T10:00:00Z")),
        compareResp: jsonResp(200, { status: "diverged" }),
        expectedReason: `merge commit ${shortSha} is not contained in latest published release v1.1.0 of acme/api (compare status: diverged)`,
      },
      {
        name: "latest tag deleted before compare (404)",
        latestResp: jsonResp(200, releaseItem("v1.1.0", "2026-12-02T10:00:00Z")),
        compareResp: jsonResp(404, { message: "Not Found" }),
        expectedReason: `merge commit ${shortSha} could not be compared against latest published release v1.1.0 of acme/api`,
      },
    ];

    for (const sc of scenarios) {
      const res = observeRelease((req) => {
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        if (req.url.endsWith("/releases/latest")) return sc.latestResp;
        if (req.url.includes("/compare/") && sc.compareResp !== undefined) return sc.compareResp;
        throw new Error(`unexpected URL ${req.url}`);
      });

      expect(res.ok, sc.name).toBeNull();
      expect(res.unobservable, sc.name).toBe(sc.expectedReason);
    }
  });

  it("ignores arbitrary numbers of older or diverged releases by querying only /releases/latest", () => {
    const requestedPaths: string[] = [];
    const res = observeRelease((req) => {
      requestedPaths.push(new URL(req.url).pathname);
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      if (req.url.endsWith("/releases/latest")) {
        // Even if the repo has thousands of older or maintenance releases on /releases, /releases/latest
        // points straight to the latest published default-branch release.
        return jsonResp(200, releaseItem("v2.0.0", "2026-12-05T10:00:00Z"));
      }
      if (req.url.includes(`/compare/${MERGE_SHA}...v2.0.0`)) {
        return jsonResp(200, { status: "ahead" });
      }
      throw new Error(`unexpected URL ${req.url}`);
    });

    expect(requestedPaths).toEqual([
      `/repos/acme/api/commits/${HEAD}/pulls`,
      "/repos/acme/api/releases/latest",
      `/repos/acme/api/compare/${MERGE_SHA}...v2.0.0`,
    ]);
    expect(res.ok).toBe(true);
    expect(res.evidence?.refs?.[0]?.id).toBe("v2.0.0");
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

  it("URL-encodes latest release tags containing slashes and handles missing published_at", () => {
    const seenUrls: string[] = [];
    const res = observeRelease((req) => {
      seenUrls.push(req.url);
      if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
      if (req.url.endsWith("/releases/latest"))
        return jsonResp(200, releaseItem("pkg/v1.0.0", null));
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

  it("always sends github:token over https with no anonymous fallback and surfaces auth and rate-limit failures as observer-error", () => {
    const httpsParams = { byRepo: { api: { owner: "acme", name: "api", base: "main" } } };
    const attempts: (string | undefined)[] = [];
    const okRes = githubReleaseContainsObserver.observe(
      { check: "release.published", args: { repo: "api", head: HEAD }, params: httpsParams },
      fakePowers((req) => {
        attempts.push(req.bearerSecret);
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        if (req.url.endsWith("/releases/latest")) {
          return jsonResp(200, releaseItem("v1.0.0", "2026-12-02T00:00:00Z"));
        }
        return jsonResp(200, { status: "ahead" });
      }),
    );
    expect(attempts).toEqual(["github:token", "github:token", "github:token"]);
    expect(okRes.ok).toBe(true);

    const secretMissing = githubReleaseContainsObserver.observe(
      { check: "release.published", args: { repo: "api", head: HEAD }, params: httpsParams },
      fakePowers(() => {
        throw new PowerError("SECRET_NOT_FOUND", "missing github:token");
      }),
    );
    expect(secretMissing).toEqual({
      ok: false,
      evidence: {
        refs: [{ kind: "observer-error", id: "SECRET_NOT_FOUND: missing github:token" }],
      },
    });

    const unauthorized = githubReleaseContainsObserver.observe(
      { check: "release.published", args: { repo: "api", head: HEAD }, params: httpsParams },
      fakePowers((req) => {
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        return jsonResp(401, { message: "Bad credentials" });
      }),
    );
    expect(unauthorized).toEqual({
      ok: false,
      evidence: {
        status: 401,
        refs: [{ kind: "observer-error", id: "GITHUB_AUTH_FAILED: Bad credentials" }],
      },
    });

    const rateLimited = githubReleaseContainsObserver.observe(
      { check: "release.published", args: { repo: "api", head: HEAD }, params: httpsParams },
      fakePowers((req) => {
        if (req.url.includes(`/commits/${HEAD}/pulls`)) return jsonResp(200, [MERGED_PULL]);
        return jsonResp(403, { message: "API rate limit exceeded for user ID 1." });
      }),
    );
    expect(rateLimited).toEqual({
      ok: false,
      evidence: {
        status: 403,
        refs: [
          {
            kind: "observer-error",
            id: "GITHUB_RATE_LIMITED: API rate limit exceeded for user ID 1.",
          },
        ],
      },
    });
  });
});
