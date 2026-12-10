import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  PowerError,
  fakeFiles,
  fakeRead,
  type WorldNetworkRequest,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import { UNMAPPED_LEGACY_REPO } from "../../primitives/index.ts";
import {
  GITHUB_PR_PROD_SIZE_OBSERVER_ID,
  decodeBase64Utf8,
  evaluatePrProdSize,
  githubPrProdSizeObserver,
  isProductionPath,
  parseGitattributesGenerated,
} from "../index.ts";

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

interface Conservative1001Case {
  readonly name: string;
  readonly rootAttrs: string;
  readonly nestedAttrs: Readonly<Record<string, string>>;
  readonly filePath: string;
}

const LINES_1001 = `${Array.from({ length: 1001 }, (_, i) => `export const x${String(i)} = ${String(i)};`).join("\n")}\n`;

function assertConservative1001Parity(c: Conservative1001Case): void {
  const repo = mkdtempSync(path.join(tmpdir(), "guild-gitattributes-threshold-"));
  try {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: repo, env });
    writeFileSync(path.join(repo, ".gitattributes"), c.rootAttrs, "utf8");
    for (const [dir, text] of Object.entries(c.nestedAttrs)) {
      mkdirSync(path.join(repo, dir), { recursive: true });
      writeFileSync(path.join(repo, dir, ".gitattributes"), text, "utf8");
    }
    const full = path.join(repo, c.filePath);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, LINES_1001, "utf8");
    execFileSync("git", ["add", c.filePath], { cwd: repo, env });

    // Verify Git itself counts 1,001 lines with both attribute exclusions.
    const shortstat = execFileSync(
      "git",
      [
        "diff",
        "--cached",
        "--shortstat",
        "--",
        ":(top)",
        ":(top,exclude,attr:linguist-generated)",
        ":(top,exclude,attr:linguist-generated=true)",
      ],
      { cwd: repo, env, encoding: "utf8" },
    ).trim();
    expect(shortstat, c.name).toContain("1001 insertions(+)");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }

  // Classifier must refuse 1,001 lines.
  const patterns = parseGitattributesGenerated(c.rootAttrs);
  const evalRes = evaluatePrProdSize([{ filename: c.filePath, additions: 1001, deletions: 0 }], {
    approvedSize: 1000,
    prNumber: 901,
    generatedPatterns: patterns,
    nestedGitattributes: c.nestedAttrs,
  });
  expect(evalRes.ok, `classifier: ${c.name}`).toBe(false);
  expect(evalRes.prodLines, `classifier: ${c.name}`).toBe(1001);

  // Observer must also refuse 1,001 lines (fetching nested .gitattributes when root matches).
  const observed = githubPrProdSizeObserver.observe(
    {
      check: "result.prod-size",
      args: { repo: "svc", head: "head-901", maxLines: 1000 },
      params: {
        apiScheme: "http",
        apiAuthority: "127.0.0.1:9999",
        byRepo: { svc: { owner: "acme", name: "svc", base: "main" } },
      },
    },
    fakePowers((req) => {
      if (req.url.includes("/commits/head-901/pulls")) {
        return jsonResp(200, [
          {
            number: 901,
            state: "open",
            head: { sha: "head-901" },
            base: { ref: "main", sha: "base-0" },
          },
        ]);
      }
      if (req.url.includes("/pulls/901/files")) {
        return jsonResp(200, [{ filename: c.filePath, additions: 1001, deletions: 0 }]);
      }
      if (req.url.includes("/contents/.gitattributes?ref=head-901")) {
        return jsonResp(200, {
          encoding: "base64",
          content: Buffer.from(c.rootAttrs, "utf8").toString("base64"),
        });
      }
      for (const [dir, text] of Object.entries(c.nestedAttrs)) {
        if (req.url.includes(`/contents/${dir}/.gitattributes?ref=head-901`)) {
          return jsonResp(200, {
            encoding: "base64",
            content: Buffer.from(text, "utf8").toString("base64"),
          });
        }
      }
      return jsonResp(404, {});
    }),
  );
  expect(observed.ok, `observer: ${c.name}`).toBe(false);
  expect(observed.evidence?.readings?.["prodLines"], `observer: ${c.name}`).toBe(1001);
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
      const lines = execFileSync("git", ["check-attr", "linguist-generated", "--", ...probePaths], {
        cwd: repo,
        env,
        encoding: "utf8",
      })
        .trim()
        .split("\n");
      expect(lines).toHaveLength(probePaths.length);
      for (const [i, filePath] of probePaths.entries()) {
        const out = lines[i] ?? "";
        const gitGenerated = out.endsWith(": set") || out.endsWith(": true");
        expect(isProductionPath(filePath, patterns), `${filePath} (${out})`).toBe(!gitGenerated);
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }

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

  it.each<Conservative1001Case>([
    {
      name: "later linguist-generated=manual overrides earlier *.gen.ts mark",
      rootAttrs: "*.gen.ts linguist-generated=true\nsrc/manual.gen.ts linguist-generated=manual\n",
      nestedAttrs: {},
      filePath: "src/manual.gen.ts",
    },
    {
      name: "nested src/.gitattributes unsets root *.gen.ts mark",
      rootAttrs: "*.gen.ts linguist-generated=true\n",
      nestedAttrs: { src: "*.gen.ts -linguist-generated\n" },
      filePath: "src/unset.gen.ts",
    },
    {
      name: "non-segment src/x**/generated.ts does not exclude src/x/deep/generated.ts",
      rootAttrs: "src/x**/generated.ts linguist-generated=true\n",
      nestedAttrs: {},
      filePath: "src/x/deep/generated.ts",
    },
    {
      name: 'quoted octal-escaped override "src/\\146oo.gen.ts" -linguist-generated cancels *.gen.ts',
      rootAttrs: '*.gen.ts linguist-generated\n"src/\\146oo.gen.ts" -linguist-generated\n',
      nestedAttrs: {},
      filePath: "src/foo.gen.ts",
    },
    {
      name: "wildcard src/?.ts does not exclude multibyte UTF-8 path src/é.ts",
      rootAttrs: "src/?.ts linguist-generated=true\n",
      nestedAttrs: {},
      filePath: "src/é.ts",
    },
  ])("refuses 1,001 lines conservatively in parity with Git: $name", (c) => {
    assertConservative1001Parity(c);
  });
});

