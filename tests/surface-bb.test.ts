import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { call, guild } from "../installation/installation.mjs";
import { acpSessionSeats, readLog } from "./lib/fake-acp.ts";
import { attachWorld, jsonLines, trailPayloads, type AttachWorld } from "./lib/acp-attach-world.ts";
import {
  checkpoint,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  runTelar,
  teamConfigSource,
  ACME_CONFIG,
  KICKOFF,
  MANUAL_ROLES,
  type OpeningWorld,
} from "./lib/host-harness.ts";

const BB = "guild/surface/bb/1";
const TERMINAL = "telar.std/surface/terminal/1";
const scratch = createHostScratch("surface-bb-");

const answer = (point: string, args: object): unknown =>
  call({ type: "call", id: "acme", point, args });
const inbox = (surface: string, status: object): unknown =>
  answer("surface:inbox", { surface, cfg: {}, status });

const ARCHITECT = {
  mode: "turn",
  profile: {
    runtime: "guild/runtime/acp/1",
    account: "acct-arch",
    cfg: { executable: "fake-acp", resumeCmd: ["fake-resume", "{session}"] },
  },
} as const;

function configure(world: OpeningWorld, extra: object, architect: object = ARCHITECT): void {
  writeFileSync(
    path.join(world.config, "telar.config.ts"),
    teamConfigSource({
      ...ACME_CONFIG,
      initialCases: [KICKOFF],
      seating: { roles: { ...MANUAL_ROLES, architect } },
      ...extra,
    }),
  );
}

describe("guild/surface/bb/1 admission on the built installation", () => {
  const world = checkpoint(async () =>
    openingWorld(scratch, "admit", [KICKOFF], inject("checkedRoot")),
  );
  const check = async (extra: object, architect?: object) => {
    const w = await world();
    configure(w, extra, architect);
    return runTelar(inject("telarBin"), ["check"], w.config, w.home, w.env);
  };

  it("declares the bb surface once beside telar's terminal and admits {} or no cfg", () => {
    expect(answer("install:surfaces", {})).toMatchObject({ type: "answer", value: [TERMINAL, BB] });
    for (const cfg of [{}, undefined]) {
      expect(answer("install:surface-admit", { surface: BB, cfg })).toMatchObject({
        value: { ok: true, surface: BB },
      });
    }
  });

  it("refuses every cfg but {}, including an own empty-string key, with a schema issue", () => {
    for (const [cfg, issue] of [
      [{ "": 1 }, { path: [""], message: 'unknown ""' }],
      [{ a: 1 }, { path: ["a"], message: "unknown a" }],
      [[], { path: [], message: "object" }],
      ["bb", { path: [], message: "object" }],
      [1, { path: [], message: "object" }],
      [null, { path: [], message: "object" }],
    ] as const) {
      expect(answer("install:surface-admit", { surface: BB, cfg })).toMatchObject({
        value: { ok: false, issues: [issue] },
      });
    }
  });

  const unknown = "acme/surface/nope/1";
  it.each([
    ["with {}", { surfaces: { [BB]: {} } }, { ...ARCHITECT, surface: BB }],
    ["as a role default without a cfg", {}, { ...ARCHITECT, surface: BB }],
  ])("telar check accepts the bb surface %s", async (_, extra, architect) => {
    const run = await check(extra, architect);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(run.stdout).toContain("CHECKED acme");
  });

  it.each([
    [
      "an own empty-string key",
      { surfaces: { [BB]: { "": 1 } } },
      ARCHITECT,
      `surfaces.${BB}.: unknown "" (INVALID_SURFACE)`,
    ],
    [
      "an unknown bb option",
      { surfaces: { [BB]: { a: 1 } } },
      ARCHITECT,
      `surfaces.${BB}.a: unknown a (INVALID_SURFACE)`,
    ],
    [
      "an unknown id in surfaces",
      { surfaces: { [unknown]: {} } },
      ARCHITECT,
      `surfaces.${unknown}: unknown "${unknown}" (UNKNOWN_SURFACE)`,
    ],
    [
      "an unknown role surface",
      {},
      { ...ARCHITECT, surface: unknown },
      `seating.roles.architect.surface: unknown "${unknown}" (UNKNOWN_SURFACE)`,
    ],
  ])("telar check refuses %s", async (_, extra, architect, refusal) => {
    const run = await check(extra, architect);
    expect(run.status, run.stdout + run.stderr).not.toBe(0);
    expect(run.stdout).toContain(`error: ${refusal}`);
  });

  it("refuses a surfaces value that is not an object of objects at admission", async () => {
    for (const surfaces of [[], { [BB]: [] }, { [BB]: "bb" }]) {
      const run = await check({ surfaces });
      expect(run.status, run.stdout + run.stderr).not.toBe(0);
      expect(run.stdout).toContain("CONFIG_TYPES");
    }
  });

  it("carries surfaces and a role surface unchanged through guild.config and admission", () => {
    const config = guild.config({
      name: "acme",
      surfaces: { [BB]: {} },
      seating: { roles: { user: { manual: true }, architect: { ...ARCHITECT, surface: BB } } },
    });
    expect(config.surfaces).toEqual({ [BB]: {} });
    expect(config.seating?.roles?.["architect"]).toMatchObject({ surface: BB });
    const serialized: unknown = JSON.parse(JSON.stringify(config));
    const admitted = answer("install:admit", { config: serialized });
    expect(admitted).toMatchObject({ type: "answer", value: [] });
  });
});

