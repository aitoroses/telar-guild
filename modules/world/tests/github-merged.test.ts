import {
  ObserverError,
  fakeFiles,
  fakeRead,
  type WorldNetworkRequest,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { GITHUB_TOKEN_SECRET_REF, githubMergedObserver } from "../index.ts";

const REVIEWED_HEAD = "c52bc0f960c64f6eed219aff5671c4c16232eae7";
const FINAL_HEAD = "857dfb7875d9952cb395ec0e697308f47c06151f";
const BASE_PREDECESSOR = "452c39296eb3a63dedc3e9a7c99eaa5e2d0d8bc6";
const SQUASH_SHA = "91effc850a8d99cf81308c93a4c5c997d2fe1504";
const SHARED_TREE = "bbf94ad97949d3c5dd34007d8577a22a96f91066";
const ALT_TREE = "1111111111111111111111111111111111111111";
const BRANCH_TIP = "2222222222222222222222222222222222222222";
const PR_URL = "https://github.com/acme/core/pull/723";
const MERGED_AT = "2026-12-14T16:30:00Z";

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

function jsonResp(
  status: number,
  body: unknown,
  headers: Readonly<Record<string, string>> = { "content-type": "application/json" },
): WorldNetworkResponse {
  return {
    status,
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
    startedAt: "2026-12-14T16:30:00.000Z",
    endedAt: "2026-12-14T16:30:00.001Z",
  };
}

const HTTP_PARAMS = {
  apiScheme: "http" as const,
  apiAuthority: "127.0.0.1:9999",
  byRepo: { core: { owner: "acme", name: "core", base: "main" } },
};

const HTTPS_PARAMS = {
  byRepo: { core: { owner: "acme", name: "core", base: "main" } },
};

const VALID_RECONCILE_ARGS = {
  repo: "core",
  head: REVIEWED_HEAD,
  reconcilePrNumber: "723",
  reconcilePrUrl: PR_URL,
  reconcilePrHead: REVIEWED_HEAD,
  reconcilePrFact: "f-000101",
  reconcileRound: "f-000100",
  reconcileRequest: "f-000200",
  reconcileFinalHead: FINAL_HEAD,
  reconcileSquash: SQUASH_SHA,
};

function makePr(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    number: 723,
    html_url: PR_URL,
    state: "closed",
    merged: true,
    merged_at: MERGED_AT,
    merge_commit_sha: SQUASH_SHA,
    head: {
      sha: FINAL_HEAD,
      repo: { full_name: "acme/core" },
    },
    base: {
      ref: "main",
      sha: BASE_PREDECESSOR,
      repo: { full_name: "acme/core" },
    },
    ...overrides,
  };
}

function makeCommit(
  sha: string,
  treeSha: string,
  parents: readonly string[],
): Record<string, unknown> {
  return {
    sha,
    commit: { tree: { sha: treeSha } },
    parents: parents.map((p) => ({ sha: p })),
  };
}

