import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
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
import {
  GITHUB_PR_PROD_SIZE_OBSERVER_ID,
  MAX_PROD_LINES,
  decodeBase64Utf8,
  evaluatePrProdSize,
  githubPrProdSizeObserver,
  isProductionPath,
  parseGitattributesGenerated,
  type PrDiffFile,
} from "../index.ts";

interface RealPrFixture {
  readonly number: number;
  readonly headSha: string;
  readonly baseRef: string;
  readonly baseSha: string;
  readonly gitattributes: string;
  readonly files: readonly PrDiffFile[];
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function loadRealPrFixtures(): readonly RealPrFixture[] {
  const raw: unknown = JSON.parse(
    readFileSync(path.join(import.meta.dirname, "fixtures", "2026-12-09-prs.json"), "utf8"),
  );
  if (!Array.isArray(raw)) throw new Error("expected PR fixture array");
  return raw.filter(isObj).map((entry) => ({
    number: Number(entry["number"]),
    headSha: String(entry["headSha"]),
    baseRef: String(entry["baseRef"]),
    baseSha: String(entry["baseSha"]),
    gitattributes: String(entry["gitattributes"]),
    files: Array.isArray(entry["files"])
      ? entry["files"].filter(isObj).map((f) => ({
          filename: String(f["filename"]),
          additions: Number(f["additions"]),
          deletions: Number(f["deletions"]),
        }))
      : [],
  }));
}

const REAL_PR_FIXTURES = loadRealPrFixtures();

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

describe("prod-diff classifier and evaluator", () => {
  it("classifies production and non-production paths identically to PROD_LINES_COMMAND", () => {
    const nonProd = [
      "tests/a.ts",
      "modules/protocols/tests/sizing.test.ts",
      "src/test/helper.ts",
      "src/__tests__/foo.ts",
      "src/foo.test.ts",
      "src/foo.spec.ts",
      "pkg/foo_test.go",
      "pkg/foo-test.ts",
      "modules/scenarios/lib/a.ts",
      "scenarios/a.ts",
      "foo.scenario.json",
      "docs/learn/work-and-roles.md",
      "docs/diagram.svg",
      "README.md",
      "Cargo.lock",
      "pnpm-lock.yaml",
      "yarn-lock.yml",
      "package-lock.json",
      "npm-shrinkwrap.json",
      "go.sum",
    ];
    for (const p of nonProd) {
      expect(isProductionPath(p), p).toBe(false);
    }

    const prod = [
      "modules/world/prod-diff.ts",
      "modules/protocols/lib/outcome-protocol.ts",
      "src/testing-utils.ts",
      "packages/api/schema.gen.ts",
      "sub/docs/code.ts",
    ];
    for (const p of prod) {
      expect(isProductionPath(p), p).toBe(true);
    }
  });

  it("matches git check-attr linguist-generated semantics including root-anchored patterns across the 1,000-line limit", () => {
    const attrs = [
      "# generated bundles and root-anchored patterns",
      "/generated.ts linguist-generated",
      "installation/installation.mjs linguist-generated",
      "*.gen.ts linguist-generated=true",
      "src/keep.gen.ts -linguist-generated",
      "src/*.pb.ts linguist-generated=true",
      "unmarked.ts linguist-generated=false",
    ].join("\n");
    const patterns = parseGitattributesGenerated(attrs);

    const repo = mkdtempSync(path.join(tmpdir(), "guild-gitattributes-parity-"));
    try {
      const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
      writeFileSync(path.join(repo, ".gitattributes"), `${attrs}\n`, "utf8");

      const probePaths = [
        "generated.ts",
        "src/generated.ts",
        "a/b/generated.ts",
        "installation/installation.mjs",
        "nested/installation/installation.mjs",
        "packages/api/schema.gen.ts",
        "src/keep.gen.ts",
        "other/src/keep.gen.ts",
        "src/wire.pb.ts",
        "pkg/src/wire.pb.ts",
        "unmarked.ts",
      ];
      for (const filePath of probePaths) {
        const out = execFileSync("git", ["check-attr", "linguist-generated", "--", filePath], {
          cwd: repo,
          env,
          encoding: "utf8",
        }).trim();
        const gitGenerated = out.endsWith(": set") || out.endsWith(": true");
        expect(isProductionPath(filePath, patterns), `${filePath} (${out})`).toBe(!gitGenerated);
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }

    // Crossing the 1,000-line boundary: /generated.ts only excludes root generated.ts,
    // so 1,001 lines in src/generated.ts MUST be counted and refused.
    const refused = evaluatePrProdSize(
      [
        { filename: "generated.ts", additions: 500, deletions: 0 },
        { filename: "src/generated.ts", additions: 1001, deletions: 0 },
      ],
      { approvedSize: 1000, prNumber: 900, generatedPatterns: patterns },
    );
    expect(refused.ok).toBe(false);
    expect(refused.prodLines).toBe(1001);
    expect(refused.prodFiles).toBe(1);
    expect(refused.error).toContain("stacked parts");
  });

  it("replays the recorded 2026-12-09 PR fixtures (#479, #483, #484, #491 refused; #488 passes) through both classifier and observer", () => {
    const expected = new Map<
      number,
      { readonly ok: boolean; readonly prodLines: number; readonly prodFiles: number }
    >([
      [479, { ok: false, prodLines: 3691, prodFiles: 25 }],
      [483, { ok: false, prodLines: 3539, prodFiles: 36 }],
      [484, { ok: false, prodLines: 3684, prodFiles: 37 }],
      [488, { ok: true, prodLines: 112, prodFiles: 6 }],
      [491, { ok: false, prodLines: 4202, prodFiles: 22 }],
    ]);
    expect(REAL_PR_FIXTURES.map((f) => f.number)).toEqual([479, 483, 484, 488, 491]);

    for (const fixture of REAL_PR_FIXTURES) {
      const want = expected.get(fixture.number);
      expect(want).toBeDefined();
      const generatedPatterns = parseGitattributesGenerated(fixture.gitattributes);
      const evalRes = evaluatePrProdSize(fixture.files, {
        approvedSize: 1000,
        hardCap: MAX_PROD_LINES,
        prNumber: fixture.number,
        generatedPatterns,
      });
      expect(evalRes.ok, `PR #${String(fixture.number)}`).toBe(want?.ok);
      expect(evalRes.prodLines, `PR #${String(fixture.number)}`).toBe(want?.prodLines);
      expect(evalRes.prodFiles, `PR #${String(fixture.number)}`).toBe(want?.prodFiles);
      if (want?.ok === false) {
        expect(evalRes.error).toContain(`PR #${String(fixture.number)}`);
        expect(evalRes.error).toContain("stacked parts");
      } else {
        expect(evalRes.error).toBeUndefined();
      }

      const powers = fakePowers((req) => {
        if (req.url.includes(`/commits/${fixture.headSha}/pulls`)) {
          return jsonResp(200, [
            {
              number: fixture.number,
              state: "open",
              head: { sha: fixture.headSha },
              base: { ref: fixture.baseRef, sha: fixture.baseSha },
              html_url: `https://github.com/acme/svc/pull/${String(fixture.number)}`,
            },
          ]);
        }
        if (req.url.endsWith(`/pulls/${String(fixture.number)}`)) {
          return jsonResp(200, {
            number: fixture.number,
            state: "open",
            head: { sha: fixture.headSha },
            base: { ref: fixture.baseRef, sha: fixture.baseSha },
          });
        }
        if (req.url.includes(`/pulls/${String(fixture.number)}/files`)) {
          return jsonResp(200, fixture.files);
        }
        if (req.url.includes(`/contents/.gitattributes?ref=${fixture.headSha}`)) {
          return fixture.gitattributes.length > 0
            ? jsonResp(200, {
                encoding: "base64",
                content: Buffer.from(fixture.gitattributes, "utf8").toString("base64"),
              })
            : jsonResp(404, {});
        }
        return jsonResp(404, {});
      });

      const observed = githubPrProdSizeObserver.observe(
        {
          check: "result.prod-size",
          args: { repo: "svc", head: fixture.headSha, maxLines: 1000 },
          params: {
            apiScheme: "http",
            apiAuthority: "127.0.0.1:9999",
            byRepo: { svc: { owner: "acme", name: "svc", base: "main" } },
          },
        },
        powers,
      );
      expect(observed.ok, `observer PR #${String(fixture.number)}`).toBe(want?.ok);
      expect(observed.evidence?.readings?.["prodLines"]).toBe(want?.prodLines);
      expect(observed.evidence?.readings?.["prodFiles"]).toBe(want?.prodFiles);
    }
  });
});

describe("githubPrProdSizeObserver", () => {
  it("falls back from env:GH_TOKEN to env:GITHUB_TOKEN to unauthenticated GET and raises GITHUB_AUTH_REQUIRED on 401", () => {
    const seenSecrets: (string | undefined)[] = [];
    const powers = fakePowers((req) => {
      seenSecrets.push(req.bearerSecret);
      if (req.bearerSecret !== undefined) {
        throw new PowerError("SECRET_NOT_FOUND", `missing ${req.bearerSecret}`);
      }
      return jsonResp(401, { message: "Bad credentials" });
    });

    let caught: unknown;
    try {
      githubPrProdSizeObserver.observe(
        {
          check: "result.prod-size",
          args: { repo: "svc", head: "head-479", maxLines: 1000 },
          params: { byRepo: { svc: { owner: "acme", name: "svc", base: "main" } } },
        },
        powers,
      );
    } catch (err) {
      caught = err;
    }
    expect(seenSecrets).toEqual(["env:GH_TOKEN", "env:GITHUB_TOKEN", undefined]);
    expect(caught).toBeInstanceOf(ObserverError);
    if (caught instanceof ObserverError) {
      expect(caught.code).toBe("GITHUB_AUTH_REQUIRED");
    }
  });

  it("paginates PR files, decodes .gitattributes base64, pins head/base, and returns structured telar Evidence", () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      filename: `tests/t-${String(i)}.test.ts`,
      additions: 10,
      deletions: 0,
      changes: 10,
    }));
    const page2 = [
      { filename: "src/app.ts", additions: 600, deletions: 401, changes: 1001 },
      { filename: "src/gen.pb.ts", additions: 500, deletions: 0, changes: 500 },
    ];
    const attrsB64 = Buffer.from("*.pb.ts linguist-generated=true\n", "utf8").toString("base64");
    expect(decodeBase64Utf8(attrsB64)).toBe("*.pb.ts linguist-generated=true\n");

    const powers = fakePowers((req) => {
      if (req.url.includes("/commits/head-479/pulls")) {
        return jsonResp(200, [
          {
            number: 479,
            state: "open",
            head: { sha: "head-479" },
            base: { ref: "main", sha: "base-000" },
            html_url: "https://github.com/acme/svc/pull/479",
          },
        ]);
      }
      if (req.url.endsWith("/pulls/479")) {
        return jsonResp(200, {
          number: 479,
          state: "open",
          head: { sha: "head-479" },
          base: { ref: "main", sha: "base-000" },
        });
      }
      if (req.url.includes("/pulls/479/files?per_page=100&page=1")) return jsonResp(200, page1);
      if (req.url.includes("/pulls/479/files?per_page=100&page=2")) return jsonResp(200, page2);
      if (req.url.includes("/contents/.gitattributes?ref=head-479")) {
        return jsonResp(200, {
          encoding: "base64",
          content: `${attrsB64.slice(0, 12)}\n${attrsB64.slice(12)}`,
        });
      }
      return jsonResp(404, {});
    });

    const observed = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-479", maxLines: 1000 },
        params: { byRepo: { svc: { owner: "acme", name: "svc", base: "main" } } },
      },
      powers,
    );
    expect(GITHUB_PR_PROD_SIZE_OBSERVER_ID).toBe("guild/observe/github-pr-prod-size/1");
    expect(observed.ok).toBe(false);
    expect(observed.evidence?.readings).toEqual({
      prodLines: 1001,
      prodFiles: 1,
      totalLines: 2501,
      limit: 1000,
      approvedSize: 1000,
      hardCap: 1000,
    });
    const refusal = observed.evidence?.refs?.find((r) => r.kind === "size-refusal");
    expect(refusal?.id).toContain("PR #479");
    expect(refusal?.id).toContain("stacked parts");
  });

  it("returns unobservable when PR head or base changes before or during file collection", () => {
    // Case 1: PR head moved to a different commit before /files runs (small push replaced oversized head).
    const movedBefore = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-big", maxLines: 1000 },
        params: {
          apiScheme: "http",
          apiAuthority: "127.0.0.1:9999",
          byRepo: { svc: { owner: "acme", name: "svc", base: "main" } },
        },
      },
      fakePowers((req) => {
        if (req.url.includes("/commits/head-big/pulls")) {
          return jsonResp(200, [
            {
              number: 77,
              state: "open",
              head: { sha: "head-small-replacement" },
              base: { ref: "main", sha: "base-1" },
            },
          ]);
        }
        return jsonResp(200, [{ filename: "src/tiny.ts", additions: 5, deletions: 0 }]);
      }),
    );
    expect(movedBefore.ok).toBeNull();
    expect(movedBefore.unobservable).toContain("no pull request has head head-big");

    // Case 2: PR base SHA/ref or head changes during /files collection.
    let pullListCalls = 0;
    const mutatedDuring = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-big", maxLines: 1000 },
        params: {
          apiScheme: "http",
          apiAuthority: "127.0.0.1:9999",
          byRepo: { svc: { owner: "acme", name: "svc", base: "main" } },
        },
      },
      fakePowers((req) => {
        if (req.url.includes("/commits/head-big/pulls")) {
          pullListCalls += 1;
          return jsonResp(200, [
            {
              number: 77,
              state: "open",
              head: { sha: "head-big" },
              base: { ref: "main", sha: pullListCalls === 1 ? "base-1" : "base-2" },
            },
          ]);
        }
        if (req.url.includes("/pulls/77/files")) {
          return jsonResp(200, [{ filename: "src/tiny.ts", additions: 5, deletions: 0 }]);
        }
        return jsonResp(404, {});
      }),
    );
    expect(pullListCalls).toBe(2);
    expect(mutatedDuring.ok).toBeNull();
    expect(mutatedDuring.unobservable).toContain("changed during diff collection");

    // Case 3: PR head force-pushed during /files collection.
    let headPushCalls = 0;
    const headPushedDuring = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-big", maxLines: 1000 },
        params: {
          apiScheme: "http",
          apiAuthority: "127.0.0.1:9999",
          byRepo: { svc: { owner: "acme", name: "svc", base: "main" } },
        },
      },
      fakePowers((req) => {
        if (req.url.includes("/commits/head-big/pulls")) {
          headPushCalls += 1;
          return jsonResp(200, [
            {
              number: 77,
              state: "open",
              head: { sha: headPushCalls === 1 ? "head-big" : "head-small-replacement" },
              base: { ref: "main", sha: "base-1" },
            },
          ]);
        }
        if (req.url.includes("/pulls/77/files")) {
          return jsonResp(200, [{ filename: "src/tiny.ts", additions: 5, deletions: 0 }]);
        }
        return jsonResp(404, {});
      }),
    );
    expect(headPushCalls).toBe(2);
    expect(headPushedDuring.ok).toBeNull();
    expect(headPushedDuring.unobservable).toContain("changed during diff collection");
  });

  it("uses plain GET without bearerSecret on loopback http", () => {
    const seenSecrets: (string | undefined)[] = [];
    const powers = fakePowers((req) => {
      seenSecrets.push(req.bearerSecret);
      return jsonResp(200, []);
    });
    const observed = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-none", maxLines: 1000 },
        params: {
          apiScheme: "http",
          apiAuthority: "127.0.0.1:9999",
          byRepo: { svc: { owner: "acme", name: "svc", base: "main" } },
        },
      },
      powers,
    );
    expect(seenSecrets).toEqual([undefined]);
    expect(observed.ok).toBeNull();
    expect(observed.unobservable).toContain("no pull request");
  });
});