describe("guild/surface/bb/1 inbox", () => {
  const STATUS = {
    yourTurn: [{ case: "c-000002", state: "designing", title: "Ship it", roles: ["architect"] }],
    stuck: [
      { case: "c-000003", state: "proving", title: "Stuck one", question: "Why?", role: "lead" },
    ],
    instances: [
      {
        name: "acme",
        heldSeats: [{ case: "c-000004", role: "builder", surface: BB }],
        inbox: [
          {
            id: "q-7",
            seat: "s-000009",
            role: "area",
            question: "Ship on Friday?",
            askedAtMs: 5,
            cases: ["c-000005"],
          },
        ],
      },
    ],
  };

  it("projects your turn, stuck, held and ask items with their ids and text as the terminal does", () => {
    expect(inbox(BB, STATUS)).toEqual(inbox(TERMINAL, STATUS));
    expect(inbox(BB, STATUS)).toMatchObject({
      type: "answer",
      value: [
        { kind: "yourTurn", case: "c-000002", title: "Ship it", roles: ["architect"] },
        { kind: "stuck", case: "c-000003", question: "Why?", roles: ["lead"] },
        { kind: "held", case: "c-000004", instance: "acme", surface: BB, roles: ["builder"] },
        {
          kind: "ask",
          id: "q-7",
          seat: "s-000009",
          question: "Ship on Friday?",
          cases: ["c-000005"],
        },
      ],
    });
  });

  it("wakes a role on guild/runtime/acp/1 on a config that names no surface", async () => {
    const w = openingWorld(scratch, "no-surface", [KICKOFF], inject("checkedRoot"));
    const pass = await runTelar(inject("telarBin"), ["host", "--once"], w.config, w.home, w.env);
    expect(pass.status, pass.stdout + pass.stderr).toBe(0);
    expect(acpSessionSeats(readLog(w.acp.log))).toEqual([expect.stringMatching(/^acme\/s-\d+$/)]);
  });

  it("prints the instance inbox through telar status --surface", async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Ship checkout",
      doneWhen: "Checkout passes its tests",
      subtraction: "Remove the old checkout path.",
    };
    const w = openingWorld(scratch, "inbox", [KICKOFF, outcome], inject("checkedRoot"));
    writeFileSync(
      path.join(w.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF, outcome],
        surfaces: { [BB]: {} },
        seating: { roles: MANUAL_ROLES },
      }),
    );
    const pass = await runTelar(binPath, ["host", "--once"], w.config, w.home, w.env);
    expect(pass.status, pass.stdout + pass.stderr).toBe(0);
    const shown = await runTelar(binPath, ["status", "--surface", BB], w.config, w.home, w.env);
    expect(shown.status, shown.stdout + shown.stderr).toBe(0);
    expect(shown.stdout).toMatch(
      new RegExp(
        `^acme inbox · ${BB}\\n  yourTurn  architect  c-000003  designing  Ship checkout  Ship checkout\\n`,
      ),
    );
    // The area case owes only the chief of staff's read of area-opened, so it is not in the inbox.
    expect(shown.stdout).not.toContain("c-000001");
    const unknown = await runTelar(
      binPath,
      ["status", "--surface", "acme/surface/nope/1"],
      w.config,
      w.home,
      w.env,
    );
    expect(unknown.status).toBe(1);
    expect(unknown.stdout).toContain(
      'error: the installation declares no surface "acme/surface/nope/1" (UNKNOWN_SURFACE)',
    );
  });
});

// Every surface the seat was held on, oldest first.
function heldSurfaces(w: AttachWorld, seat: string): readonly unknown[] {
  return trailPayloads(w, "seat-bound")
    .filter((p) => p["seat_id"] === seat)
    .map((p) => (isJsonRecord(p["holder"]) ? p["holder"]["held"] : undefined))
    .filter((held) => held !== undefined);
}

describe("telar attach surface selection on the built installation", () => {
  const roleBb = checkpoint(async () => {
    const w = await attachWorld(scratch, {
      tag: "select-role",
      repos: 1,
      surfaces: { [BB]: {} },
      roleSurface: BB,
    });
    return { w, seat: await w.seat() };
  });

  it("selection: a role's surface selects guild/surface/bb/1 when attach names none", async () => {
    const { w, seat } = await roleBb();
    const out = await w.telar(["attach", seat]);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(heldSurfaces(w, seat)).toEqual([BB]);
  });

  it("selection: an explicit --surface wins over the role's surface", async () => {
    const { w, seat } = await roleBb();
    const out = await w.telar(["attach", seat, "--surface", TERMINAL]);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(heldSurfaces(w, seat).at(-1)).toBe(TERMINAL);
  });

  it("selection: an unknown --surface fails visibly and holds nothing", async () => {
    const { w, seat } = await roleBb();
    const [held, runs] = [heldSurfaces(w, seat), jsonLines(w.resumeLog).length];
    const out = await w.telar(["attach", seat, "--surface", "acme/surface/nope/1"]);
    expect(out.status).not.toBe(0);
    expect(out.stdout).toContain('error: unknown surface "acme/surface/nope/1" (UNKNOWN_SURFACE)');
    expect(heldSurfaces(w, seat)).toEqual(held);
    expect(jsonLines(w.resumeLog)).toHaveLength(runs);
  });

  it("selection: with neither a role surface nor --surface, attach uses telar's terminal", async () => {
    const w = await attachWorld(scratch, { tag: "select-none", repos: 1 });
    const seat = await w.seat();
    const out = await w.telar(["attach", seat]);
    expect(out.status, out.stdout + out.stderr).toBe(0);
    expect(heldSurfaces(w, seat)).toEqual([TERMINAL]);
  });
});