function defaultValidHandler(
  overrides: {
    readonly pulls?: readonly unknown[];
    readonly pullsSecond?: readonly unknown[];
    readonly prDetail?: Record<string, unknown>;
    readonly prDetailSecond?: Record<string, unknown>;
    readonly commitH?: Record<string, unknown>;
    readonly commitF?: Record<string, unknown>;
    readonly commitS?: Record<string, unknown>;
    readonly branch?: Record<string, unknown>;
    readonly compare?: Record<string, unknown>;
  } = {},
) {
  let pullsCalls = 0;
  let prDetailCalls = 0;
  return (req: WorldNetworkRequest): WorldNetworkResponse => {
    const url = new URL(req.url);
    if (url.pathname === `/repos/acme/core/commits/${REVIEWED_HEAD}/pulls`) {
      pullsCalls += 1;
      const body =
        pullsCalls >= 2 && overrides.pullsSecond !== undefined
          ? overrides.pullsSecond
          : (overrides.pulls ?? [makePr()]);
      return jsonResp(200, body);
    }
    if (url.pathname === "/repos/acme/core/pulls/723") {
      prDetailCalls += 1;
      const body =
        prDetailCalls >= 2 && overrides.prDetailSecond !== undefined
          ? overrides.prDetailSecond
          : (overrides.prDetail ?? makePr());
      return jsonResp(200, body);
    }
    if (url.pathname === `/repos/acme/core/commits/${REVIEWED_HEAD}`) {
      return jsonResp(
        200,
        overrides.commitH ?? makeCommit(REVIEWED_HEAD, SHARED_TREE, [BASE_PREDECESSOR]),
      );
    }
    if (url.pathname === `/repos/acme/core/commits/${FINAL_HEAD}`) {
      return jsonResp(
        200,
        overrides.commitF ?? makeCommit(FINAL_HEAD, SHARED_TREE, [REVIEWED_HEAD, BASE_PREDECESSOR]),
      );
    }
    if (url.pathname === `/repos/acme/core/commits/${SQUASH_SHA}`) {
      return jsonResp(
        200,
        overrides.commitS ?? makeCommit(SQUASH_SHA, SHARED_TREE, [BASE_PREDECESSOR]),
      );
    }
    if (url.pathname === "/repos/acme/core/branches/main") {
      return jsonResp(200, overrides.branch ?? { name: "main", commit: { sha: BRANCH_TIP } });
    }
    if (url.pathname === `/repos/acme/core/compare/${SQUASH_SHA}...${BRANCH_TIP}`) {
      return jsonResp(
        200,
        overrides.compare ?? {
          status: "ahead",
          ahead_by: 2,
          behind_by: 0,
          base_commit: { sha: SQUASH_SHA },
          merge_base_commit: { sha: SQUASH_SHA },
        },
      );
    }
    return jsonResp(404, { message: `unexpected path ${url.pathname}` });
  };
}

