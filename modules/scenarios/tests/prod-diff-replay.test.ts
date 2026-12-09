import {
  fakeFiles,
  fakeRead,
  type WorldNetworkRequest,
  type WorldNetworkResponse,
  type WorldPowers,
} from "telar/spec";
import { describe, expect, it } from "vitest";
import {
  MAX_PROD_LINES,
  evaluatePrProdSize,
  githubPrProdSizeObserver,
  parseGitattributesGenerated,
} from "../../world/index.ts";
import { RECORDED_2026_12_09_PRS } from "../index.ts";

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

describe("recorded 2026-12-09 PR fixtures replay", () => {
  it("replays the recorded 2026-12-09 PR fixtures (#479, #483, #484, #491 refused; #488 passes) through classifier and observer", () => {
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
    expect(RECORDED_2026_12_09_PRS.map((f) => f.number)).toEqual([479, 483, 484, 488, 491]);

    for (const fixture of RECORDED_2026_12_09_PRS) {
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
