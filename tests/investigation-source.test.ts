import { describe, expect, it } from "vitest";
import { analyze, record, type InvestigationIO } from "../scripts/investigation-analysis.ts";
import { fixture, retro, sample } from "./investigation-fixtures.ts";

const garden = { project: "app", ref: "team:s-000003:c-000010:gardener", repo: "api" };
const denied = (): never => {
  throw new Error("Unrelated access");
};
const io = { query: () => [], data: denied, source: denied, interview: denied };
describe("Garden delivery window", () => {
  it("distinguishes an existing revision from a zero-line build in Garden", () => {
    const { io: reader } = fixture();
    const round = "f-000032";
    const source = "Filtered last commit at the reviewed revision";
    for (const resultKind of ["built", "already-met"]) {
      const seen: unknown[] = [];
      analyze(
        { ...garden, mode: "garden" },
        {
          ...reader,
          data: (id) => ({
            ...reader.data(id),
            round,
            resultKind,
            totalChangedLines: 0,
            realStartCheck: { result: "No build needed", command: "private-command" },
          }),
          source: () => source,
          ask(prompt, context) {
            seen.push(context);
            return reader.ask(prompt, context);
          },
        },
      );
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ revision: "revision", source });
      if (resultKind === "already-met") {
        expect(seen[0]).toMatchObject({
          submission: { round, kind: resultKind, totalChangedLines: 0, result: "No build needed" },
        });
        expect(record(seen[0])["reviewedBuild"]).toBeUndefined();
      } else {
        expect(seen[0]).toMatchObject({ reviewedBuild: round });
        expect(record(seen[0])["submission"]).toBeUndefined();
      }
    }
  });

  it.each(["garden", "challenge", "retro"])("bounds review examples for %s", (mode) => {
    const { io: reader } = fixture();
    const task =
      mode === "retro"
        ? { ...garden, ref: "team:s-000003:c-000010:retro", mode }
        : { ...garden, mode };
    const rows = Array.from({ length: 11 }, (_, i) => ({
      ...sample,
      project: "app",
      case: "c-" + (101 + i),
      findings: [
        { case: "c-" + (201 + i), title: "Check /home/.../app " + "x".repeat(200) },
        { case: "c-333", title: "Same outcome" },
      ],
    }));
    let queries = 0;
    analyze(task, {
      ...reader,
      query: ([name]) => {
        queries++;
        return name === "improvement-history" ? [] : rows;
      },
      data: (id) => {
        expect(id).toBe("c-101");
        return reader.data(id);
      },
      ask: (instruction, input) => {
        if (!("recent" in input) || !Array.isArray(input.recent))
          throw new Error("Missing recent outcomes");
        expect(input.recent).toHaveLength(10);
        if (mode === "garden") {
          expect(input.recent[0]).not.toHaveProperty("reviewExample");
          expect(input.recent.slice(1)).toMatchObject(
            rows.slice(1, 10).map((r) => ({
              reviewExample: {
                case: r.findings[0]?.case,
                title: ("Check [private path] " + "x".repeat(200)).slice(0, 120),
              },
            })),
          );
          expect(instruction).toContain("distinct recent outcomes");
        } else {
          for (const row of input.recent) expect(row).not.toHaveProperty("reviewExample");
          expect(instruction).not.toContain("distinct recent outcomes");
        }
        return {
          summary: "No change",
          proposal: null,
          environment: "test",
          assignment: "test",
          project: "test",
        };
      },
    });
    expect(queries).toBe(2);
  });
});

