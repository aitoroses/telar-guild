import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import * as p from "../../protocols/index.ts";
import type { TelarSpecV1 } from "../../protocols/index.ts";
import {
  boundedLoop,
  checkGateHappyPath,
  checkGateReleaseSpec,
  invokeTelar,
  nonNegativeInt,
  parseScenarioStoryHeader,
  refusalPreservesState,
  resolvePinnedTelarBin,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const STEP_THEN = "then" as const;
const tagLit = (v: string): { readonly schema: p.TypeSchema } => ({ schema: p.literalSchema(v) });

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

function rawFixture(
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
  const [owner, lead, reviewer] = [p.roleName("owner"), p.roleName("lead"), p.roleName("reviewer")];
  const [open, active, done] = [p.stateName("open"), p.stateName("active"), p.stateName("done")];
  const [cOpen, cDone] = [p.stateName("ordered"), p.stateName("closed")];
  const [ci, dep, rev, cln] = [
    p.checkId("release.ci-green"),
    p.actionId("release.deploy"),
    p.actionId("release.rollback"),
    p.actionId("release.cleanup"),
  ];
  const [noteMsg, specChange, childProto] = [
    p.messageKindName("status-note"),
    p.className("spec-change"),
    p.protocolName("child"),
  ];
  const str = p.stringSchema({ nonEmpty: true });
  const vArgs = { version: p.fieldArg("version") };
  const actIo = { input: p.schemaName("ci-in"), output: p.schemaName("act-out") };
  const vRef = { schema: p.refSchema(p.schemaName("version-str")) };
  return p.defineSpec({
    profile: "m1",
    name: p.specName("full-t2-wire-matrix"),
    governedBy: specChange,
    schemas: {
      "version-str": p.stringSchema({ brand: "ReleaseVersion", nonEmpty: true }),
      "all-types": p.structSchema(
        {
          version: vRef,
          count: {
            schema: p.numberSchema({
              brand: "Count",
              integer: true,
              min: p.finiteNumber(1),
              max: p.finiteNumber(100),
            }),
          },
          flag: { schema: p.booleanSchema({ brand: "Flag" }), optional: true },
          lit: tagLit("v1"),
          mode: { schema: p.enumSchema(["fast", "safe"]) },
          tags: { schema: p.arraySchema(str, { nonEmpty: true }) },
          pendingClass: { schema: str, optional: true },
          prev: { schema: str, optional: true },
          choice: {
            schema: p.unionSchema("_tag", {
              Yes: p.structSchema({ _tag: tagLit("Yes") }),
              No: p.structSchema({ _tag: tagLit("No") }),
            }),
          },
        },
        { validator: p.validatorId("telar.std/brief/1") },
      ),
      "open-only": p.structSchema({ version: vRef }),
      "ci-in": p.structSchema({ version: { schema: str } }),
      "act-out": p.structSchema({ ok: { schema: p.booleanSchema() } }),
      "note-payload": p.structSchema({ text: { schema: str } }),
      "ans-shape": p.unionSchema("_tag", {
        Go: p.structSchema({ _tag: tagLit("Go"), text: { schema: str } }),
        Stop: p.structSchema({ _tag: tagLit("Stop") }),
      }),
    },
    classes: {
      "spec-change": p.classDecl({
        authorizedRoles: [owner],
        delegatedWhenAway: [{ role: lead, forRole: owner }],
        requires: [ci],
      }),
    },
    roles: {
      owner: p.viewPolicy("all"),
      lead: p.viewPolicy("lineage", { includePredecessor: true }),
      reviewer: p.viewPolicy("blind"),
    },
    checks: { "release.ci-green": p.checkDecl(p.schemaName("ci-in")) },
    actions: {
      "release.deploy": {
        ...actIo,
        class: specChange,
        revert: rev,
        release: cln,
        reversible: true,
      },
      "release.rollback": actIo,
      "release.cleanup": actIo,
    },
    messages: {
      "status-note": p.messageDecl({
        payload: p.schemaName("note-payload"),
        template: "Note: {{text}}",
        ack: { kind: "none" },
      }),
    },
    root: p.protocolName("parent"),
    protocols: {
      parent: p.protocolDecl({
        states: [open, active, done],
        start: open,
        final: [done],
        data: p.schemaName("all-types"),
        openData: p.schemaName("open-only"),
        engineManagedFields: {
          pendingClass: { default: "spec-change", allowFromParentEffect: false },
        },
        predecessorField: "prev",
        roleViews: { reviewer: p.viewPolicy("blind") },
        children: [childProto],
        steps: [
          p.stepDecl({
            name: p.stepName("start"),
            from: open,
            to: active,
            needs: [
              {
                kind: "any",
                of: [p.checkNeed(ci, vArgs), { kind: "authorization", class: specChange }],
              },
            ],
            [STEP_THEN]: [
              {
                kind: "record-data",
                mode: "set",
                targetField: "pendingClass",
                value: p.literalArg("spec-change"),
              },
            ],
          }),
          p.stepDecl({
            name: p.stepName("work"),
            from: active,
            to: active,
            needs: [
              {
                kind: "answer",
                roles: [owner],
                shape: p.schemaName("ans-shape"),
                variants: ["Go"],
              },
              {
                kind: "authorization",
                classFromCaseField: "pendingClass",
                allowedClasses: [specChange],
              },
              { kind: "message", messageKind: noteMsg, fromRoles: [lead] },
            ],
            [STEP_THEN]: [
              { kind: "record-data", mode: "append", targetField: "tags", fromAnswerField: "text" },
              {
                kind: "record-data",
                mode: "set",
                targetField: "choice",
                valueMap: { _tag: p.literalArg("Yes") },
              },
              {
                kind: "open-child",
                protocol: childProto,
                forRole: lead,
                seatScopeFromField: "version",
                dataMap: vArgs,
              },
              {
                kind: "emit-message",
                messageKind: noteMsg,
                toRole: reviewer,
                payloadMap: { text: p.answerArg("text") },
              },
              { kind: "call-action", action: dep, args: vArgs },
            ],
            bound: {
              max: p.positiveInt(5),
              byField: { field: "version", values: { fast: p.positiveInt(2) } },
              onLimit: owner,
            },
            optional: true,
          }),
          p.stepDecl({
            name: p.stepName("finish"),
            from: active,
            to: done,
            needs: [
              { kind: "children", protocol: childProto, condition: "ended", allowEmpty: true },
              {
                kind: "children",
                protocol: childProto,
                condition: "state",
                state: cDone,
                allowEmpty: true,
              },
              { kind: "bound-reached", step: p.stepName("work") },
              p.answerNeed([owner], p.schemaName("ans-shape"), ["Stop"]),
            ],
          }),
        ],
      }),
      child: p.protocolDecl({
        states: [cOpen, cDone],
        start: cOpen,
        final: [cDone],
        data: p.schemaName("open-only"),
        steps: [
          p.stepDecl({
            name: p.stepName("close-child"),
            from: cOpen,
            to: cDone,
            needs: [p.checkNeed(ci, vArgs)],
          }),
        ],
      }),
    },
    roster: p.rosterDecl({
      seating: {
        owner: {
          provider: "provider-a",
          model: "model-v1",
          effort: "medium",
          fallback: { provider: "provider-b", model: "model-v2", effort: "low" },
        },
      },
      caps: { "account-a": p.rosterCap(0.8) },
      spendCapUsd: p.positiveNumber(100),
      grants: { files: { readOnly: true } },
    }),
  });
}

describe("pinned telar parity: wire matrix, live runs, and admission vs runtime errors", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("admits every T2 spec and ScenarioBuilder construct via telar check scenario", () => {
    const matrix = storyScenario({
      id: scenarioId("t3/full-wire-matrix"),
      title: "exercises every T2 spec and scenario wire shape",
      stories: [storyId("story-1")],
      origin: { kind: "plugin-config", config: testConfig(), spec: fullWireMatrixSpec() },
    })
      .world({ clockStart: "2026-01-01T00:00:00Z" })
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
      .clock({ advanceMs: nonNegativeInt(500) })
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

  it("verifies roster cap and clock acceptance/rejection edges against pinned telar (F4)", () => {
    const baseSpec = checkGateReleaseSpec();
    const edgeScenario = scenario({
      id: scenarioId("t3/edges-ok"),
      title: "valid roster cap and clock edges",
      spec: {
        ...baseSpec,
        roster: p.rosterDecl({
          seating: baseSpec.roster.seating,
          caps: { lo: p.rosterCap(0.0001), hi: p.rosterCap(1) },
          spendCapUsd: p.positiveNumber(1e-7),
        }),
      },
    })
      .open("$r1", { protocol: "release", data: { version: "1.0.0" } })
      .clock({ advanceMs: nonNegativeInt(0) })
      .clock({ advanceMs: nonNegativeInt(Number.MAX_SAFE_INTEGER) })
      .build();
    withTempScenarios(
      {
        "ok.scenario.json": edgeScenario,
        "cap0.scenario.json": rawFixture({
          spec: { ...baseSpec, roster: { ...baseSpec.roster, caps: { a: 0 } } },
        }),
        "cap2.scenario.json": rawFixture({
          spec: { ...baseSpec, roster: { ...baseSpec.roster, caps: { a: 1.1 } } },
        }),
        "neg.scenario.json": rawFixture({ steps: [{ input: { kind: "clock", advanceMs: -1 } }] }),
        "both.scenario.json": rawFixture({
          steps: [{ input: { kind: "clock", at: "2026-01-01T00:00:00Z", advanceMs: 0 } }],
        }),
      },
      (paths) => {
        expect(
          invokeTelar(bin, ["check", "scenario", paths["ok.scenario.json"] ?? ""]).exitCode,
        ).toBe(0);
        for (const bad of [
          "cap0.scenario.json",
          "cap2.scenario.json",
          "neg.scenario.json",
          "both.scenario.json",
        ]) {
          expect(invokeTelar(bin, ["check", "scenario", paths[bad] ?? ""]).exitCode).not.toBe(0);
        }
      },
    );
  });

  it("runs template scenarios end-to-end with mandatory replay and reports UNSUPPORTED on unconfigured plugin steps", () => {
    const v = { version: "1.0.0" };
    const happy = checkGateHappyPath({
      id: scenarioId("t3/happy-run"),
      title: "happy path",
      spec: checkGateReleaseSpec(),
      protocol: "release",
      openData: v,
      startState: "boarded",
      checks: [
        {
          check: "release.ci-green",
          args: v,
          nextState: "verified",
          advanceMs: nonNegativeInt(5000),
        },
        { check: "release.health-ok", args: v, nextState: "released" },
      ],
    });
    const wrongFinal = checkGateHappyPath({
      id: scenarioId("t3/wrong-final"),
      title: "wrong final state must fail",
      spec: checkGateReleaseSpec(),
      protocol: "release",
      openData: v,
      startState: "boarded",
      checks: [
        { check: "release.ci-green", args: v, nextState: "verified" },
        { check: "release.health-ok", args: v, nextState: "never" },
      ],
    });
    const refusal = refusalPreservesState({
      id: scenarioId("t3/refusal-run"),
      title: "refusal preserves state",
      spec: checkGateReleaseSpec(),
      protocol: "release",
      invalidData: { version: 123 },
      expectedCode: "INVALID_CASE_DATA",
      reasonContains: "version",
      validData: v,
      startState: "boarded",
    });
    const loop = boundedLoop({
      id: scenarioId("t3/bounded-run"),
      title: "bounded",
      maxCycles: 10,
      version: "2.3.4",
    });
    const noPlugin = scenario({
      id: scenarioId("t3/unconfigured-plugin"),
      title: "unconfigured plugin reports UNSUPPORTED",
      spec: checkGateReleaseSpec(),
    })
      .extension({ kind: "guild.config-check" })
      .build();

    withTempScenarios(
      {
        "happy.scenario.json": happy,
        "wrong.scenario.json": wrongFinal,
        "refusal.scenario.json": refusal,
        "loop.scenario.json": loop,
        "no-plugin.scenario.json": noPlugin,
      },
      (paths) => {
        const valid = [
          paths["happy.scenario.json"] ?? "",
          paths["refusal.scenario.json"] ?? "",
          paths["loop.scenario.json"] ?? "",
          paths["no-plugin.scenario.json"] ?? "",
        ];
        expect(invokeTelar(bin, ["check", "scenario", ...valid]).exitCode).toBe(0);
        expect(
          invokeTelar(bin, ["check", "scenario", paths["wrong.scenario.json"] ?? ""]).exitCode,
        ).not.toBe(0);
        const ran = invokeTelar(bin, [
          "scenario",
          "run",
          paths["happy.scenario.json"] ?? "",
          paths["refusal.scenario.json"] ?? "",
          paths["loop.scenario.json"] ?? "",
        ]);
        expect(ran.exitCode, ran.stderr).toBe(0);
        const unsupRun = invokeTelar(bin, [
          "scenario",
          "run",
          paths["no-plugin.scenario.json"] ?? "",
        ]);
        expect(unsupRun.exitCode).toBe(2);
        expect(unsupRun.stderr).toContain("UNSUPPORTED");
      },
    );
  });

  it("splits admission rejections (check scenario) from runtime value admission (scenario run) and rejects unknown StoryId", () => {
    withTempScenarios(
      {
        "bad-state.scenario.json": rawFixture({
          steps: [
            {
              input: { kind: "open", protocol: "release", data: { version: "1.0.0" }, as: "r1" },
              expect: { states: { $r1: "ghost-state" } },
            },
          ],
        }),
        "unbound.scenario.json": rawFixture({
          steps: [{ input: { kind: "cancel", case: "$c9", reason: "nope" } }],
        }),
        "malformed.scenario.json": { format: "wrong/1", id: "t3/bad" },
        "unknown-kind.scenario.json": rawFixture({ steps: [{ input: { kind: "bogus" } }] }),
        "bad-data.scenario.json": rawFixture({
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
    expect(() =>
      parseScenarioStoryHeader({ id: "t3/bad", stories: ["story-999"], config: { team: "x" } }),
    ).toThrow();
  });

  it("refuses inherited Object.prototype keys and lone surrogates in parity with pinned telar (F4)", () => {
    const baseSpec = checkGateReleaseSpec();
    const badToString = { ...baseSpec, toString: "not a schema property" };
    const badConstructor: TelarSpecV1 = Object.defineProperty({ ...baseSpec }, "constructor", {
      value: "not a schema property",
      enumerable: true,
    });
    const badProto: TelarSpecV1 = Object.defineProperty({ ...baseSpec }, "__proto__", {
      value: "not a schema property",
      enumerable: true,
    });
    for (const [key, badSpec] of [
      ["toString", badToString],
      ["constructor", badConstructor],
      ["__proto__", badProto],
    ] as const) {
      expect(() => p.compileSpec(badSpec)).toThrow(new RegExp(`unknown field ${key}`));
      expect(() =>
        scenario({ id: scenarioId("t3/f4-key"), title: "probe", spec: badSpec })
          .open("$r1", { protocol: "release", data: { version: "1" } })
          .build(),
      ).toThrow(new RegExp(`unknown field ${key}`));
    }
    expect(() =>
      scenario({ id: scenarioId("t3/f4-surrogate"), title: "\ud800", spec: baseSpec })
        .open("$r1", { protocol: "release", data: { version: "1" } })
        .build(),
    ).toThrow(p.SchemaValidationError);
    expect(() =>
      scenario({ id: scenarioId("t3/f4-open-val"), title: "probe", spec: baseSpec })
        .open("$r1", { protocol: "release", data: { version: "1", nested: { note: "\ud800" } } })
        .build(),
    ).toThrow(/lone surrogate/);
    expect(() =>
      scenario({ id: scenarioId("t3/f4-open-key"), title: "probe", spec: baseSpec })
        .open("$r1", { protocol: "release", data: { version: "1", nested: { "\udc00": "x" } } })
        .build(),
    ).toThrow(/lone surrogate/);
    withTempScenarios(
      {
        "toString.scenario.json": rawFixture({ spec: badToString }),
        "constructor.scenario.json": rawFixture({ spec: badConstructor }),
        "proto.scenario.json": rawFixture({ spec: badProto }),
        "surrogate.scenario.json": rawFixture({ title: "\ud800" }),
        "nested-surrogate.scenario.json": rawFixture({
          steps: [
            {
              input: {
                kind: "open",
                protocol: "release",
                data: { version: "1.0.0", nested: { note: "\ud800" } },
                as: "r1",
              },
            },
          ],
        }),
        "nested-key-surrogate.scenario.json": rawFixture({
          steps: [
            {
              input: {
                kind: "open",
                protocol: "release",
                data: { version: "1.0.0", nested: { "\udc00": "x" } },
                as: "r1",
              },
            },
          ],
        }),
      },
      (paths) => {
        for (const name of [
          "toString.scenario.json",
          "constructor.scenario.json",
          "proto.scenario.json",
          "surrogate.scenario.json",
          "nested-surrogate.scenario.json",
          "nested-key-surrogate.scenario.json",
        ]) {
          expect(invokeTelar(bin, ["check", "scenario", paths[name] ?? ""]).exitCode).not.toBe(0);
        }
      },
    );
  });
});
