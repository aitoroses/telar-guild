import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  actionDecl,
  actionId,
  answerArg,
  arraySchema,
  booleanSchema,
  boundDecl,
  checkDecl,
  checkId,
  checkNeed,
  classDecl,
  className,
  defineSpec,
  enumSchema,
  fieldArg,
  finiteNumber,
  literalArg,
  literalSchema,
  messageDecl,
  messageKindName,
  numberSchema,
  positiveInt,
  protocolDecl,
  protocolName,
  refSchema,
  roleName,
  rosterDecl,
  schemaName,
  seatBinding,
  specName,
  stateName,
  stepDecl,
  stepName,
  stringSchema,
  structSchema,
  unionSchema,
  validatorId,
  viewPolicy,
  type TelarSpecV1,
} from "../../protocols/index.ts";
import {
  boundedLoop,
  checkGateHappyPath,
  checkGateReleaseSpec,
  invokeTelar,
  parseScenarioStoryHeader,
  refusalPreservesState,
  resolvePinnedTelarBin,
  scenario,
  scenarioId,
  storyId,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const STEP_THEN = "then" as const;

function withTempScenarios<T>(
  files: Readonly<Record<string, unknown>>,
  run: (paths: Readonly<Record<string, string>>) => T,
): T {
  const dir = mkdtempSync(path.join(tmpdir(), "telar-parity-"));
  try {
    const paths: Record<string, string> = {};
    for (const [name, content] of Object.entries(files)) {
      const fullPath = path.join(dir, name);
      writeFileSync(fullPath, JSON.stringify(content));
      paths[name] = fullPath;
    }
    return run(paths);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function rawScenarioFixture(
  overrides: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return {
    format: "telar.scenario/1",
    id: "t3/raw-negative",
    title: "negative fixture",
    spec: checkGateReleaseSpec(),
    steps: [{ input: { kind: "open", protocol: "release", data: { version: "1.0.0" }, as: "r1" } }],
    ...overrides,
  };
}

function fullWireMatrixSpec(): TelarSpecV1 {
  const [owner, lead, reviewer] = [roleName("owner"), roleName("lead"), roleName("reviewer")];
  const [open, active, done] = [stateName("open"), stateName("active"), stateName("done")];
  const [cOpen, cDone] = [stateName("ordered"), stateName("closed")];
  const ci = checkId("release.ci-green");
  const [dep, rev, cln] = [
    actionId("release.deploy"),
    actionId("release.rollback"),
    actionId("release.cleanup"),
  ];
  const noteMsg = messageKindName("status-note");
  const nonEmptyStr = stringSchema({ nonEmpty: true });
  const actIo = { input: schemaName("ci-in"), output: schemaName("act-out") };
  return defineSpec({
    profile: "m1",
    name: specName("full-t2-wire-matrix"),
    governedBy: className("spec-change"),
    schemas: {
      "version-str": stringSchema({ brand: "ReleaseVersion", nonEmpty: true }),
      "all-types": structSchema(
        {
          version: { schema: refSchema(schemaName("version-str")) },
          count: {
            schema: numberSchema({
              brand: "Count",
              integer: true,
              min: finiteNumber(1),
              max: finiteNumber(100),
            }),
          },
          flag: { schema: booleanSchema({ brand: "Flag" }), optional: true },
          lit: { schema: literalSchema("v1") },
          mode: { schema: enumSchema(["fast", "safe"]) },
          tags: { schema: arraySchema(nonEmptyStr, { nonEmpty: true }) },
          pendingClass: { schema: nonEmptyStr, optional: true },
          prev: { schema: nonEmptyStr, optional: true },
          choice: {
            schema: unionSchema("_tag", {
              Yes: structSchema({ _tag: { schema: literalSchema("Yes") } }),
              No: structSchema({ _tag: { schema: literalSchema("No") } }),
            }),
          },
        },
        { validator: validatorId("telar.std/brief/1") },
      ),
      "open-only": structSchema({ version: { schema: refSchema(schemaName("version-str")) } }),
      "ci-in": structSchema({ version: { schema: nonEmptyStr } }),
      "act-out": structSchema({ ok: { schema: booleanSchema() } }),
      "note-payload": structSchema({ text: { schema: nonEmptyStr } }),
      "ans-shape": unionSchema("_tag", {
        Go: structSchema({ _tag: { schema: literalSchema("Go") }, text: { schema: nonEmptyStr } }),
        Stop: structSchema({ _tag: { schema: literalSchema("Stop") } }),
      }),
    },
    classes: {
      "spec-change": classDecl({
        authorizedRoles: [owner],
        delegatedWhenAway: [{ role: lead, forRole: owner }],
        requires: [ci],
      }),
    },
    roles: {
      owner: viewPolicy("all"),
      lead: viewPolicy("lineage", { includePredecessor: true }),
      reviewer: viewPolicy("blind"),
    },
    checks: { "release.ci-green": checkDecl(schemaName("ci-in")) },
    actions: {
      "release.deploy": actionDecl({
        ...actIo,
        class: className("spec-change"),
        revert: rev,
        release: cln,
        reversible: true,
      }),
      "release.rollback": actionDecl(actIo),
      "release.cleanup": actionDecl(actIo),
    },
    messages: {
      "status-note": messageDecl({
        payload: schemaName("note-payload"),
        template: "Note: {{text}}",
      }),
    },
    root: protocolName("parent"),
    protocols: {
      parent: protocolDecl({
        states: [open, active, done],
        start: open,
        final: [done],
        data: schemaName("all-types"),
        openData: schemaName("open-only"),
        engineManagedFields: {
          pendingClass: { default: "spec-change", allowFromParentEffect: false },
        },
        predecessorField: "prev",
        roleViews: { reviewer: viewPolicy("blind") },
        children: [protocolName("child")],
        steps: [
          stepDecl({
            name: stepName("start"),
            from: open,
            to: active,
            needs: [
              {
                kind: "any",
                of: [
                  checkNeed(ci, { version: fieldArg("version") }),
                  { kind: "authorization", class: className("spec-change") },
                ],
              },
            ],
            [STEP_THEN]: [
              {
                kind: "record-data",
                mode: "set",
                targetField: "pendingClass",
                value: literalArg("spec-change"),
              },
            ],
          }),
          stepDecl({
            name: stepName("work"),
            from: active,
            to: active,
            needs: [
              { kind: "answer", roles: [owner], shape: schemaName("ans-shape"), variants: ["Go"] },
              {
                kind: "authorization",
                classFromCaseField: "pendingClass",
                allowedClasses: [className("spec-change")],
              },
              { kind: "message", messageKind: noteMsg, fromRoles: [lead] },
            ],
            [STEP_THEN]: [
              { kind: "record-data", mode: "append", targetField: "tags", fromAnswerField: "text" },
              {
                kind: "record-data",
                mode: "set",
                targetField: "choice",
                valueMap: { _tag: literalArg("Yes") },
              },
              {
                kind: "open-child",
                protocol: protocolName("child"),
                forRole: lead,
                seatScopeFromField: "version",
                dataMap: { version: fieldArg("version") },
              },
              {
                kind: "emit-message",
                messageKind: noteMsg,
                toRole: reviewer,
                payloadMap: { text: answerArg("text") },
              },
              { kind: "call-action", action: dep, args: { version: fieldArg("version") } },
            ],
            bound: boundDecl({
              max: positiveInt(5),
              byField: { field: "version", values: { fast: positiveInt(2) } },
              onLimit: owner,
            }),
            optional: true,
          }),
          stepDecl({
            name: stepName("finish"),
            from: active,
            to: done,
            needs: [
              {
                kind: "children",
                protocol: protocolName("child"),
                condition: "ended",
                allowEmpty: true,
              },
              {
                kind: "children",
                protocol: protocolName("child"),
                condition: "state",
                state: cDone,
                allowEmpty: true,
              },
              { kind: "bound-reached", step: stepName("work") },
            ],
          }),
        ],
      }),
      child: protocolDecl({
        states: [cOpen, cDone],
        start: cOpen,
        final: [cDone],
        data: schemaName("open-only"),
        steps: [
          stepDecl({
            name: stepName("close-child"),
            from: cOpen,
            to: cDone,
            needs: [checkNeed(ci, { version: fieldArg("version") })],
          }),
        ],
      }),
    },
    roster: rosterDecl({
      seating: {
        owner: seatBinding({
          provider: "provider-a",
          model: "model-v1",
          effort: "medium",
          fallback: { provider: "provider-b", model: "model-v2", effort: "low" },
        }),
      },
      caps: { "account-a": finiteNumber(0.8) },
      spendCapUsd: finiteNumber(100),
      grants: { files: { readOnly: true } },
    }),
  });
}

describe("pinned telar parity: wire matrix, live runs, and admission vs runtime errors", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("admits every T2 spec and ScenarioBuilder construct via telar check scenario", () => {
    const matrix = scenario({
      id: scenarioId("t3/full-wire-matrix"),
      title: "exercises every T2 spec and scenario wire shape",
      stories: [storyId("story-1")],
      spec: fullWireMatrixSpec(),
    })
      .world({ clockStart: "2026-01-01T00:00:00Z" })
      .config({ team: "matrix" })
      .open("$p1", { protocol: "parent", data: { version: "1.0.0" } }, { states: { $p1: "open" } })
      .bindSeat("$s1", { binding: "case", role: "owner", case: "$p1" })
      .bindSeat("$s2", { binding: "scope", role: "lead", scope: "alpha" })
      .bindSeat("$s3", { binding: "all", role: "reviewer" })
      .roleAvailability({ role: "owner", available: false, reason: "away" })
      .answer(
        { case: "$p1", seat: "$s1", payload: { _tag: "Go", text: "ok" } },
        {
          bind: {
            $ch1: { kind: "case", protocol: "child", parent: "$p1" },
            $chSeat: { kind: "seat", role: "lead", case: "$p1" },
          },
          expect: { states: { $ch1: "ordered" } },
        },
      )
      .message({
        case: "$p1",
        seat: "$s2",
        toRole: "owner",
        messageKind: "status-note",
        payload: { text: "hi" },
      })
      .closeSeat("$s3")
      .clock({ advanceMs: 500 })
      .worldEvent({
        kind: "check",
        check: "release.ci-green",
        args: { version: "1.0.0" },
        ok: true,
      })
      .extension({ kind: "guild.config-check", rawConfig: {} })
      .cancel({ case: "$p1", reason: "matrix done" })
      .build();

    withTempScenarios({ "matrix.scenario.json": matrix }, (paths) => {
      const check = invokeTelar(bin, ["check", "scenario", paths["matrix.scenario.json"] ?? ""]);
      expect(check.exitCode, check.stderr).toBe(0);
    });
  });

  it("runs template scenarios end-to-end with mandatory replay and reports UNSUPPORTED on step.bound in T2", () => {
    const happy = checkGateHappyPath({
      id: scenarioId("t3/happy-run"),
      title: "happy path",
      spec: checkGateReleaseSpec(),
      protocol: "release",
      openData: { version: "1.0.0" },
      startState: "boarded",
      checks: [
        {
          check: "release.ci-green",
          args: { version: "1.0.0" },
          nextState: "verified",
          advanceMs: 5000,
        },
        { check: "release.health-ok", args: { version: "1.0.0" }, nextState: "released" },
      ],
      finalState: "released",
    });
    const refusal = refusalPreservesState({
      id: scenarioId("t3/refusal-run"),
      title: "refusal preserves state",
      spec: checkGateReleaseSpec(),
      protocol: "release",
      invalidData: { version: 123 },
      expectedCode: "INVALID_CASE_DATA",
      reasonContains: "version",
      validData: { version: "1.0.0" },
      startState: "boarded",
    });
    const loop = boundedLoop({
      id: scenarioId("t3/bounded-run"),
      title: "bounded",
      maxCycles: 10,
      version: "2.3.4",
    });

    withTempScenarios(
      {
        "happy.scenario.json": happy,
        "refusal.scenario.json": refusal,
        "loop.scenario.json": loop,
      },
      (paths) => {
        const all = Object.values(paths).toSorted();
        expect(invokeTelar(bin, ["check", "scenario", ...all]).exitCode).toBe(0);
        const runnable = [paths["happy.scenario.json"] ?? "", paths["refusal.scenario.json"] ?? ""];
        const ran = invokeTelar(bin, ["scenario", "run", ...runnable]);
        expect(ran.exitCode, ran.stderr).toBe(0);
        const loopRun = invokeTelar(bin, ["scenario", "run", paths["loop.scenario.json"] ?? ""]);
        expect(loopRun.exitCode).toBe(2);
        expect(loopRun.stderr).toContain("UNSUPPORTED");
      },
    );
  });

  it("splits admission rejections (check scenario) from runtime value admission (scenario run) and rejects unknown StoryId", () => {
    withTempScenarios(
      {
        "bad-state.scenario.json": rawScenarioFixture({
          steps: [
            {
              input: { kind: "open", protocol: "release", data: { version: "1.0.0" }, as: "r1" },
              expect: { states: { $r1: "ghost-state" } },
            },
          ],
        }),
        "unbound.scenario.json": rawScenarioFixture({
          steps: [{ input: { kind: "cancel", case: "$c9", reason: "nope" } }],
        }),
        "malformed.scenario.json": { format: "wrong/1", id: "t3/bad" },
        "unknown-kind.scenario.json": rawScenarioFixture({ steps: [{ input: { kind: "bogus" } }] }),
        "bad-data.scenario.json": rawScenarioFixture({
          steps: [
            {
              input: { kind: "open", protocol: "release", data: { version: 123 }, as: "r1" },
              expect: { result: { ok: true } },
            },
          ],
        }),
      },
      (paths) => {
        for (const [file, expectedPath] of [
          ["bad-state.scenario.json", "steps[0].expect.states.$r1"],
          ["unbound.scenario.json", "steps[0].input.case"],
          ["malformed.scenario.json", "format"],
          ["unknown-kind.scenario.json", "steps[0].input"],
        ] as const) {
          const res = invokeTelar(bin, ["check", "scenario", paths[file] ?? ""]);
          expect(res.exitCode).not.toBe(0);
          expect(res.stderr).toContain(expectedPath);
        }
        const badDataPath = paths["bad-data.scenario.json"] ?? "";
        expect(invokeTelar(bin, ["check", "scenario", badDataPath]).exitCode).toBe(0);
        const runRes = invokeTelar(bin, ["scenario", "run", badDataPath]);
        expect(runRes.exitCode).not.toBe(0);
        expect(runRes.stderr).toContain("INVALID_CASE_DATA");
      },
    );
    expect(() => parseScenarioStoryHeader({ id: "t3/bad", stories: ["story-999"] })).toThrow();
  });
});
