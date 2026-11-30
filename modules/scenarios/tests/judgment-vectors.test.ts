import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { compile, defineClass, fields, installation, protocol, role, step, t } from "telar/spec";
import { stdCompareChecks } from "telar/std";
import { describe, expect, it } from "vitest";
import { canonicalJcs, resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import * as B from "../../protocols/index.ts";
import { invokeTelar, resolvePinnedTelarBin, scenario, scenarioId } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

const ChoiceVectorInput = Schema.Struct({
  question: Schema.String,
  input: Schema.Unknown,
  rationale: Schema.Unknown,
  kind: Schema.Struct({ choice: Schema.Struct({ options: Schema.Array(Schema.String) }) }),
  rungs: Schema.Array(Schema.Struct({ role: Schema.String, label: Schema.String })),
  policy: Schema.Struct({
    evaluator: Schema.String,
    params: Schema.Struct({ thresholds: Schema.Array(Schema.Finite) }),
  }),
});
const VectorsSchema = Schema.Struct({
  vectors: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      input: Schema.Unknown,
      protocolJcs: Schema.String,
      protocolHash: Schema.String,
    }),
  ),
});
const decodeChoice = Schema.decodeUnknownSync(ChoiceVectorInput);
const sha256Hex = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

const PLAIN = Schema.NonEmptyString;
const scorer = (label: string) => ({ role: "scorer", label: B.rungLabel(label) });
const PlainRef = Schema.Struct({ kind: PLAIN, id: PLAIN, title: PLAIN });
const VECTOR_INPUTS: Readonly<Record<string, Schema.Codec<unknown>>> = {
  "choice-struct-3": Schema.Struct({ lines: Schema.Int, title: PLAIN }),
  "choice-string-1": PLAIN,
};

function loadVectors() {
  const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
  const raw: unknown = JSON.parse(
    readFileSync(path.join(designDir, "examples", "std-judgment-vectors.json"), "utf8"),
  );
  return Schema.decodeUnknownSync(VectorsSchema)(raw).vectors;
}

function choiceFromVector(name: string, raw: unknown) {
  const v = decodeChoice(raw);
  const codec = VECTOR_INPUTS[name];
  if (codec === undefined) throw new Error(`no input codec for ${name}`);
  expect(B.lowerEffectSchema(codec), `${name} input`).toEqual(v.input);
  expect(B.lowerEffectSchema(PLAIN), `${name} rationale`).toEqual(v.rationale);
  const [o0, o1, ...oRest] = v.kind.choice.options.map((id) => ({
    id,
    description: B.oneLine(`Answer ${id}`),
  }));
  if (o0 === undefined || o1 === undefined) throw new Error(`${name}: needs two options`);
  const question = B.defineQuestion({
    id: B.questionId(v.question),
    text: B.questionText(`Vector ${name}`),
    input: codec,
    options: [o0, o1, ...oRest],
    requiresEvidence: false,
  });
  const seats = v.rungs.map((r) => ({ role: r.role, label: B.rungLabel(r.label) }));
  const last = seats.at(-1);
  if (last === undefined) throw new Error(`${name}: no rungs`);
  const policy = B.ladder(
    seats.slice(0, -1).map((s, k) => ({ ...s, threshold: v.policy.params.thresholds[k] ?? -1 })),
    last,
  );
  expect(B.policyEvaluation(policy).evaluator).toBe(v.policy.evaluator);
  return {
    question,
    judgment: B.judgmentProtocol(question, policy, {
      rationale: PLAIN,
      typedRef: PlainRef,
      annotated: false,
    }),
  };
}

// Guild pins the open data to its question's id and version, where the std generator takes any
// non-empty string, and generates the judgment's override in the same call. Check the pin, then
// undo exactly both to compare with the std vector.
function stdForm(
  judgment: B.JudgmentProtocol,
  q: { readonly id: string; readonly version: string },
) {
  const generic = { schema: B.stringSchema({ nonEmpty: true }) };
  const keep = <V>(rec: Readonly<Record<string, V>>) =>
    Object.fromEntries(Object.entries(rec).filter(([key]) => !key.startsWith(`${q.id}-override`)));
  const schemas = keep(judgment.schemas);
  for (const key of [`${q.id}-open`, `${q.id}-data`]) {
    const s = schemas[key];
    if (s?.kind !== "struct") throw new Error(`${key} is not a struct`);
    expect(s.fields["question"], key).toEqual({ schema: B.literalSchema(q.id) });
    expect(s.fields["questionVersion"], key).toEqual({ schema: B.literalSchema(q.version) });
    schemas[key] = { ...s, fields: { ...s.fields, question: generic, questionVersion: generic } };
  }
  return {
    ...judgment,
    checks: keep(judgment.checks),
    protocols: keep(judgment.protocols),
    schemas,
  };
}