describe("githubMergedObserver", () => {
  it("delegates ordinary calls to githubPullObserver with github:token on HTTPS and none on loopback HTTP", () => {
    expect(githubMergedObserver.id).toBe("guild/observe/github-merged/1");

    const httpsReqs: WorldNetworkRequest[] = [];
    const httpsRes = githubMergedObserver.observe(
      { check: "github.merged", args: { repo: "core", head: REVIEWED_HEAD }, params: HTTPS_PARAMS },
      fakePowers((req) => {
        httpsReqs.push(req);
        return jsonResp(200, [
          {
            number: 723,
            state: "closed",
            head: { sha: REVIEWED_HEAD },
            base: { ref: "main" },
            html_url: PR_URL,
            merged_at: MERGED_AT,
            merge_commit_sha: SQUASH_SHA,
          },
        ]);
      }),
    );
    expect(httpsRes.ok).toBe(true);
    expect(httpsReqs[0]?.bearerSecret).toBe(GITHUB_TOKEN_SECRET_REF);

    const httpReqs: WorldNetworkRequest[] = [];
    const httpRes = githubMergedObserver.observe(
      { check: "github.merged", args: { repo: "core", head: REVIEWED_HEAD }, params: HTTP_PARAMS },
      fakePowers((req) => {
        httpReqs.push(req);
        return jsonResp(200, [
          {
            number: 723,
            state: "closed",
            head: { sha: REVIEWED_HEAD },
            base: { ref: "main" },
            html_url: PR_URL,
            merged_at: MERGED_AT,
            merge_commit_sha: SQUASH_SHA,
          },
        ]);
      }),
    );
    expect(httpRes.ok).toBe(true);
    expect(httpReqs[0]?.bearerSecret).toBeUndefined();
  });

  it("proves the c-000931 stacked-merge commit graph with merged omitted on association list and stores every required typed evidence ref", () => {
    const { merged: _omitted, ...listPr } = makePr();
    const res = githubMergedObserver.observe(
      { check: "github.merged", args: VALID_RECONCILE_ARGS, params: HTTP_PARAMS },
      fakePowers(defaultValidHandler({ pulls: [listPr] })),
    );
    expect(res).toEqual({
      ok: true,
      evidence: {
        at: "2026-12-14T16:30:00.000Z",
        refs: [
          { kind: "original-pr-fact", id: "f-000101" },
          { kind: "pull-request", id: "723", url: PR_URL },
          { kind: "reviewed-head", id: REVIEWED_HEAD },
          { kind: "final-head", id: FINAL_HEAD },
          { kind: "base-commit", id: BASE_PREDECESSOR },
          { kind: "commit", id: SQUASH_SHA },
          { kind: "tree", id: SHARED_TREE },
          { kind: "branch-tip", id: `main@${BRANCH_TIP}` },
        ],
      },
    });
  });

  it("refuses malformed, incomplete, prefix, or wrong-repo reconcile arguments before any network call", () => {
    let called = false;
    const noNet = fakePowers(() => {
      called = true;
      return jsonResp(500, {});
    });

    const cases: readonly [string, Readonly<Record<string, unknown>>][] = [
      ["missing field", { ...VALID_RECONCILE_ARGS, reconcileSquash: "" }],
      ["prefix finalHead", { ...VALID_RECONCILE_ARGS, reconcileFinalHead: FINAL_HEAD.slice(0, 7) }],
      ["prefix squash", { ...VALID_RECONCILE_ARGS, reconcileSquash: SQUASH_SHA.slice(0, 7) }],
      [
        "wrong repo PR URL",
        { ...VALID_RECONCILE_ARGS, reconcilePrUrl: "https://github.com/other/repo/pull/723" },
      ],
      [
        "wrong PR number in URL",
        { ...VALID_RECONCILE_ARGS, reconcilePrUrl: "https://github.com/acme/core/pull/724" },
      ],
      ["non-distinct SHAs", { ...VALID_RECONCILE_ARGS, reconcileFinalHead: REVIEWED_HEAD }],
    ];

    for (const [label, args] of cases) {
      const res = githubMergedObserver.observe(
        { check: "github.merged", args, params: HTTP_PARAMS },
        noNet,
      );
      expect(res.ok, label).toBe(false);
      expect(res.evidence?.refs?.[0]?.kind, label).toBe("stack-refusal");
    }
    expect(called).toBe(false);
  });

  it("refuses wrong PR, repo, base, open/unmerged PR, wrong parents, changed tree, alias, branch mismatch, truncation, ambiguity, and mid-check mutation", () => {
    const cases: readonly [string, Parameters<typeof defaultValidHandler>[0]][] = [
      [
        "bound PR absent",
        { pulls: [makePr({ number: 724, html_url: "https://github.com/acme/core/pull/724" })] },
      ],
      [
        "ambiguous PR list",
        {
          pulls: [
            makePr(),
            makePr({ number: 724, html_url: "https://github.com/acme/core/pull/724" }),
          ],
        },
      ],
      ["open PR", { prDetail: makePr({ state: "open", merged: false, merged_at: null }) }],
      [
        "rejected closed PR",
        { prDetail: makePr({ state: "closed", merged: false, merged_at: null }) },
      ],
      [
        "wrong head repo (fork)",
        { prDetail: makePr({ head: { sha: FINAL_HEAD, repo: { full_name: "fork/core" } } }) },
      ],
      [
        "wrong base branch",
        {
          pulls: [
            makePr({
              base: { ref: "release", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
            }),
          ],
          prDetail: makePr({
            base: { ref: "release", sha: BASE_PREDECESSOR, repo: { full_name: "acme/core" } },
          }),
        },
      ],
      [
        "swapped F parents [P, H]",
        { commitF: makeCommit(FINAL_HEAD, SHARED_TREE, [BASE_PREDECESSOR, REVIEWED_HEAD]) },
      ],
      [
        "single-parent F (rebase)",
        { commitF: makeCommit(FINAL_HEAD, SHARED_TREE, [BASE_PREDECESSOR]) },
      ],
      [
        "octopus 3-parent F",
        {
          commitF: makeCommit(FINAL_HEAD, SHARED_TREE, [REVIEWED_HEAD, BASE_PREDECESSOR, ALT_TREE]),
        },
      ],
      [
        "unrelated equal-tree S (2 parents)",
        { commitS: makeCommit(SQUASH_SHA, SHARED_TREE, [BASE_PREDECESSOR, REVIEWED_HEAD]) },
      ],
      [
        "changed content tree in S",
        { commitS: makeCommit(SQUASH_SHA, ALT_TREE, [BASE_PREDECESSOR]) },
      ],
      [
        "changed content tree in F",
        { commitF: makeCommit(FINAL_HEAD, ALT_TREE, [REVIEWED_HEAD, BASE_PREDECESSOR]) },
      ],
      [
        "commit alias mismatch",
        { commitF: makeCommit(ALT_TREE, SHARED_TREE, [REVIEWED_HEAD, BASE_PREDECESSOR]) },
      ],
      [
        "squash diverged from main",
        {
          compare: {
            status: "diverged",
            behind_by: 1,
            ahead_by: 1,
            merge_base_commit: { sha: BASE_PREDECESSOR },
          },
        },
      ],
      [
        "compare wrong merge_base_commit",
        {
          compare: {
            status: "ahead",
            ahead_by: 1,
            behind_by: 0,
            merge_base_commit: { sha: BASE_PREDECESSOR },
          },
        },
      ],
      ["PR mutated before recheck", { prDetailSecond: makePr({ merge_commit_sha: ALT_TREE }) }],
      [
        "association head.repo conflicts while pulls/N matches",
        {
          pulls: [makePr({ head: { sha: FINAL_HEAD, repo: { full_name: "other/repo" } } })],
        },
      ],
      [
        "association base.repo conflicts while pulls/N matches",
        {
          pulls: [
            makePr({
              base: { ref: "main", sha: BASE_PREDECESSOR, repo: { full_name: "other/repo" } },
            }),
          ],
        },
      ],
      [
        "association explicit merged=false while pulls/N is merged",
        {
          pulls: [makePr({ merged: false })],
        },
      ],
      [
        "association merged_at disagrees with pulls/N detail",
        {
          pulls: [makePr({ merged_at: "2026-12-14T16:31:00Z" })],
        },
      ],
      [
        "association base.sha disagrees with pulls/N detail",
        {
          pulls: [
            makePr({
              base: { ref: "main", sha: ALT_TREE, repo: { full_name: "acme/core" } },
            }),
          ],
        },
      ],
      [
        "association merged_at changes on second read",
        {
          pullsSecond: [makePr({ merged_at: "2026-12-14T16:31:00Z" })],
        },
      ],
      [
        "association base.sha changes on second read",
        {
          pullsSecond: [
            makePr({
              base: { ref: "main", sha: ALT_TREE, repo: { full_name: "acme/core" } },
            }),
          ],
        },
      ],
    ];

    for (const [label, overrides] of cases) {
      const res = githubMergedObserver.observe(
        { check: "github.merged", args: VALID_RECONCILE_ARGS, params: HTTP_PARAMS },
        fakePowers(defaultValidHandler(overrides)),
      );
      expect(res.ok, label).toBe(false);
      expect(res.evidence?.refs?.[0]?.kind, label).toBe("stack-refusal");
    }

    // Truncated pagination (> 10 full pages of 100 PRs)
    const truncatedRes = githubMergedObserver.observe(
      { check: "github.merged", args: VALID_RECONCILE_ARGS, params: HTTP_PARAMS },
      fakePowers(() =>
        jsonResp(
          200,
          Array.from({ length: 100 }, (_, i) => ({
            number: 1000 + i,
            state: "closed",
            merged_at: null,
            head: { sha: ALT_TREE },
            base: { ref: "other" },
          })),
        ),
      ),
    );
    expect(truncatedRes.ok).toBe(false);
    expect(truncatedRes.evidence?.refs?.[0]?.id).toContain("truncated-pulls-pagination");
  });

  it("surfaces rate limits as ObserverError instead of a false graph refusal", () => {
    expect(() =>
      githubMergedObserver.observe(
        { check: "github.merged", args: VALID_RECONCILE_ARGS, params: HTTP_PARAMS },
        fakePowers(() =>
          jsonResp(403, { message: "API rate limit exceeded" }, { "x-ratelimit-remaining": "0" }),
        ),
      ),
    ).toThrowError(ObserverError);
  });
});