describe("githubPrProdSizeObserver", () => {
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

  it("always sends github:token over https and returns structured observer-error on auth and rate-limit failures", () => {
    const httpsParams = { byRepo: { svc: { owner: "acme", name: "svc", base: "main" } } };
    const seen: (string | undefined)[] = [];
    const missingAuth = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers((req) => {
        seen.push(req.bearerSecret);
        throw Object.assign(new Error("no GitHub token on host"), { code: "GITHUB_AUTH_MISSING" });
      }),
    );
    expect(seen).toEqual(["github:token"]);
    expect(missingAuth).toEqual({
      ok: false,
      evidence: {
        refs: [{ kind: "observer-error", id: "GITHUB_AUTH_MISSING: no GitHub token on host" }],
      },
    });

    const missingSecret = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers(() => {
        throw new PowerError("SECRET_NOT_FOUND", "missing github:token");
      }),
    );
    expect(missingSecret).toEqual({
      ok: false,
      evidence: {
        refs: [{ kind: "observer-error", id: "SECRET_NOT_FOUND: missing github:token" }],
      },
    });

    const auth401 = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers(() => jsonResp(401, { message: "Bad credentials" })),
    );
    expect(auth401).toEqual({
      ok: false,
      evidence: {
        status: 401,
        refs: [{ kind: "observer-error", id: "GITHUB_AUTH_FAILED: Bad credentials" }],
      },
    });

    const rate403Body = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers(() => jsonResp(403, { message: "API rate limit exceeded" })),
    );
    expect(rate403Body).toEqual({
      ok: false,
      evidence: {
        status: 403,
        refs: [{ kind: "observer-error", id: "GITHUB_RATE_LIMITED: API rate limit exceeded" }],
      },
    });

    const rate403Header = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers(() => ({
        ...jsonResp(403, { message: "Forbidden" }),
        headers: { "X-RateLimit-Remaining": "0" },
      })),
    );
    expect(rate403Header).toEqual({
      ok: false,
      evidence: {
        status: 403,
        refs: [{ kind: "observer-error", id: "GITHUB_RATE_LIMITED: Forbidden" }],
      },
    });

    const rate429 = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: "svc", head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers(() => jsonResp(429, { message: "Too Many Requests" })),
    );
    expect(rate429).toEqual({
      ok: false,
      evidence: {
        status: 429,
        refs: [{ kind: "observer-error", id: "GITHUB_RATE_LIMITED: Too Many Requests" }],
      },
    });

    let unmappedNetworkCalls = 0;
    const unmapped = githubPrProdSizeObserver.observe(
      {
        check: "result.prod-size",
        args: { repo: UNMAPPED_LEGACY_REPO, head: "head-a", maxLines: 1000 },
        params: httpsParams,
      },
      fakePowers(() => {
        unmappedNetworkCalls += 1;
        return jsonResp(200, []);
      }),
    );
    expect(unmappedNetworkCalls).toBe(0);
    expect(unmapped).toEqual({
      ok: false,
      evidence: {
        refs: [
          {
            kind: "observer-error",
            id: "MISSING_REPO_ID: outcome has no configured installation repo id (allowed: svc); reopen or stop the outcome",
          },
        ],
      },
    });
  });
});