const compareNumberCompiled = (() => {
  const compareNumber = stdCompareChecks("guild").number;
  const actor = role("judge", { view: "all" });
  const gov = defineClass("ops", { authorized: [actor] });
  const data = fields({ n: t.number() });
  const dummy = protocol("dummy", {
    states: ["open", "done"],
    start: "open",
    final: ["done"],
    data,
    steps: [
      step("check", {
        from: "open",
        to: "done",
        needs: [compareNumber({ left: data.n, op: "eq", right: 0 })],
      }),
    ],
  });
  const compiled = compile(
    installation({
      name: "compare-fragment",
      governedBy: gov,
      roles: [actor],
      classes: [gov],
      root: dummy,
      protocols: [dummy],
      roster: { seating: {}, caps: {} },
    }),
  );
  return {
    schemas: { "compare-number-args": compiled.schemas["compare-number-args"] },
    checks: compiled.checks,
  };
})();

const vectorSpec = (judgment: B.JudgmentProtocol, root: string) =>
  B.compileSpec(
    B.installJudgments(
      {
        format: "telar.spec/1",
        name: B.specName("std-judgment-vectors"),
        governedBy: B.className("ops"),
        schemas:
          compareNumberCompiled.schemas["compare-number-args"] !== undefined
            ? { "compare-number-args": compareNumberCompiled.schemas["compare-number-args"] }
            : {},
        checks: compareNumberCompiled.checks,
        classes: { ops: B.classDecl({ authorizedRoles: [B.roleName("judge")] }) },
        roles: {
          judge: B.viewPolicy("all"),
          scorer: B.viewPolicy("all"),
          screener: B.viewPolicy("all"),
        },
        root: B.protocolName(root),
        protocols: {},
        actions: {},
        messages: {},
        roster: B.rosterDecl({ seating: {}, caps: {} }),
      },
      [judgment],
    ),
  ).spec;

