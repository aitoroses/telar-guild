import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
import { GUILD_SKILL, seatKit, seatTelarArgs, writeSeatKit } from "../scripts/pilot/seat.ts";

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

describe("seat kit", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("pays the lead's go debt through the seat command and refuses another seat's draft", () => {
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
    });

    const draftPath = path.join(dir, "go.draft.json");
    const drafted = run(command, [
      "draft",
      "--case",
      caseId,
      "--variant",
      "Go",
      "--out",
      draftPath,
    ]);
    expect(drafted.status, drafted.stderr).toBe(0);
    const draft: unknown = JSON.parse(readFileSync(draftPath, "utf8"));
    expect(draft).toMatchObject({ debt: { case: caseId, seat: leadSeat, role: "lead" } });

    const forged = path.join(dir, "forged.draft.json");
    writeFileSync(
      forged,
      JSON.stringify({ ...Object(draft), debt: { seat: builderSeat }, answer: { _tag: "Go" } }),
    );
    const refused = run(command, ["answer", forged]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toContain(`draft for seat ${builderSeat}, not ${leadSeat}`);
    expect(facts(trail)).toHaveLength(before.length);

    writeFileSync(draftPath, JSON.stringify({ ...Object(draft), answer: { _tag: "Go" } }));
    const checked = run(command, ["check", draftPath]);
    expect(checked.status, checked.stderr).toBe(0);
    expect(JSON.parse(checked.stdout)).toEqual({ ok: true, fields: [] });
    const answered = run(command, ["answer", draftPath]);
    expect(answered.status, answered.stderr).toBe(0);
    expect(answered.stdout).toContain("ANSWER_RECORDED");
    expect(facts(trail).length).toBeGreaterThan(before.length);
  });

  it("maps show and read to the seat's own trail and seat, and refuses another seat or trail", () => {
    const kit = seatKit({ telar: "/t", trail: "/w/trail.sqlite", seat: "s1", config: "/c.json" });
    const own = ["--trail", "/w/trail.sqlite", "--seat", "s1"];
    expect(seatTelarArgs(kit, ["show"])).toEqual(["show", ...own, "--json"]);
    expect(seatTelarArgs(kit, ["read", "--message", "m1"])).toEqual([
      "read",
      ...own,
      "--message",
      "m1",
    ]);
    expect(seatTelarArgs(kit, ["draft", "--case", "c", "--seat", "s2", "--out", "f"])).toContain(
      "usage",
    );
    expect(seatTelarArgs(kit, ["apply", "inputs.json"])).toContain("usage");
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
    });
    const brief = readFileSync(written.brief, "utf8");
    expect(existsSync(GUILD_SKILL)).toBe(true);
    expect(brief.split("\n")[0]).toBe(`Load the guild skill at ${GUILD_SKILL} and follow it.`);
    expect(brief).toContain("- Work from: abc123");
    expect(brief).toContain(`Run \`${written.command} show\` now and after every nudge.`);
    expect(brief).not.toMatch(/\{\{|role-/);
  });

  it("maps every seat command the guild skill lists to a telar call on the seat's own trail", () => {
    const blocks = [...readFileSync(GUILD_SKILL, "utf8").matchAll(/```sh\n\s*(.+)\n\s*```/g)];
    const commands = blocks.map((m) => (m[1] ?? "").trim());
    expect(commands.length).toBeGreaterThanOrEqual(7);
    const draft = path.join(dir, "skill.draft.json");
    writeFileSync(draft, JSON.stringify({ debt: { seat: "s1" } }));
    const kit = seatKit({ telar: "/t", trail: "/w/trail.sqlite", seat: "s1", config: "/c.json" });
    for (const command of commands) {
      const [word, ...argv] = command
        .replaceAll("<file>", draft)
        .replaceAll(/<[a-z]+>/g, "x")
        .split(" ");
      expect(word).toBe("seat");
      const args = seatTelarArgs(kit, argv);
      expect(Array.isArray(args), `${command} -> ${String(args)}`).toBe(true);
      expect(args).toContain("/w/trail.sqlite");
    }
  });
});