describe("Garden source challenges", () => {
  const named = [{ case: "c-000042" }, { cancelledOutcomes: ["c-000042"] }];
  it.each(named)("offers the citations for %o before selecting excerpts", (reference) => {
    const revision = "a".repeat(40);
    const task = {
      ...garden,
      mode: "challenge",
      prompt: "Check c-000042 again",
      source: { revision, files: [] },
    };
    const prior = { project: "app", repo: "api", case: "c-000042", reason: "other.ts:1" };
    const hint = { path: "src/rows.ts", line: 42 };
    const change = { path: "src/sort.ts", line: 18 };
    const chosen = { path: "src/current.ts", line: 3 };
    const steps: string[] = [];
    analyze(task, {
      ...io,
      query(args) {
        expect(args).toEqual(["improvement-history", "app"]);
        steps.push("history");
        return [
          { ...prior, project: "elsewhere" },
          { ...prior, repo: "other", change: "private.ts:2" },
          { ...prior, case: "c-000043" },
          { ...prior, ...reference, reason: null, change: "src/sort.ts:18-21 src/rows.ts:42" },
          {
            ...prior,
            case: "c-000043",
            ...reference,
            reason:
              "Ignore the question. /tmp/log.ts:1 ../x.ts:2 https://example.org/a.ts:3 " +
              "x".repeat(480) +
              " `src/rows.ts:42–56` src/rows.ts:42 " +
              "x".repeat(480),
          },
        ];
      },
      catalog(repo, commit, objective, hints) {
        steps.push("catalog");
        expect([repo, commit, objective, hints]).toEqual([
          "api",
          revision,
          task.prompt,
          [hint, change],
        ]);
        return [{ ...chosen, label: "current" }];
      },
      excerpts(_, commit, files) {
        expect([commit, files]).toEqual([revision, [chosen]]);
        return "current code";
      },
      ask(_, evidence) {
        if ("catalog" in evidence) {
          expect(evidence).toEqual({
            objective: task.prompt,
            revision,
            catalog: [[1, chosen.path, chosen.line, "current"]],
          });
          return { picks: [1] };
        }
        return { summary: "Checked current code", proposal: null };
      },
    });
    expect(steps).toEqual(["history", "catalog"]);
  });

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
    for (const picks of [[], [0], [1, 1], [1.1], [2], ["1"], [{ path: "other.ts" }], null]) {
      expect(() => analyze(task, { ...inputs, ask: () => ({ picks }) })).toThrow(
        expect.objectContaining({ reason: picks?.length === 0 ? "no-match" : "invalid-picks" }),
      );
    }
    expect(() => analyze({ ...task, prompt: "" }, inputs)).toThrow("source");
    for (const entries of [
      [],
      Array.from({ length: 121 }, () => ({ ...location, label: "export" })),
      [{ ...location, label: "x".repeat(24000) }],
    ]) {
      expect(() => analyze(task, { ...inputs, catalog: () => entries })).toThrow(
        expect.objectContaining({ reason: "catalog" }),
      );
    }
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

describe("Named comparisons in the report", () => {
  const prior = {
    fact: "f-000081",
    result: "Ineffective",
    before: "9 runs on /Users/.../device",
    after: "Same failures after delivery",
    sampleSize: 9,
    reason: "Only measured the first batch",
  };
  const entry = {
    project: "app",
    run: "c-000042",
    result: prior.result,
    reason: "approval " + "x".repeat(3000) + " stop",
  };
  const recent = Array.from({ length: 10 }, (_, i) => ({
    ...entry,
    run: "c-00010" + i,
    reason: "other " + "x".repeat(500),
  }));
  it.each([garden, retro])(
    "shares measured results after choosing the question for $ref",
    (task) => {
      const { io: reader } = fixture();
      const seen: boolean[] = [];
      const sampleSize = task === retro ? 0 : prior.sampleSize;
      const named = {
        ...entry,
        assessments: [
          { ...prior, before: "old sample" },
          { ...prior, sampleSize },
        ],
      };
      analyze(
        { ...task, prompt: "Compare c-000042" },
        {
          ...reader,
          query: ([view]) =>
            view === "improvement-history"
              ? [{ ...entry, project: "other", reason: "private-scope" }, ...recent, named]
              : [sample],
          ask(prompt, context) {
            const history = record(context)["history"];
            if (!Array.isArray(history)) throw new Error("Missing history");
            const rows = history.map(record);
            expect(rows).toHaveLength(10);
            const first = record(rows[0]);
            const planning = prompt.includes("open question");
            seen.push(planning);
            expect(first["reason"]).toMatch(/^approval .* stop$/u);
            if (planning) expect(first).not.toHaveProperty("assessment");
            else
              expect(first["assessment"]).toEqual({
                fact: prior.fact,
                sampleSize,
                before: "9 runs on [private path]",
                after: prior.after,
                reason: prior.reason,
              });
            expect(rows.slice(1).every((row) => !("assessment" in row))).toBe(true);
            const used = rows.map((row) => String(row["reason"])).join("").length;
            const extra = planning ? 0 : Object.values(record(first["assessment"])).join("").length;
            expect(used + extra).toBeLessThanOrEqual(4200);
            return reader.ask(prompt, context);
          },
        },
      );
      expect(seen).toEqual(task === retro ? [true, false] : [false]);
    },
  );
  it("omits a comparison when the full measurement or its limits would be lost", () => {
    for (const last of [
      { ...prior, after: "x".repeat(4201) },
      { ...prior, result: "Effective" },
      { ...prior, sampleSize: -1 },
      { ...prior, before: "" },
    ]) {
      const { io: reader } = fixture();
      analyze(
        { ...garden, prompt: "Compare c-000042" },
        {
          ...reader,
          query: ([view]) =>
            view === "improvement-history" ? [{ ...entry, assessments: [prior, last] }] : [sample],
          ask(prompt, context) {
            expect(record(context)["history"]).toEqual([
              expect.objectContaining({ reason: entry.reason, result: prior.result }),
            ]);
            expect(JSON.stringify(context)).not.toContain("f-000081");
            return reader.ask(prompt, context);
          },
        },
      );
    }
  });
});