function runTelar(scenarioValue: unknown, run: boolean) {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
  const dir = mkdtempSync(path.join(tmpdir(), "telar-guild-judgment-"));
  try {
    const file = path.join(dir, "judgment.scenario.json");
    writeFileSync(file, JSON.stringify(scenarioValue));
    const check = invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
    const ran = run ? invokeTelar(bin, ["scenario", "run", file], { cwd: REPO_ROOT }) : undefined;
    return { check, ran };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("judgmentProtocol parity with telar's std-judgment-vectors.json", () => {
  const vectors = loadVectors();

  it.each(["choice-struct-3", "choice-string-1"])("equals %s over its four members", (name) => {
    const vec = vectors.find((v) => v.name === name);
    if (vec === undefined) throw new Error(`missing vector ${name}`);
    const { question, judgment } = choiceFromVector(name, vec.input);
    const jcs = canonicalJcs(stdForm(judgment, question));
    expect(jcs).toBe(vec.protocolJcs);
    expect(sha256Hex(jcs)).toBe(vec.protocolHash);
  });

  it("defineScore equals kind-score-3, evaluator id guild.score included", () => {
    const vec = vectors.find((v) => v.name === "kind-score-3");
    if (vec === undefined) throw new Error("missing vector kind-score-3");
    const score = B.defineScore({
      id: B.questionId("score-it"),
      text: B.questionText("How ready is it?"),
      input: PLAIN,
      rungs: [scorer("first"), scorer("second")],
      last: scorer("third"),
      spread: 1,
    });
    const jcs = canonicalJcs(stdForm(B.scoreProtocol(score, { rationale: PLAIN }), score));
    expect(jcs).toBe(vec.protocolJcs);
    expect(sha256Hex(jcs)).toBe(vec.protocolHash);
  });

  const struct3 = vectors.find((v) => v.name === "choice-struct-3");
  if (struct3 === undefined) throw new Error("missing vector choice-struct-3");
  const { question, judgment } = choiceFromVector("choice-struct-3", struct3.input);
  const ladderScenario = (spec: B.TelarSpecV1) =>
    scenario({ id: scenarioId("t7/judgment-vector-run"), title: "ship-it ladder runs", spec })
      .open("$j", {
        protocol: "ship-it",
        data: { ...B.judgmentOpenData(question, { lines: 12, title: "Ship the fix" }) },
      })
      .bindSeat("$cheap", { binding: "all", role: "screener", labels: { rung: "cheap" } })
      .bindSeat("$medium", { binding: "all", role: "judge", labels: { rung: "medium" } })
      .answer(
        {
          case: "$j",
          seat: "$cheap",
          payload: { option: "yes", probability: 0.6, cost: 0.01, rationale: "Unsure" },
        },
        { expect: { states: { $j: "asking-1" } } },
      )
      .answer(
        {
          case: "$j",
          seat: "$medium",
          payload: { option: "no", probability: 0.85, cost: 0.2, rationale: "Too risky" },
        },
        {
          expect: {
            states: { $j: "settled-no" },
            data: { $j: { settled: "no", settledRungIndex: 1 } },
          },
        },
      )
      .build();

  it("admits and runs the generated choice-struct-3 spec in pinned telar", () => {
    const spec = vectorSpec(judgment, "ship-it");
    const { check, ran } = runTelar(ladderScenario(spec), true);
    expect(check.exitCode, check.stderr + check.stdout).toBe(0);
    expect(ran?.exitCode, `${ran?.stderr ?? ""}${ran?.stdout ?? ""}`).toBe(0);
  });

  it("refuses at open data that names another question or an older version of it", () => {
    const older = B.defineQuestion({ ...question, text: B.questionText("Ship this change?") });
    expect(older.version).not.toBe(question.version);
    const input = { lines: 12, title: "Ship the fix" };
    const refused = { expect: { result: { ok: false as const, code: "INVALID_CASE_DATA" } } };
    const value = scenario({
      id: scenarioId("t7/judgment-pins-its-question"),
      title: "ship-it refuses open data of another question or version",
      spec: vectorSpec(judgment, "ship-it"),
    })
      .openUnbound({ protocol: "ship-it", data: { ...B.judgmentOpenData(older, input) } }, refused)
      .openUnbound(
        {
          protocol: "ship-it",
          data: { ...B.judgmentOpenData(question, input), question: "shp-it" },
        },
        refused,
      )
      .open("$j", { protocol: "ship-it", data: { ...B.judgmentOpenData(question, input) } })
      .build();
    const { check, ran } = runTelar(value, true);
    expect(check.exitCode, check.stderr + check.stdout).toBe(0);
    expect(ran?.exitCode, `${ran?.stderr ?? ""}${ran?.stdout ?? ""}`).toBe(0);
  });

  it("opens with only the question's fields when the caller's input carries another", () => {
    const input = { lines: 12, title: "Ship the fix", localNote: "not part of the question" };
    const data = B.judgmentOpenData(question, input);
    expect(data.input).toEqual({ lines: 12, title: "Ship the fix" });
    const value = scenario({
      id: scenarioId("t7/judgment-open-data-is-the-questions"),
      title: "ship-it opens on open data built from a wider input",
      spec: vectorSpec(judgment, "ship-it"),
    })
      .open("$j", { protocol: "ship-it", data: { ...data } })
      .build();
    const { check, ran } = runTelar(value, true);
    expect(check.exitCode, check.stderr + check.stdout).toBe(0);
    expect(ran?.exitCode, `${ran?.stderr ?? ""}${ran?.stdout ?? ""}`).toBe(0);
  });

  it("is refused by telar check scenario when the ladder threshold count is tampered", () => {
    const spec = vectorSpec(judgment, "ship-it");
    const tampered: unknown = JSON.parse(
      JSON.stringify(spec).replaceAll('"thresholds":[0.9,0.8]', '"thresholds":[0.9]'),
    );
    const { check } = runTelar({ ...ladderScenario(spec), spec: tampered }, false);
    expect(check.exitCode).not.toBe(0);
    const out = check.stdout + check.stderr;
    expect(out).toContain("INVALID");
    expect(out).toContain("a 3-rung ladder needs 2 thresholds in params.thresholds");
  });
});
