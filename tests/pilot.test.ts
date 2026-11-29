import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { afterAll, describe, expect, it } from "vitest";
import { admitGuildConfigFile } from "../modules/config/index.ts";
import { guildInstallation } from "../modules/protocols/index.ts";
import { defineQuery, withTrail } from "../modules/queries/index.ts";
import {
  PILOT_CONFIG_PATH,
  invokeTelar,
  resolvePinnedTelarBin,
  scenarioId,
  storyId,
  storyScenario,
  telarRunArgs,
} from "../modules/scenarios/index.ts";
import { GUILD_SKILL, seatKit, writeSeatKit } from "../scripts/pilot/seat.ts";
import { PILOT_DESIGN } from "./pilot-world.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const dir = mkdtempSync(path.join(tmpdir(), "guild-pilot-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const run = (cmd: string, args: readonly string[]) =>
  spawnSync(cmd, [...args], { cwd: REPO_ROOT, encoding: "utf8" });

const Facts = defineQuery({
  name: "pilot-facts",
  version: 1,
  sql: "SELECT kind, payload FROM facts ORDER BY seq ASC",
  row: Schema.Struct({ kind: Schema.NonEmptyString, payload: Schema.NonEmptyString }),
});
const Payload = Schema.fromJsonString(
  Schema.Struct({
    case_id: Schema.optionalKey(Schema.String),
    seat_id: Schema.optionalKey(Schema.String),
    to: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
    step: Schema.optionalKey(Schema.String),
  }),
);
const facts = (trail: string) =>
  withTrail(trail, (db) =>
    Facts.run(db).map((r) => ({ kind: r.kind, ...Schema.decodeUnknownSync(Payload)(r.payload) })),
  );

const FINDING = {
  title: "Boundary leaks into caller",
  detail: "Direct field access bypasses the module index helper",
  evidence: [],
} as const;

const JsonRecord = Schema.Record(Schema.String, Schema.Unknown);
const readJsonRecord = (file: string) =>
  Schema.decodeUnknownSync(JsonRecord)(JSON.parse(readFileSync(file, "utf8")));

const ShownSchema = Schema.fromJsonString(
  Schema.Struct({
    cases: Schema.Array(Schema.Struct({ id: Schema.String })),
    debts: Schema.Array(
      Schema.Struct({
        case: Schema.String,
        shape: Schema.String,
        variants: Schema.NullOr(Schema.Array(Schema.String)),
      }),
    ),
    messages: Schema.Array(
      Schema.Struct({
        message: Schema.String,
        delivery: Schema.String,
        read: Schema.Boolean,
      }),
    ),
  }),
);

function runScenarioTrail(
  bin: ReturnType<typeof resolvePinnedTelarBin>,
  name: string,
  scenario: ReturnType<ReturnType<typeof storyScenario>["build"]>,
): string {
  const trail = path.join(dir, `${name}.sqlite`);
  const scenarioPath = path.join(dir, `${name}.scenario.json`);
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  const { runArgs } = telarRunArgs(scenario, dir);
  const ran = invokeTelar(bin, ["scenario", "run", "--trail", trail, ...runArgs, scenarioPath]);
  expect(ran.exitCode, ran.stderr).toBe(0);
  return trail;
}

function makeLeadKit(seatDir: string, trail: string, seat: string, caseId: string) {
  const kit = seatKit({ trail, seat, config: PILOT_CONFIG_PATH });
  return writeSeatKit(seatDir, kit, {
    role: "lead",
    case: caseId,
    title: "T",
    doneWhen: "D",
    subtraction: "Delete the old helper",
    repo: "telar",
    environment: "/work/telar",
    head: "main",
    digest: "d0",
  });
}

describe("guild spec", () => {
  it("prints the canonical installation compiled from the admitted pilot config", () => {
    const out = run(process.execPath, ["scripts/guild.ts", "spec", "--config", PILOT_CONFIG_PATH]);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe(
      `${guildInstallation(admitGuildConfigFile(PILOT_CONFIG_PATH)).canonical}\n`,
    );
  });

  it("refuses a config that admitGuildConfig refuses, naming the field", () => {
    const bad = path.join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ format: "telar-guild.config/1", pilot: true }));
    const out = run(process.execPath, ["scripts/guild.ts", "spec", "--config", bad]);
    expect(out.status).toBe(1);
    expect(out.stderr).toContain('pilot: Unknown top-level configuration field "pilot"');
  });
});

