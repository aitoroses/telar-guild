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
  }),
);
const facts = (trail: string) =>
  withTrail(trail, (db) =>
    Facts.run(db).map((r) => ({ kind: r.kind, ...Schema.decodeUnknownSync(Payload)(r.payload) })),
  );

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

function stubSeat(name: string) {
  const log = path.join(dir, `${name}.log`);
  const stub = path.join(dir, `${name}-telar`);
  writeFileSync(
    stub,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${log}'`,
      'case "$1" in',
      `show) printf '%s\\n' '${JSON.stringify({
        messages: [
          { message: "m1", delivery: "delivered", read: false },
          { message: "m2", delivery: "delivered", read: true },
          { message: "m3", delivery: "withheld", read: false },
        ],
      })}' ;;`,
      `draft) while [ $# -gt 0 ]; do [ "$1" = --out ] && printf '%s' '{"debt":{"seat":"s1"},"answer":{}}' > "$2"; shift; done ;;`,
      `check) printf '%s\\n' '{"ok":true,"fields":[]}' ;;`,
      "answer) echo ANSWER_RECORDED ;;",
      "esac",
    ].join("\n"),
    { mode: 0o755 },
  );
  const trail = path.join(dir, `${name}.sqlite`);
  const kit = seatKit({ telar: stub, trail, seat: "s1", config: "/c.json" });
  const { command } = writeSeatKit(path.join(dir, name), kit, {
    role: "lead",
    case: "c1",
    title: "T",
    doneWhen: "D",
    subtraction: "S",
    repo: "telar",
    environment: "/w",
    head: "main",
    chiefOfStaff: "thr_cos",
    digest: "d0",
  });
  return { command, log, trail };
}

describe("seat kit", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("pays the lead's go debt in one seat answer, after a mistyped tag returns field problems and draft files are refused", () => {
    const setup = storyScenario({
      id: scenarioId("guild/pilot-seat-kit-setup"),
      title: "Pilot order opened with its lead seated",
      stories: [storyId("story-41")],
      origin: { kind: "compiled-from-config", config: admitGuildConfigFile(PILOT_CONFIG_PATH) },
    })
      .world({ clockStart: "2026-11-29T00:00:00Z" })
      .open("$o1", {
        protocol: "outcome-light",
        scope: "telar",
        data: { project: "telar", title: "T", doneWhen: "D", subtraction: "Delete the old helper" },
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
    const trail = path.join(dir, "trail.sqlite");
    const scenarioPath = path.join(dir, "setup.scenario.json");
    writeFileSync(scenarioPath, JSON.stringify(setup));
    const { runArgs } = telarRunArgs(setup, dir);
    const ran = invokeTelar(bin, ["scenario", "run", "--trail", trail, ...runArgs, scenarioPath]);
    expect(ran.exitCode, ran.stderr).toBe(0);
    const before = facts(trail);
    const caseId = before.find((f) => f.kind === "case-opened")?.case_id ?? "";
    const [leadSeat = "", builderSeat = ""] = before
      .filter((f) => f.kind === "seat-bound")
      .map((f) => f.seat_id ?? "");

    const kit = seatKit({ telar: bin.binPath, trail, seat: leadSeat, config: PILOT_CONFIG_PATH });
    const { command } = writeSeatKit(path.join(dir, "lead"), kit, {
      role: "lead",
      case: caseId,
      title: "T",
      doneWhen: "D",
      subtraction: "Delete the old helper",
      repo: "telar",
      environment: "/work/telar",
      head: "main",
      chiefOfStaff: "thr_cos",
      digest: "d0",
    });

    const mistyped = run(command, ["answer", "--case", caseId, "--json", '{"_tag":"GO"}']);
    expect(mistyped.status).not.toBe(0);
    expect(JSON.parse(mistyped.stdout)).toMatchObject({
      ok: false,
      fields: [{ path: "/_tag", code: "wrong-variant" }],
    });
    expect(mistyped.stdout).toContain("one of: Go, LeadEscalation");
    expect(facts(trail)).toHaveLength(before.length);

    const forged = path.join(dir, "forged.draft.json");
    writeFileSync(forged, JSON.stringify({ debt: { seat: builderSeat }, answer: { _tag: "Go" } }));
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
  });

  it("writes a brief that points at the guild skill and names no role-* skill", () => {
    const kit = seatKit({ telar: "/t", trail: "/w/trail.sqlite", seat: "s1", config: "/c.json" });
    const written = writeSeatKit(path.join(dir, "reviewer"), kit, {
      role: "reviewer",
      case: "c9",
      title: "Core tests use MemoryTrailStore",
      doneWhen: "No TestStore left",
      subtraction: "Delete TestStore",
      repo: "telar",
      environment: "/w/read",
      head: "abc123",
      chiefOfStaff: "thr_cos",
      digest: "d0",
    });
    const brief = readFileSync(written.brief, "utf8");
    expect(existsSync(GUILD_SKILL)).toBe(true);
    expect(brief.split("\n")[0]).toBe(`Load the guild skill at ${GUILD_SKILL} and follow it.`);
    expect(brief).toContain("- Work from: abc123");
    expect(brief).toContain(`Run \`${written.command} show\` now and after every nudge.`);
    expect(brief).not.toMatch(/\{\{|role-/);
  });

  it("runs every seat command the guild skill lists, on the seat's own trail, and show records reads", () => {
    const { command, log, trail } = stubSeat("skill");
    const file = path.join(dir, "skill.draft.json");
    writeFileSync(file, JSON.stringify({ debt: { seat: "s1" }, answer: { _tag: "Go" } }));
    const payloadFile = path.join(dir, "skill.payload.json");
    writeFileSync(payloadFile, '{"_tag":"Go"}');
    const blocks = [...readFileSync(GUILD_SKILL, "utf8").matchAll(/```sh\n\s*(.+)\n\s*```/g)];
    const commands = blocks.map((m) => (m[1] ?? "").trim());
    expect(commands).toHaveLength(7);
    for (const line of commands) {
      expect(line.startsWith("seat ")).toBe(true);
      const shell = line
        .replace(/^seat /, `'${command}' `)
        .replaceAll("<payload>", '{"_tag":"Go"}')
        .replaceAll("<payload-file>", payloadFile)
        .replaceAll("<file>", file)
        .replaceAll("<case>", "c1")
        .replaceAll("<message>", "m1")
        .replaceAll("<variant>", "Go");
      const out = run("/bin/sh", ["-c", shell]);
      expect(out.status, `${line}: ${out.stderr}`).toBe(0);
    }
    const calls = readFileSync(log, "utf8").trim().split("\n");
    for (const call of calls) expect(call).toContain(`--trail ${trail}`);
    expect(calls.filter((c) => c.startsWith("read "))).toEqual([
      expect.stringMatching(/--seat s1 --message m1$/),
    ]);
  });

  it("records no read when seat show cannot write what it shows", () => {
    const { command, log } = stubSeat("blind");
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
    const calls = readFileSync(log, "utf8").trim().split("\n");
    expect(calls.map((c) => c.split(" ")[0])).toEqual(["show"]);
  });
});
