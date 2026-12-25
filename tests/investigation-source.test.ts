import { describe, expect, it } from "vitest";
import { analyze, type InvestigationIO } from "../scripts/investigation-analysis.ts";

const garden = { project: "app", ref: "team:s-000003:c-000010:gardener", repo: "api" };
const denied = (): never => {
  throw new Error("Unrelated access");
};
const io = { query: () => [], data: denied, source: denied, interview: denied };
describe("Garden source challenges", () => {
  it("lets Garden select only numbered excerpts on the measured commit", () => {
    const revision = "a".repeat(40);
    const task = {
      ...garden,
      mode: "challenge",
      prompt: "Slow exports",
      source: { revision, files: [] },
    };
    const location = { path: "src/export.ts", line: 42 };
    const requests: string[] = [];
    const inputs: InvestigationIO = {
      ...io,
      catalog(repo, commit, objective) {
        expect([repo, commit, objective]).toEqual(["api", revision, task.prompt]);
        return [{ ...location, label: "function exportRows()" }];
      },
      excerpts(repo, commit, files) {
        requests.push("read");
        expect([repo, commit, files]).toEqual(["api", revision, [location]]);
        return "loop";
      },
      ask(_, evidence) {
        if ("catalog" in evidence) {
          requests.push("choose");
          expect(evidence).toMatchObject({ objective: task.prompt, revision });
          return { picks: [1], path: "ignore.ts" };
        }
        requests.push("report");
        expect(evidence).toMatchObject({
          source: "loop",
          sourceSelection: "Garden selected the excerpts from the catalog before this report.",
        });
        expect(evidence).not.toHaveProperty("catalog");
        expect(JSON.stringify(evidence)).not.toContain("function exportRows()");
        return { summary: "Insufficient evidence", proposal: null };
      },
    };
    expect(analyze(task, inputs)["summary"]).toContain(
      "Garden selected from catalog · src/export.ts:42",
    );
    expect(requests).toEqual(["choose", "read", "report"]);
    for (const picks of [[], [0], [1, 1], [1.1], [2], ["1"], [{ path: "other.ts" }]]) {
      expect(() => analyze(task, { ...inputs, ask: () => ({ picks }) })).toThrow("source");
    }
    expect(() => analyze(task, { ...inputs, catalog: () => [] })).toThrow("source");
    expect(() => analyze({ ...task, prompt: "" }, inputs)).toThrow("source");
    expect(() =>
      analyze(task, {
        ...inputs,
        catalog: () => Array.from({ length: 121 }, () => ({ ...location, label: "export" })),
      }),
    ).toThrow("source");
    expect(() =>
      analyze(task, { ...inputs, catalog: () => [{ ...location, label: "x".repeat(24000) }] }),
    ).toThrow("source");
    expect(requests).toHaveLength(3);
  });

  it("uses the measured revision for a challenge even without a relevant delivery", () => {
    const revision = "a".repeat(40);
    const files = [
      { path: "lib/export.ts", line: 42 },
      { path: ".github/workflows/ci.yml", line: 75 },
      { path: ".config/nextest.toml", line: 23 },
    ];
    const task = {
      ...garden,
      mode: "challenge",
      prompt: "🌱".repeat(1191) + " Budget 5",
      source: { revision, files },
    };
    const inputs: InvestigationIO = {
      ...io,
      catalog: denied,
      data() {
        throw new Error("Unrelated delivery");
      },
      excerpts(repo, commit, excerpts) {
        expect([repo, commit, excerpts]).toEqual(["api", revision, files]);
        return "one query per row";
      },
      ask(_, context) {
        expect(context).toMatchObject({
          revision,
          objective: task.prompt,
          source: "one query per row",
          sourceSelection: "The request specified the locations.",
        });
        expect(context).not.toHaveProperty("leadCorrectionRequests");
        return {
          summary: "One query per row",
          proposal: {
            key: "queries",
            target: "api",
            title: "Batch reads",
            change: "Read a page",
            doneWhen: "One read",
            subtraction: "Remove loop",
            risk: "structural",
            baseline: "Ten",
            signal: "Reads",
            criterion: "One",
            layerShift: "Batch",
            empiricalEvidence: "Loop in export",
          },
        };
      },
    };
    expect(analyze(task, inputs)).toMatchObject({
      summary: "One query per row",
      proposal: { evidence: [{ kind: "commit", id: revision }] },
    });
    expect(() => analyze({ ...task, prompt: task.prompt + "!" }, inputs)).toThrow("1200");
    const { catalog: _catalog, ...legacy } = inputs;
    expect(() => analyze({ ...task, source: { revision, files: [] } }, legacy)).toThrow("source");
    expect(() => analyze(task, { ...inputs, excerpts: () => "" })).toThrow("revision");
    for (const bad of [
      { revision: "HEAD", files },
      { revision },
      { revision, files: [{ path: "../file", line: 1 }] },
      { revision, files: [{ path: ".github/workflows/../file.yml", line: 1 }] },
      { revision, files: [{ path: ".config/other.toml", line: 1 }] },
      { revision, files: [{ path: ".github/workflows/.env", line: 1 }] },
    ])
      expect(() => analyze({ ...task, source: bad }, inputs)).toThrow("source");
  });
});
