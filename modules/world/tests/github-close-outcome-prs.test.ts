import { DatabaseSync } from "node:sqlite";
import { checkAction, checkView } from "telar/contract";
import {
  PowerError,
  fakeFiles,
  fakeRead,
  type WorldNetworkRequest,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import {
  GITHUB_CLOSE_OUTCOME_PRS_ACTION_ID,
  githubCloseOutcomePrs,
  outcomeWithdrawTargets,
} from "../index.ts";

function trailDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE facts (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id TEXT NOT NULL,
      id TEXT NOT NULL UNIQUE,
      at_ms INTEGER NOT NULL,
      kind TEXT NOT NULL,
      case_id TEXT,
      spec_version TEXT NOT NULL,
      source TEXT NOT NULL,
      ref TEXT,
      method TEXT NOT NULL,
      payload TEXT NOT NULL
    ) STRICT;
  `);
  return db;
}

function addFact(
  db: DatabaseSync,
  id: string,
  kind: string,
  caseId: string | null,
  payload: Readonly<Record<string, unknown>>,
): void {
  db.prepare(
    `INSERT INTO facts (batch_id, id, at_ms, kind, case_id, spec_version, source, ref, method, payload)
     VALUES ('b1', ?, 1000, ?, ?, 'spec-1', 'telar', NULL, 'test', ?)`,
  ).run(id, kind, caseId, JSON.stringify(payload));
}

function netResp(status: number, body: unknown): WorldNetworkResponse {
  return {
    status,
    headers: {},
    body: typeof body === "string" ? body : JSON.stringify(body),
    startedAt: "2026-01-01T00:00:00Z",
    endedAt: "2026-01-01T00:00:00Z",
  };
}

function makePowers(opts: {
  readonly rows?: readonly unknown[];
  readonly rules?: unknown;
  readonly network: (req: WorldNetworkRequest) => WorldNetworkResponse;
}): WorldPowers {
  return {
    process: () => {
      throw new PowerError("GRANT_REFUSED", "no process grant");
    },
    files: fakeFiles(),
    network: opts.network,
    read: fakeRead({
      rows: {
        "outcome-withdraw-targets": opts.rows ?? [],
      },
      rules: opts.rules ?? {},
    }),
    roots: {},
  };
}

const DEFAULT_RULES = {
  projects: {
    beta: {
      area: "core",
      repos: [
        { id: "beta-svc", remote: "git@github.com:team/beta-svc.git", defaultBranch: "main" },
        { id: "beta-local", remote: "/tmp/local-repo", defaultBranch: "main" },
      ],
    },
    localOnly: {
      area: "core",
      repos: [{ id: "local-repo", remote: "/tmp/local-repo", defaultBranch: "main" }],
    },
  },
};

describe("outcome-withdraw-targets view", () => {
  it("satisfies telar's checkView contract, preserves Built repo, excludes AlreadyMet heads and non-case-bound seats", () => {
    const db = trailDb();
    try {
      addFact(db, "f-seat-1", "seat-bound", "c-000010", {
        seat_id: "s-000020",
        role: "builder",
        binding: { kind: "case", case_id: "c-000010" },
      });
      addFact(db, "f-seat-2", "seat-bound", "c-000010", {
        seat_id: "s-000021",
        role: "verifier",
        binding: { kind: "case", case_id: "c-000010" },
      });
      addFact(db, "f-seat-proj", "seat-bound", "c-000010", {
        seat_id: "s-000022",
        role: "architect",
        binding: { kind: "field", field: "project", value: "beta" },
      });
      addFact(db, "f-seat-other", "seat-bound", "c-000099", {
        seat_id: "s-000099",
        role: "builder",
        binding: { kind: "case", case_id: "c-000099" },
      });
      addFact(db, "f-built-1", "answer-recorded", "c-000010", {
        seat_id: "s-000020",
        shape: "outcome-build-result",
        payload: { _tag: "Built", repo: "beta-svc", head: "ABCDEF1234567890" },
      });
      addFact(db, "f-already", "answer-recorded", "c-000010", {
        seat_id: "s-000020",
        shape: "outcome-build-result",
        payload: { _tag: "AlreadyMet", repo: "beta-svc", head: "9999999999999999" },
      });
      addFact(db, "f-withdraw", "case-withdrawn", "c-000010", { reason: "Superseded" });

      const violations = checkView(outcomeWithdrawTargets, {
        select: (sql, params) => db.prepare(sql).all(params),
        args: { triggerFact: "f-withdraw" },
        rows: [
          { kind: "case", caseId: "c-000010", repo: null, value: "c-000010" },
          { kind: "seat", caseId: "c-000010", repo: null, value: "s-000020" },
          { kind: "seat", caseId: "c-000010", repo: null, value: "s-000021" },
          { kind: "head", caseId: "c-000010", repo: "beta-svc", value: "abcdef1234567890" },
        ],
        invalidArgs: [{ args: { triggerFact: "" }, path: ["triggerFact"] }],
      });
      expect(violations).toEqual([]);
    } finally {
      db.close();
    }
  });
});

describe(GITHUB_CLOSE_OUTCOME_PRS_ACTION_ID, () => {
  it("satisfies telar's checkAction contract across Built heads, seat branches, idempotent 422, and errors", () => {
    const rows = [
      { kind: "case", caseId: "c-000010", repo: null, value: "c-000010" },
      { kind: "seat", caseId: "c-000010", repo: null, value: "s-000020" },
      { kind: "head", caseId: "c-000010", repo: "beta-svc", value: "abcdef1234567890" },
    ];
    const pulls = [
      {
        number: 11,
        state: "open",
        merged_at: null,
        head: {
          sha: "ABCDEF1234567890",
          ref: "feat/built",
          repo: { full_name: "team/beta-svc" },
        },
      },
      {
        number: 12,
        state: "open",
        merged_at: null,
        head: {
          sha: "1111111111111111",
          ref: "proof/c-000010",
          repo: { full_name: "team/beta-svc" },
        },
      },
      {
        number: 13,
        state: "open",
        merged_at: null,
        head: {
          sha: "2222222222222222",
          ref: "seat/telar/s-000020",
          repo: { full_name: "team/beta-svc" },
        },
      },
      {
        number: 14,
        state: "open",
        merged_at: "2026-01-01T00:00:00Z",
        head: {
          sha: "ABCDEF1234567890",
          ref: "feat/merged",
          repo: { full_name: "team/beta-svc" },
        },
      },
      {
        number: 15,
        state: "open",
        merged_at: null,
        head: {
          sha: "3333333333333333",
          ref: "seat/telar/s-999999",
          repo: { full_name: "team/beta-svc" },
        },
      },
    ];

    const violations = checkAction(githubCloseOutcomePrs, {
      cases: [
        {
          input: {
            installation: "telar",
            project: "beta",
            triggerFact: "f-withdraw",
            resultKind: "built",
            apiScheme: "https",
            apiAuthority: "api.github.com",
          },
          powers: makePowers({
            rows,
            rules: DEFAULT_RULES,
            network: (req) => {
              if (req.method === "GET" && req.url.includes("/pulls?state=open")) {
                return netResp(200, pulls);
              }
              if (
                req.method === "PATCH" &&
                (req.url.endsWith("/pulls/11") || req.url.endsWith("/pulls/13"))
              ) {
                return netResp(200, { state: "closed" });
              }
              throw new Error(`unexpected request: ${req.method ?? "GET"} ${req.url}`);
            },
          }),
        },
        {
          input: {
            installation: "telar",
            project: "localOnly",
            triggerFact: "f-withdraw",
            resultKind: "built",
            apiScheme: "https",
            apiAuthority: "api.github.com",
          },
          powers: makePowers({
            rows,
            rules: DEFAULT_RULES,
            network: () => {
              throw new Error("non-GitHub project must not make network calls");
            },
          }),
        },
        {
          input: {
            installation: "telar",
            project: "beta",
            triggerFact: "f-missing",
            resultKind: "built",
            apiScheme: "https",
            apiAuthority: "api.github.com",
          },
          powers: makePowers({
            rows: [],
            rules: DEFAULT_RULES,
            network: () => netResp(200, []),
          }),
          code: "WITHDRAW_TARGET_NOT_FOUND",
        },
        {
          input: {
            installation: "telar",
            project: "beta",
            triggerFact: "f-withdraw",
            resultKind: "built",
            apiScheme: "https",
            apiAuthority: "api.github.com",
          },
          powers: makePowers({
            rows,
            rules: DEFAULT_RULES,
            network: (req) => {
              if (req.bearerSecret !== undefined) {
                throw new PowerError("SECRET_NOT_FOUND", `missing ${req.bearerSecret}`);
              }
              return netResp(401, { message: "Bad credentials" });
            },
          }),
          code: "GITHUB_AUTH_REQUIRED",
        },
      ],
    });
    expect(violations).toEqual([]);
  });

  it("ignores seat PRs from another installation, proof branches, and fork PRs spoofing branch provenance", () => {
    const rows = [
      { kind: "case", caseId: "c-000010", repo: null, value: "c-000010" },
      { kind: "seat", caseId: "c-000010", repo: null, value: "s-000020" },
    ];
    const patched: string[] = [];
    const result = githubCloseOutcomePrs.run(
      {
        installation: "telar",
        project: "beta",
        triggerFact: "f-w-inst",
        resultKind: "built",
        apiScheme: "http",
        apiAuthority: "127.0.0.1:43210",
      },
      makePowers({
        rows,
        rules: DEFAULT_RULES,
        network: (req) => {
          if (req.method === "GET" && req.url.includes("/pulls?state=open")) {
            return netResp(200, [
              {
                number: 21,
                state: "open",
                merged_at: null,
                head: {
                  sha: "aaaaaaaaaaaaaaaa",
                  ref: "seat/telar/s-000020",
                  repo: { full_name: "team/beta-svc" },
                },
              },
              {
                number: 22,
                state: "open",
                merged_at: null,
                head: {
                  sha: "bbbbbbbbbbbbbbbb",
                  ref: "seat/other-inst/s-000020",
                  repo: { full_name: "team/beta-svc" },
                },
              },
              {
                number: 23,
                state: "open",
                merged_at: null,
                head: {
                  sha: "cccccccccccccccc",
                  ref: "seat/telar/s-000020",
                  repo: { full_name: "outsider/beta-svc" },
                },
              },
              {
                number: 24,
                state: "open",
                merged_at: null,
                head: {
                  sha: "dddddddddddddddd",
                  ref: "seat/telar/s-000020",
                  repo: null,
                },
              },
              {
                number: 25,
                state: "open",
                merged_at: null,
                head: {
                  sha: "eeeeeeeeeeeeeeee",
                  ref: "seat/telar/s-000020",
                  label: "outsider:seat/telar/s-000020",
                },
              },
              {
                number: 26,
                state: "open",
                merged_at: null,
                head: {
                  sha: "ffffffffffffffff",
                  ref: "proof/other-inst/c-000010",
                  repo: { full_name: "team/beta-svc" },
                },
              },
              {
                number: 27,
                state: "open",
                merged_at: null,
                head: {
                  sha: "1234567890abcdef",
                  ref: "proof/c-000010",
                  repo: { full_name: "team/beta-svc" },
                },
              },
              {
                number: 28,
                state: "open",
                merged_at: null,
                head: {
                  sha: "fedcba0987654321",
                  ref: "proof/telar/c-000010",
                  repo: { full_name: "team/beta-svc" },
                },
              },
            ]);
          }
          if (req.method === "PATCH") {
            patched.push(req.url);
            return netResp(200, { state: "closed" });
          }
          return netResp(500, {});
        },
      }),
    );
    expect(patched).toEqual(["http://127.0.0.1:43210/repos/team/beta-svc/pulls/21"]);
    expect(result).toEqual({
      caseId: "c-000010",
      checkedRepos: 1,
      closed: [
        {
          repo: "beta-svc",
          number: 21,
          headRef: "seat/telar/s-000020",
          headSha: "aaaaaaaaaaaaaaaa",
        },
      ],
    });
  });

  it("scopes Built SHAs to the recorded repository so a shared commit on another repo stays open", () => {
    const sharedSha = "deadbeef00000000000000000000000000000001";
    const multiRepoRules = {
      projects: {
        multi: {
          area: "core",
          repos: [
            { id: "svc-a", remote: "git@github.com:team/svc-a.git", defaultBranch: "main" },
            { id: "svc-b", remote: "git@github.com:team/svc-b.git", defaultBranch: "main" },
          ],
        },
      },
    };
    const rows = [
      { kind: "case", caseId: "c-000010", repo: null, value: "c-000010" },
      { kind: "head", caseId: "c-000010", repo: "svc-a", value: sharedSha },
    ];
    const patched: string[] = [];
    const result = githubCloseOutcomePrs.run(
      {
        installation: "telar",
        project: "multi",
        triggerFact: "f-w-multi",
        resultKind: "built",
        apiScheme: "http",
        apiAuthority: "127.0.0.1:43210",
      },
      makePowers({
        rows,
        rules: multiRepoRules,
        network: (req) => {
          if (req.method === "GET" && req.url.includes("/repos/team/svc-a/pulls?state=open")) {
            return netResp(200, [
              {
                number: 41,
                state: "open",
                merged_at: null,
                head: { sha: sharedSha, ref: "feat/built-in-a", repo: { full_name: "team/svc-a" } },
              },
            ]);
          }
          if (req.method === "GET" && req.url.includes("/repos/team/svc-b/pulls?state=open")) {
            return netResp(200, [
              {
                number: 99,
                state: "open",
                merged_at: null,
                head: {
                  sha: sharedSha,
                  ref: "feat/unrelated-mirror-branch",
                  repo: { full_name: "team/svc-b" },
                },
              },
            ]);
          }
          if (req.method === "PATCH") {
            patched.push(req.url);
            return netResp(200, { state: "closed" });
          }
          return netResp(500, {});
        },
      }),
    );
    expect(patched).toEqual(["http://127.0.0.1:43210/repos/team/svc-a/pulls/41"]);
    expect(result).toEqual({
      caseId: "c-000010",
      checkedRepos: 2,
      closed: [{ repo: "svc-a", number: 41, headRef: "feat/built-in-a", headSha: sharedSha }],
    });
  });

  it("falls back from GH_TOKEN to GITHUB_TOKEN on https, omits bearerSecret on loopback http, and handles idempotent 422", () => {
    const rows = [
      { kind: "case", caseId: "c-000010", repo: null, value: "c-000010" },
      { kind: "head", caseId: "c-000010", repo: "beta-svc", value: "deadbeef1234" },
    ];
    const seenAuth: (string | undefined)[] = [];
    const httpsResult = githubCloseOutcomePrs.run(
      {
        installation: "telar",
        project: "beta",
        triggerFact: "f-w1",
        resultKind: "built",
        apiScheme: "https",
        apiAuthority: "api.github.com",
      },
      makePowers({
        rows,
        rules: DEFAULT_RULES,
        network: (req) => {
          seenAuth.push(req.bearerSecret);
          if (req.bearerSecret === "env:GH_TOKEN") {
            throw new PowerError("SECRET_NOT_FOUND", "missing GH_TOKEN");
          }
          if (req.method === "GET" && req.url.includes("/pulls?state=open")) {
            return netResp(200, [
              {
                number: 7,
                state: "open",
                merged_at: null,
                head: { sha: "deadbeef1234", ref: "feat/x" },
              },
            ]);
          }
          if (req.method === "PATCH" && req.url.endsWith("/pulls/7")) {
            return netResp(422, { message: "Validation Failed" });
          }
          if (req.method === "GET" && req.url.endsWith("/pulls/7")) {
            return netResp(200, { number: 7, state: "closed", merged_at: null });
          }
          return netResp(500, {});
        },
      }),
    );
    expect(seenAuth).toEqual([
      "env:GH_TOKEN",
      "env:GITHUB_TOKEN",
      "env:GITHUB_TOKEN",
      "env:GITHUB_TOKEN",
    ]);
    expect(httpsResult).toEqual({
      caseId: "c-000010",
      checkedRepos: 1,
      closed: [{ repo: "beta-svc", number: 7, headRef: "feat/x", headSha: "deadbeef1234" }],
    });

    const httpAuth: (string | undefined)[] = [];
    const httpResult = githubCloseOutcomePrs.run(
      {
        installation: "telar",
        project: "beta",
        triggerFact: "f-w1",
        resultKind: "built",
        apiScheme: "http",
        apiAuthority: "127.0.0.1:43210",
      },
      makePowers({
        rows,
        rules: DEFAULT_RULES,
        network: (req) => {
          httpAuth.push(req.bearerSecret);
          if (req.method === "GET" && req.url.includes("/pulls?state=open")) {
            return netResp(200, [
              {
                number: 8,
                state: "open",
                merged_at: null,
                head: { sha: "deadbeef1234", ref: "feat/y" },
              },
            ]);
          }
          if (req.method === "PATCH" && req.url.endsWith("/pulls/8")) {
            return netResp(200, { number: 8, state: "closed" });
          }
          return netResp(500, {});
        },
      }),
    );
    expect(httpAuth).toEqual([undefined, undefined]);
    expect(httpResult).toEqual({
      caseId: "c-000010",
      checkedRepos: 1,
      closed: [{ repo: "beta-svc", number: 8, headRef: "feat/y", headSha: "deadbeef1234" }],
    });
  });
});
