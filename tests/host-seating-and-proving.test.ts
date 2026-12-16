import { GO } from "./lib/delivery-decisions.ts";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { acpEvents, acpPrompts, readLog } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  acmeConfig,
  acpSeating,
  checkpoint,
  createHostScratch,
  git,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-seating-and-proving-");

describe("guild host: ACP seating, proving, and worktrees", () => {
  const defaultSeatingDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Ship checkout",
      doneWhen: "Checkout tests pass",
      subtraction: "Remove legacy cart helper.",
    };
    const world = openingWorld(
      scratch,
      "default-seating-escalation",
      [outcome],
      inject("checkedRoot"),
    );

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const view1 = parseStatusView(status1);
    expect(view1.unseatedDebts).toEqual([]);
    const cosSeat = seatOf(view1, "chief-of-staff");
    const archSeat = seatOf(view1, "architect");
    expect(view1.seats.find((s) => s.role === "user")).toBeUndefined();

    expect(acpEvents(readLog(world.acp.log))).toContainEqual(
      expect.objectContaining({ event: "session/new", seat: `acme/${cosSeat}` }),
    );

    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Implement checkout flow",
        removes: "Legacy cart helper",
        plan: [{ title: "Add checkout handler", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);
    return { world, cosSeat };
  });
  it("starts the chief of staff's session but not the user's and records the architect's design", async () => {
    await defaultSeatingDesigned();
  });

  it("binds and wakes chief-of-staff on an escalation", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat } = await defaultSeatingDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const view2 = parseStatusView(status2);
    expect(view2.unseatedDebts).toEqual([]);
    const leadSeat = seatOf(view2, "lead");

    const escalatePath = path.join(world.root, "escalate.json");
    writeFileSync(
      escalatePath,
      JSON.stringify({
        _tag: "LeadEscalation",
        title: "Drop legacy cart?",
        doneWhen: "Chief of staff answers",
        area: "web",
        question: "Should we drop the legacy cart before checkout ships?",
      }),
    );
    const escalated = await runTelar(
      binPath,
      ["answer", "c-000002", escalatePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${leadSeat}` },
    );
    expect(escalated.status, escalated.stderr).toBe(0);

    const logBefore3 = readLog(world.acp.log);
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const view3 = parseStatusView(status3);
    expect(view3.unseatedDebts).toEqual([]);
    expect(view3.seats.filter((s) => s.role === "chief-of-staff")).toEqual([
      { seat: cosSeat, role: "chief-of-staff" },
    ]);

    const pass3Log = readLog(world.acp.log).slice(logBefore3.length);
    const cosTells = acpPrompts(pass3Log).filter((c) => c.seat === `acme/${cosSeat}`);
    expect(cosTells, pass3Log).toHaveLength(1);
    expect(cosTells[0]?.prompt).toContain(
      "- chief-of-staff owes `talking-answer` on case c-000003",
    );
    expect(view3.seats.find((s) => s.role === "user")).toBeUndefined();

    const shown = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${cosSeat}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({
      format: "telar.show/2",
      seat: { id: cosSeat, role: "chief-of-staff" },
      debts: [{ case: "c-000003", protocol: "escalation" }],
    });

    const replyPath = path.join(world.root, "reply.json");
    writeFileSync(
      replyPath,
      JSON.stringify({
        _tag: "Reply",
        summary: "Drop legacy cart",
        understood: "Drop the legacy cart as part of this outcome.",
      }),
    );
    const replied = await runTelar(
      binPath,
      ["answer", "c-000003", replyPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(replied.status, replied.stderr).toBe(0);
    expect(replied.stdout).toContain(`ANSWER_RECORDED c-000003 ${cosSeat}`);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const provingDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Ship checkout",
      doneWhen: "Checkout tests pass",
      subtraction: "Remove legacy cart helper.",
    };
    const world = openingWorld(scratch, "proving-lead-quiet", [outcome], inject("checkedRoot"));
    const acme = acmeConfig(world.origin);
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...acme,
        projects: [{ ...acme.projects[0], overrides: { readers: "full" } }],
        initialCases: [outcome],
        seating: acpSeating(world.acp),
      }),
    );

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const archSeat = seatOf(parseStatusView(status1), "architect");

    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add a typed checkout boundary",
        removes: "Legacy cart helper",
        plan: [{ title: "Add checkout boundary", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "new-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);
    return world;
  });
  it("records the architect's new-shape design on an outcome with full readers", async () => {
    await provingDesigned();
  });

  const provingAfterGo = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = await provingDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const leadSeat = seatOf(parseStatusView(status2), "lead");

    const goPath = path.join(world.root, "go.json");
    writeFileSync(goPath, JSON.stringify(GO));
    const went = await runTelar(binPath, ["answer", "c-000002", goPath], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(went.status, went.stderr).toBe(0);
    const shown = await runTelar(binPath, ["show", "--json", "--full"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    const provingCase: unknown = expect.arrayContaining([
      expect.objectContaining({ case: "c-000002", state: "proving" }),
    ]);
    expect(JSON.parse(shown.stdout)).toMatchObject({ cases: provingCase });
    return { world, leadSeat };
  });
  it("moves a new-shape outcome to proving on the lead's Go", async () => {
    await provingAfterGo();
  });

  it("sends the lead no prompt while an outcome is in proving", async () => {
    const binPath = inject("telarBin");
    const { world, leadSeat } = await provingAfterGo();
    const logBefore = readLog(world.acp.log);
    for (const _ of [1, 2]) {
      const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(pass.status, pass.stderr).toBe(0);
    }
    const passLog = readLog(world.acp.log).slice(logBefore.length);
    const leadTells = acpPrompts(passLog).filter((c) => c.seat === `acme/${leadSeat}`);
    expect(leadTells, passLog).toEqual([]);
  });

  it("prepares per-seat git worktrees and roots/home via real telar host and keeps the worktree while its seat owes", async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Ship worktree proof",
      doneWhen: "Seat runs in its own worktree",
      subtraction: "Remove shared clone usage.",
    };
    const world = openingWorld(scratch, "host-seat-worktrees", [outcome], inject("checkedRoot"));

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const view1 = parseStatusView(status1);
    const archSeat = seatOf(view1, "architect");
    const cosSeat = seatOf(view1, "chief-of-staff");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const archWorktree = path.join(stateRoots, "workspaces", archSeat, "storefront");
    const homeRoot = path.join(stateRoots, "home");

    const sessions = acpEvents(readLog(world.acp.log)).filter((e) => e.event === "session/new");
    expect(sessions).toContainEqual(
      expect.objectContaining({ seat: `acme/${archSeat}`, cwd: archWorktree }),
    );
    expect(sessions).toContainEqual(
      expect.objectContaining({ seat: `acme/${cosSeat}`, cwd: homeRoot }),
    );
    expect(git(archWorktree, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`seat/acme/${archSeat}`);

    // The architect's turn ended while it still owes the design: that is not an end, and the
    // worktree survives for its next turn.
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    expect(existsSync(archWorktree)).toBe(true);
    expect(existsSync(homeRoot)).toBe(true);
  });
});
