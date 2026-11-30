import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { ackMeasures, defineQuery, withTrail } from "../../queries/index.ts";
import {
  buildAckScenarios,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  type ScenarioStepV1,
} from "../index.ts";
import { REPO_ROOT, telar } from "./telar.ts";

const Entry = Schema.Struct({
  name: Schema.NonEmptyString,
  payload: Schema.Record(Schema.String, Schema.Unknown),
});
const ParitySchema = Schema.Struct({
  valid: Schema.NonEmptyArray(Entry),
  invalid: Schema.NonEmptyArray(Entry),
});
const DraftIdsQuery = defineQuery({
  name: "ack-draft-ids",
  version: 1,
  sql: "SELECT id, kind, case_id, payload FROM facts WHERE kind IN ('message-recorded', 'seat-bound') ORDER BY seq ASC",
  row: Schema.Struct({
    id: Schema.NonEmptyString,
    kind: Schema.NonEmptyString,
    case_id: Schema.NullOr(Schema.NonEmptyString),
    payload: Schema.NonEmptyString,
  }),
});

describe("T9 acks parity and draft --message CLI flow", () => {
  it("matches telar std-ack-parity.json through guild brief-returned acks", () => {
    const file = path.join(
      resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }),
      "examples",
      "std-ack-parity.json",
    );
    const fx = Schema.decodeUnknownSync(ParitySchema)(JSON.parse(readFileSync(file, "utf8")));
    const base = scenario({
      id: scenarioId("t9/std-ack-parity"),
      title: "std-ack-parity against guild brief-returned",
      spec: guildInstallation(testConfig()),
    })
      .open("$c1", {
        protocol: "conversation",
        data: { kind: "subject", title: "Parity", doneWhen: "Done", area: "core", notes: [] },
      })
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .build();

    const steps: ScenarioStepV1[] = [...base.steps];
    const pushCase = (
      idx: number,
      payload: Readonly<Record<string, unknown>>,
      ok: boolean,
      name: string,
    ) => {
      const m = `m${idx}`;
      steps.push(
        {
          note: `[id:emit-${idx}]`,
          input: {
            kind: "message",
            case: "$c1",
            seat: "$cos",
            toRole: "chief-of-staff",
            messageKind: "brief-returned",
            payload: { missing: "Missing context" },
          },
          bind: { [m]: { kind: "message", messageKind: "brief-returned", case: "$c1" } },
        },
        {
          note: `[id:ans-${idx}] ${name}`,
          input: { kind: "answer", case: "$c1", seat: "$cos", message: `$${m}`, payload },
          expect: ok
            ? {
                result: { ok: true },
                trail: { scope: "step", contains: [{ kind: "message-acked", message: `$${m}` }] },
              }
            : { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } },
        },
      );
    };
    let idx = 0;
    for (const c of fx.invalid) pushCase(++idx, c.payload, false, c.name);
    for (const c of fx.valid) pushCase(++idx, c.payload, true, c.name);

    const dir = mkdtempSync(path.join(tmpdir(), "telar-t9-parity-"));
    try {
      const scPath = path.join(dir, "std-ack-parity.scenario.json");
      const parityDoc = { ...base, steps };
      writeFileSync(scPath, JSON.stringify(parityDoc));
      const run = telar(["scenario", "run", scPath]);
      expect(run.exitCode, run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drafts, checks, answers, and replays an ack debt via telar draft --message and exposes explicit step ids", () => {
    const miss = buildAckScenarios().find(
      (item) => item.scenario.id === "guild/story-43-miss-fires-once",
    );
    expect(miss?.scenario.steps.map((s) => s.note ?? "")).toEqual(
      expect.arrayContaining(["[id:clock-miss-1]", "[id:clock-miss-2]", "[id:clock-silence-24h]"]),
    );

    const dir = mkdtempSync(path.join(tmpdir(), "telar-t9-draft-msg-"));
    try {
      const owed = storyScenario({
        id: scenarioId("guild/t9-draft-ack-setup"),
        title: "Emit brief-returned to owe an ack debt",
        stories: [storyId("story-43")],
        origin: { kind: "compiled-from-config", config: testConfig() },
      })
        .world({ clockStart: "2026-01-01T00:00:00Z" })
        .open("$c1", {
          protocol: "conversation",
          data: { kind: "subject", title: "Draft ack", doneWhen: "Done", area: "core", notes: [] },
        })
        .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
        .message(
          {
            case: "$c1",
            seat: "$cos",
            toRole: "chief-of-staff",
            messageKind: "brief-returned",
            payload: { missing: "Missing cost estimate" },
          },
          {
            id: "emit-owed-ack",
            bind: { $m1: { kind: "message", messageKind: "brief-returned", case: "$c1" } },
          },
        )
        .build();

      const scPath = path.join(dir, "owed.scenario.json");
      const trailPath = path.join(dir, "owed.sqlite");
      const draftPath = path.join(dir, "ack.draft.json");
      writeFileSync(scPath, JSON.stringify(owed));
      const run = telar(["scenario", "run", "--trail", trailPath, scPath]);
      expect(run.exitCode, run.stderr).toBe(0);

      const { caseId, seatId, messageId } = withTrail(trailPath, (trail) => {
        let [cId, sId, mId] = ["", "", ""];
        for (const row of DraftIdsQuery.run(trail)) {
          const p: unknown = JSON.parse(row.payload);
          if (typeof p !== "object" || p === null) continue;
          if (row.kind === "seat-bound" && Reflect.get(p, "role") === "chief-of-staff") {
            const id: unknown = Reflect.get(p, "seat_id");
            if (typeof id === "string") sId = id;
          } else if (row.kind === "message-recorded") {
            mId = row.id;
            if (row.case_id !== null) cId = row.case_id;
          }
        }
        return { caseId: cId, seatId: sId, messageId: mId };
      });

      const draft = telar([
        "draft",
        "--trail",
        trailPath,
        "--case",
        caseId,
        "--seat",
        seatId,
        "--message",
        messageId,
        "--out",
        draftPath,
      ]);
      expect(draft.exitCode, draft.stderr).toBe(0);
      const rawDraft: unknown = JSON.parse(readFileSync(draftPath, "utf8"));
      expect(rawDraft).toMatchObject({
        debt: { case: caseId, seat: seatId, message: messageId, shape: "ack" },
      });

      const baseDraft = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
        rawDraft,
      );
      writeFileSync(draftPath, JSON.stringify({ ...baseDraft, answer: { _tag: "Cannot" } }));
      const badCheck = telar(["check", "--trail", trailPath, draftPath]);
      expect(badCheck.exitCode).toBe(1);
      expect(badCheck.stdout).toContain("/reason");

      writeFileSync(draftPath, JSON.stringify({ ...baseDraft, answer: { _tag: "WillDo" } }));
      expect(telar(["check", "--trail", trailPath, draftPath]).exitCode).toBe(0);
      expect(telar(["answer", "--trail", trailPath, draftPath]).exitCode).toBe(0);
      expect(telar(["scenario", "replay", trailPath]).exitCode).toBe(0);
      const dup = telar(["answer", "--trail", trailPath, draftPath]);
      expect(dup.exitCode).toBe(1);
      expect(dup.stderr).toContain("DEBT_NOT_OPEN");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("excludes withheld seats from ackMeasures on the Story 43 withheld trail", () => {
    const withheld = buildAckScenarios().find(
      (i) => i.scenario.id === "guild/story-43-withheld-read-refused",
    );
    expect(withheld).toBeDefined();
    if (withheld === undefined) return;
    const dir = mkdtempSync(path.join(tmpdir(), "telar-t9-withheld-"));
    try {
      const scPath = path.join(dir, "withheld.scenario.json");
      const trailPath = path.join(dir, "withheld.sqlite");
      writeFileSync(scPath, JSON.stringify(withheld.scenario));
      const run = telar(["scenario", "run", "--trail", trailPath, scPath]);
      expect(run.exitCode, run.stderr).toBe(0);
      expect(withTrail(trailPath, (trail) => ackMeasures.run(trail))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