describe("seat kit", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it(
    "pays the lead's go debt in one seat answer, after a mistyped tag returns field problems and draft files are refused",
    { timeout: 30_000 },
    () => {
      const setup = storyScenario({
        id: scenarioId("guild/pilot-seat-kit-setup"),
        title: "Pilot order opened with its lead seated",
        stories: [storyId("story-41")],
        origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
      })
        .world({ clockStart: "2026-11-29T00:00:00Z" })
        .open("$o1", {
          protocol: "outcome",
          scope: "telar",
          data: {
            project: "telar",
            title: "T",
            doneWhen: "D",
            subtraction: "Delete the old helper",
          },
        })
        .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
        .bindSeat("$builder", { binding: "scope", role: "builder", scope: "telar" })
        .answer(
          { case: "$o1", seat: "$builder", payload: PILOT_DESIGN },
          {
            bind: {
              $design: {
                kind: "case",
                protocol: "reading",
                parent: "$o1",
                forRole: "architect",
                index: -1,
              },
            },
          },
        )
        .bindSeat("$architect", { binding: "case", role: "architect", case: "$design" })
        .answer({ case: "$design", seat: "$architect", payload: { _tag: "Ready", findings: [] } })
        .build();
      const trail = runScenarioTrail(bin, "go-setup", setup);
      const before = facts(trail);
      const caseId = before.find((f) => f.kind === "case-opened")?.case_id ?? "";
      const [leadSeat = "", builderSeat = ""] = before
        .filter((f) => f.kind === "seat-bound")
        .map((f) => f.seat_id ?? "");

      const leadDir = path.join(dir, "lead");
      const { command } = makeLeadKit(leadDir, trail, leadSeat, caseId);
      expect(Object.hasOwn(readJsonRecord(path.join(leadDir, "seat.json")), "telar")).toBe(false);

      const mistyped = run(command, ["answer", "--case", caseId, "--json", '{"_tag":"GO"}']);
      expect(mistyped.status).not.toBe(0);
      expect(JSON.parse(mistyped.stdout)).toMatchObject({
        ok: false,
        fields: [{ path: "/_tag", code: "wrong-variant" }],
      });
      expect(mistyped.stdout).toContain("one of: Go, LeadEscalation");
      expect(facts(trail)).toHaveLength(before.length);

      const forged = path.join(dir, "forged.draft.json");
      writeFileSync(
        forged,
        JSON.stringify({ debt: { seat: builderSeat }, answer: { _tag: "Go" } }),
      );
      const refused = run(command, ["check", forged]);
      expect(refused.status).toBe(2);
      expect(refused.stderr).toContain(`draft for seat ${builderSeat}, not ${leadSeat}`);
      const fileForm = run(command, ["answer", forged]);
      expect(fileForm.status).toBe(2);
      expect(fileForm.stderr).toContain("usage: seat show");
      expect(facts(trail)).toHaveLength(before.length);

      const answered = run(command, ["answer", "--case", caseId, "--json", '{"_tag":"Go"}']);
      expect(answered.status, answered.stderr).toBe(0);
      expect(answered.stdout).toContain("ANSWER_RECORDED");
      expect(facts(trail).length).toBeGreaterThan(before.length);
    },
  );

  it(
    "answering a bounded step at its limit records bound-limit-reached and show then lists the remedy step",
    { timeout: 30_000 },
    () => {
      const base = storyScenario({
        id: scenarioId("guild/pilot-seat-bound-limit"),
        title: "Outcome reaches design reopen limit and opens LoopEscalation on third reopen",
        stories: [storyId("story-15")],
        origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
      })
        .world({ clockStart: "2026-11-29T00:00:00Z" })
        .open("$o1", {
          protocol: "outcome",
          scope: "telar",
          data: {
            project: "telar",
            title: "T",
            doneWhen: "D",
            subtraction: "Delete the old helper",
          },
        })
        .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
        .bindSeat("$builder", { binding: "scope", role: "builder", scope: "telar" });
      const round = (b: typeof base, prefix: string, reopen: boolean) =>
        b.withScope(
          prefix,
          { cases: { $c: "$o1" }, seats: { $l: "$lead", $b: "$builder" } },
          (s) => {
            const rev = s
              .answer(
                { case: "$c", seat: "$b", payload: PILOT_DESIGN },
                {
                  bind: {
                    $dr: {
                      kind: "case",
                      protocol: "reading",
                      parent: "$c",
                      forRole: "architect",
                      index: -1,
                    },
                  },
                },
              )
              .bindSeat("$a", { binding: "case", role: "architect", case: "$dr" })
              .answer({
                case: "$dr",
                seat: "$a",
                payload: { _tag: "Reopen", findings: [FINDING] },
              });
            return reopen
              ? rev.answer({
                  case: "$c",
                  seat: "$l",
                  payload: { _tag: "Reopen", findings: [FINDING] },
                })
              : rev;
          },
        );
      const trail = runScenarioTrail(
        bin,
        "bound-limit",
        round(round(round(base, "r1", true), "r2", true), "r3", false).build(),
      );
      const before = facts(trail);
      const caseId = before.find((f) => f.kind === "case-opened")?.case_id ?? "";
      const leadSeat = before.find((f) => f.kind === "seat-bound")?.seat_id ?? "";
      const { command } = makeLeadKit(path.join(dir, "bound-lead"), trail, leadSeat, caseId);

      const beforeShow = run(command, ["show"]);
      expect(beforeShow.status, beforeShow.stderr).toBe(0);
      const beforeVariants =
        Schema.decodeUnknownSync(ShownSchema)(beforeShow.stdout).debts.find(
          (d) => d.case === caseId,
        )?.variants ?? [];
      expect(beforeVariants).toContain("Reopen");
      expect(beforeVariants).not.toContain("LoopEscalation");

      const hit = run(command, [
        "answer",
        "--case",
        caseId,
        "--json",
        JSON.stringify({ _tag: "Reopen", findings: [FINDING] }),
      ]);
      expect(hit.status).not.toBe(0);
      expect(hit.stderr).toContain("BOUND_REACHED");
      expect(
        facts(trail).filter(
          (f) => f.kind === "bound-limit-reached" && f.step === "design-reopened",
        ),
      ).toHaveLength(1);

      const afterShow = run(command, ["show"]);
      expect(afterShow.status, afterShow.stderr).toBe(0);
      const afterVariants =
        Schema.decodeUnknownSync(ShownSchema)(afterShow.stdout).debts.find((d) => d.case === caseId)
          ?.variants ?? [];
      expect(afterVariants).toContain("LoopEscalation");
      expect(afterVariants).not.toContain("Reopen");

      const escalated = run(command, [
        "answer",
        "--case",
        caseId,
        "--json",
        JSON.stringify({
          _tag: "LoopEscalation",
          question: "Three design rounds did not converge",
        }),
      ]);
      expect(escalated.status, escalated.stderr).toBe(0);
      expect(escalated.stdout).toContain("ANSWER_RECORDED");

      const replay = invokeTelar(bin, ["scenario", "replay", trail]);
      expect(replay.stdout, replay.stderr).toMatch(/^REPLAY_OK/);
    },
  );

  it(
    "ignores a stale telar binary path in an existing seat.json and resolves the pinned binary",
    { timeout: 30_000 },
    () => {
      const setup = storyScenario({
        id: scenarioId("guild/pilot-seat-legacy-kit"),
        title: "Existing seat kit ignores stale binary path",
        stories: [storyId("story-41")],
        origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
      })
        .world({ clockStart: "2026-11-29T00:00:00Z" })
        .open("$o1", {
          protocol: "outcome",
          scope: "telar",
          data: {
            project: "telar",
            title: "T",
            doneWhen: "D",
            subtraction: "Delete the old helper",
          },
        })
        .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
        .build();
      const trail = runScenarioTrail(bin, "legacy-kit", setup);
      const before = facts(trail);
      const caseId = before.find((f) => f.kind === "case-opened")?.case_id ?? "";
      const leadSeat = before.find((f) => f.kind === "seat-bound")?.seat_id ?? "";
      const seatDir = path.join(dir, "legacy-lead");
      const { command } = makeLeadKit(seatDir, trail, leadSeat, caseId);
      const kitPath = path.join(seatDir, "seat.json");
      const stored = Schema.decodeUnknownSync(JsonRecord)(
        JSON.parse(readFileSync(kitPath, "utf8")),
      );
      expect(Object.hasOwn(stored, "telar")).toBe(false);
      writeFileSync(
        kitPath,
        `${JSON.stringify({ ...stored, telar: "/nonexistent/old-pin/target/guild/telar" }, null, 2)}\n`,
      );

      const shown = run(command, ["show"]);
      expect(shown.status, shown.stderr).toBe(0);
      const parsed = Schema.decodeUnknownSync(ShownSchema)(shown.stdout);
      expect(parsed.cases.some((c) => c.id === caseId)).toBe(true);
    },
  );

  it("writes a brief that points at the guild skill and names no role-* skill", () => {
    const kit = seatKit({ trail: "/w/trail.sqlite", seat: "s1", config: "/c.json" });
    const reviewerDir = path.join(dir, "reviewer");
    const written = writeSeatKit(reviewerDir, kit, {
      role: "reviewer",
      case: "c9",
      title: "Core tests use MemoryTrailStore",
      doneWhen: "No TestStore left",
      subtraction: "Delete TestStore",
      repo: "telar",
      environment: "/w/read",
      head: "abc123",
      digest: "d0",
    });
    expect(Object.hasOwn(readJsonRecord(path.join(reviewerDir, "seat.json")), "telar")).toBe(false);
    const brief = readFileSync(written.brief, "utf8");
    expect(existsSync(GUILD_SKILL)).toBe(true);
    expect(brief.split("\n")[0]).toBe(`Load the guild skill at ${GUILD_SKILL} and follow it.`);
    expect(brief).toContain("- Work from: abc123");
    expect(brief).toContain(`Run \`${written.command} show\` now and after every nudge.`);
    expect(brief).not.toMatch(/\{\{|role-|Chief of staff thread/);
    const skill = readFileSync(GUILD_SKILL, "utf8");
    expect(skill).not.toMatch(/other than the chief of staff|Ask the chief of staff instead/);
  });

  it(
    "runs every seat command the guild skill lists, on the seat's own trail, and show records reads",
    { timeout: 30_000 },
    () => {
      const opened = storyScenario({
        id: scenarioId("guild/pilot-seat-skill-commands"),
        title: "Every seat command in the guild skill succeeds against the pinned binary",
        stories: [storyId("story-41")],
        origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
      })
        .world({ clockStart: "2026-11-29T00:00:00Z" })
        .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
        .bindSeat("$builder", { binding: "scope", role: "builder", scope: "telar" })
        .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
        .open("$o1", {
          protocol: "outcome",
          scope: "telar",
          data: { project: "telar", title: "s1", doneWhen: "D", subtraction: "Delete helper" },
        })
        .open("$o2", {
          protocol: "outcome",
          scope: "telar",
          data: { project: "telar", title: "s2", doneWhen: "D", subtraction: "Delete helper" },
        })
        .open("$o3", {
          protocol: "outcome",
          scope: "telar",
          data: { project: "telar", title: "s3", doneWhen: "D", subtraction: "Delete helper" },
        });
      const shape = (b: typeof opened, key: "$o1" | "$o2" | "$o3", prefix: string) =>
        b.withScope(prefix, { cases: { $c: key }, seats: { $b: "$builder" } }, (s) =>
          s
            .answer(
              { case: "$c", seat: "$b", payload: PILOT_DESIGN },
              {
                bind: {
                  $dr: {
                    kind: "case",
                    protocol: "reading",
                    parent: "$c",
                    forRole: "architect",
                    index: -1,
                  },
                },
              },
            )
            .bindSeat("$a", { binding: "case", role: "architect", case: "$dr" })
            .answer({ case: "$dr", seat: "$a", payload: { _tag: "Ready", findings: [] } }),
        );
      const withOutcomes = shape(shape(shape(opened, "$o1", "s1"), "$o2", "s2"), "$o3", "s3")
        .message(
          {
            case: "$o1",
            seat: "$cos",
            toRole: "lead",
            messageKind: "brief-returned",
            payload: { missing: "First unread note" },
          },
          { bind: { $m1: { kind: "message", messageKind: "brief-returned", case: "$o1" } } },
        )
        .message(
          {
            case: "$o1",
            seat: "$cos",
            toRole: "lead",
            messageKind: "brief-returned",
            payload: { missing: "Already read note" },
          },
          { bind: { $m2: { kind: "message", messageKind: "brief-returned", case: "$o1" } } },
        )
        .read({ seat: "$lead", message: "$m2" })
        .build();
      const trail = runScenarioTrail(bin, "skill", withOutcomes);
      const initial = facts(trail);
      const [o1 = "", o2 = "", o3 = ""] = initial
        .filter((f) => f.kind === "case-opened")
        .map((f) => f.case_id ?? "")
        .slice(0, 3);
      const leadSeat = initial.find((f) => f.kind === "seat-bound")?.seat_id ?? "";
      const delivered = initial
        .filter((f) => f.kind === "message-delivered")
        .map((f) => f.message ?? "");
      const alreadyRead = initial.find((f) => f.kind === "message-read")?.message ?? "";
      const unreadMessage = delivered.find((m) => m !== alreadyRead) ?? "";
      const { command } = makeLeadKit(path.join(dir, "skill"), trail, leadSeat, o1);

      const file = path.join(dir, "skill.draft.json");
      const payloadFile = path.join(dir, "skill.payload.json");
      writeFileSync(payloadFile, '{"_tag":"Go"}');
      const blocks = [...readFileSync(GUILD_SKILL, "utf8").matchAll(/```sh\n\s*(.+)\n\s*```/g)];
      const commands = blocks.map((m) => (m[1] ?? "").trim());
      expect(commands).toHaveLength(7);
      for (const line of commands) {
        expect(line.startsWith("seat ")).toBe(true);
        const targetCase = line.includes("<payload-file>")
          ? o2
          : line.startsWith("seat draft")
            ? o3
            : o1;
        const payload = line.includes("--message") ? '{"_tag":"WillDo"}' : '{"_tag":"Go"}';
        const shell = line
          .replace(/^seat /, `'${command}' `)
          .replaceAll("<payload>", payload)
          .replaceAll("<payload-file>", payloadFile)
          .replaceAll("<file>", file)
          .replaceAll("<case>", targetCase)
          .replaceAll("<message>", unreadMessage)
          .replaceAll("<variant>", "Go");
        const out = run("/bin/sh", ["-c", shell]);
        expect(out.status, `${line}: ${out.stdout}${out.stderr}`).toBe(0);
      }
      const reads = facts(trail)
        .filter((f) => f.kind === "message-read")
        .map((f) => f.message);
      expect(reads).toEqual([alreadyRead, unreadMessage]);
      const replay = invokeTelar(bin, ["scenario", "replay", trail]);
      expect(replay.stdout, replay.stderr).toMatch(/^REPLAY_OK/);
    },
  );

  it("records no read when seat show cannot write what it shows", { timeout: 30_000 }, () => {
    const setup = storyScenario({
      id: scenarioId("guild/pilot-seat-blind-show"),
      title: "Unwritable stdout records no read",
      stories: [storyId("story-41")],
      origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
    })
      .world({ clockStart: "2026-11-29T00:00:00Z" })
      .open("$o1", {
        protocol: "outcome",
        scope: "telar",
        data: { project: "telar", title: "T", doneWhen: "D", subtraction: "Delete helper" },
      })
      .bindSeat("$lead", { binding: "scope", role: "lead", scope: "telar" })
      .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
      .message(
        {
          case: "$o1",
          seat: "$cos",
          toRole: "lead",
          messageKind: "brief-returned",
          payload: { missing: "Unread note" },
        },
        { bind: { $m1: { kind: "message", messageKind: "brief-returned", case: "$o1" } } },
      )
      .build();
    const trail = runScenarioTrail(bin, "blind", setup);
    const initial = facts(trail);
    const caseId = initial.find((f) => f.kind === "case-opened")?.case_id ?? "";
    const leadSeat = initial.find((f) => f.kind === "seat-bound")?.seat_id ?? "";
    const { command } = makeLeadKit(path.join(dir, "blind"), trail, leadSeat, caseId);

    const unwritable = openSync(path.join(dir, "blind.out"), "w+");
    const readOnly = openSync(path.join(dir, "blind.out"), "r");
    closeSync(unwritable);
    const out = spawnSync(command, ["show"], {
      stdio: ["ignore", readOnly, "pipe"],
      encoding: "utf8",
    });
    closeSync(readOnly);
    expect(out.status).toBe(1);
    expect(out.stderr).toContain("could not write output");
    expect(facts(trail).filter((f) => f.kind === "message-read")).toEqual([]);
  });
});
