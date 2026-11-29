import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { guildInstallation, validateAgainstPublishedSchema } from "../../protocols/index.ts";
import { ackMeasures, defineQuery, withTrail } from "../../queries/index.ts";
import {
  GENERATED_SCENARIO_PACKS,
  guildPluginArgs,
  invokeTelar,
  resolvePinnedTelarBin,
  runScenarioWithTrail,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  type ScenarioStepV1,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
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
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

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
      spec: guildInstallation(testConfig()).spec,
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
      writeFileSync(scPath, JSON.stringify({ ...base, steps }));
      const run = invokeTelar(bin, ["scenario", "run", ...guildPluginArgs(), "--", scPath], {
        cwd: REPO_ROOT,
      });
      expect(run.exitCode, run.stderr).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("drafts, checks, answers, and replays an ack debt via telar draft --message and exposes explicit step ids", () => {
    const miss = GENERATED_SCENARIO_PACKS.find((p) => p.name === "acks")
      ?.build()
      .find((item) => item.scenario.id === "guild/story-43-miss-fires-once");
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
      const plugin = guildPluginArgs();
      expect(
        invokeTelar(bin, ["scenario", "run", "--trail", trailPath, ...plugin, "--", scPath], {
          cwd: REPO_ROOT,
        }).exitCode,
      ).toBe(0);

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

      const draft = invokeTelar(
        bin,
        [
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
          ...plugin,
        ],
        { cwd: REPO_ROOT },
      );
      expect(draft.exitCode, draft.stderr).toBe(0);
      const rawDraft: unknown = JSON.parse(readFileSync(draftPath, "utf8"));
      validateAgainstPublishedSchema("telar.draft.v1.schema.json", rawDraft, {
        repoRoot: REPO_ROOT,
      });
      expect(rawDraft).toMatchObject({
        debt: { case: caseId, seat: seatId, message: messageId, shape: "ack" },
      });

      const baseDraft = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
        rawDraft,
      );
      writeFileSync(draftPath, JSON.stringify({ ...baseDraft, answer: { _tag: "Cannot" } }));
      const badCheck = invokeTelar(
        bin,
        ["check", "--trail", trailPath, ...plugin, "--", draftPath],
        {
          cwd: REPO_ROOT,
        },
      );
      expect(badCheck.exitCode).toBe(1);
      expect(badCheck.stdout).toContain("/reason");

      writeFileSync(draftPath, JSON.stringify({ ...baseDraft, answer: { _tag: "WillDo" } }));
      expect(
        invokeTelar(bin, ["check", "--trail", trailPath, ...plugin, "--", draftPath], {
          cwd: REPO_ROOT,
        }).exitCode,
      ).toBe(0);
      expect(
        invokeTelar(bin, ["answer", "--trail", trailPath, ...plugin, "--", draftPath], {
          cwd: REPO_ROOT,
        }).exitCode,
      ).toBe(0);
      expect(invokeTelar(bin, ["scenario", "replay", trailPath], { cwd: REPO_ROOT }).exitCode).toBe(
        0,
      );
      const dup = invokeTelar(bin, ["answer", "--trail", trailPath, ...plugin, "--", draftPath], {
        cwd: REPO_ROOT,
      });
      expect(dup.exitCode).toBe(1);
      expect(dup.stderr).toContain("DEBT_NOT_OPEN");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("excludes withheld seats and returns exact ackMeasures rows on Story 44 and withheld trails", () => {
    const items = GENERATED_SCENARIO_PACKS.find((p) => p.name === "acks")?.build() ?? [];
    const s44 = items.find((i) => i.scenario.id === "guild/story-44-ack-measures");
    expect(s44?.queryProofs).toBeDefined();
    if (s44 !== undefined) {
      const rows = runScenarioWithTrail(
        s44.scenario,
        (trail) => {
          for (const proof of s44.queryProofs ?? []) proof.assert(trail);
          return ackMeasures.run(trail);
        },
        { bin },
      );
      expect(rows).toHaveLength(10);
      expect(rows.filter((r) => r.project === "beta" && r.repo === "beta-svc")).toHaveLength(2);
    }

    const rewind = items.find((i) => i.scenario.id === "guild/story-44-clock-rewind-first-read");
    expect(rewind?.queryProofs).toBeDefined();
    if (rewind?.queryProofs !== undefined) {
      runScenarioWithTrail(
        rewind.scenario,
        (trail) => {
          for (const proof of rewind.queryProofs ?? []) proof.assert(trail);
          return undefined;
        },
        { bin },
      );
    }

    const withheld = items.find((i) => i.scenario.id === "guild/story-43-withheld-read-refused");
    expect(withheld).toBeDefined();
    if (withheld === undefined) return;
    const dir = mkdtempSync(path.join(tmpdir(), "telar-t9-withheld-query-"));
    try {
      const scPath = path.join(dir, "withheld.scenario.json");
      const cfgPath = path.join(dir, "withheld.config.json");
      const trailPath = path.join(dir, "withheld.sqlite");
      writeFileSync(scPath, JSON.stringify(withheld.scenario));
      writeFileSync(cfgPath, JSON.stringify(withheld.scenario.config));
      const run = invokeTelar(
        bin,
        [
          "scenario",
          "run",
          "--trail",
          trailPath,
          "--plugin",
          "guild",
          "--exec",
          "node",
          "--arg",
          "scripts/guild-config-plugin.ts",
          "--arg",
          "--config",
          "--arg",
          cfgPath,
          "--",
          scPath,
        ],
        { cwd: REPO_ROOT },
      );
      expect(run.exitCode, run.stderr).toBe(0);
      expect(withTrail(trailPath, (trail) => ackMeasures.run(trail))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
