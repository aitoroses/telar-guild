import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
  tellCalls,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-seating-and-proving-");

describe("guild host: default seating, proving, and worktrees", () => {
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
    const userSeat = seatOf(view1, "user");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    expect(logAfter1).toContain(`SPAWN env=acme/${cosSeat}`);
    expect(logAfter1).not.toContain(`env=acme/${userSeat}`);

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
    return { world, cosSeat, userSeat };
  });
  it("spawns the chief of staff but not the user and records the architect's design under guild's default seating", async () => {
    await defaultSeatingDesigned();
  });

  it("binds and wakes chief-of-staff on an escalation under guild's default seating", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, userSeat } = await defaultSeatingDesigned();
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

    const logBefore3 = readFileSync(world.logFile, "utf8");
    writeFileSync(world.stateFile, "idle", "utf8");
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

    const logAfter3 = readFileSync(world.logFile, "utf8");
    const pass3Log = logAfter3.slice(logBefore3.length);
    const cosTells = tellCalls(pass3Log).filter(
      (c) => c.header === `TELL env=acme/${cosSeat} id=thread-1`,
    );
    expect(cosTells, pass3Log).toHaveLength(1);
    expect(cosTells[0]?.prompt).toContain(
      "- chief-of-staff owes `talking-answer` on case c-000003",
    );
    expect(logAfter3).not.toContain(`env=acme/${userSeat}`);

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
    const originDir = path.join(scratch, "proving-lead-quiet-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: originDir, env: gitEnv });
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
      cwd: originDir,
      env: gitEnv,
    });
    const world = openingWorld(scratch, "proving-lead-quiet", [outcome], inject("checkedRoot"));
    const project = ACME_CONFIG.projects[0];
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        projects: [
          {
            ...project,
            repos: [{ ...project.repos[0], remote: originDir }],
            overrides: { readers: "full" },
          },
        ],
        initialCases: [outcome],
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
    writeFileSync(goPath, '{"_tag":"Go","decisions":[]}\n');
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

  it("sends the lead no TELL while an outcome is in proving", async () => {
    const binPath = inject("telarBin");
    const { world, leadSeat } = await provingAfterGo();
    writeFileSync(world.stateFile, "idle", "utf8");
    const logBefore = readFileSync(world.logFile, "utf8");
    for (const _ of [1, 2]) {
      const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(pass.status, pass.stderr).toBe(0);
    }
    const passLog = readFileSync(world.logFile, "utf8").slice(logBefore.length);
    const leadTells = tellCalls(passLog).filter((c) =>
      c.header.startsWith(`TELL env=acme/${leadSeat} `),
    );
    expect(leadTells, passLog).toEqual([]);
  });

  it("prepares per-seat git worktrees and roots/home via real telar host and keeps the worktree when its thread is lost", async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "worktree-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld(scratch, "host-seat-worktrees", [], inject("checkedRoot"));
    const outcome = {
      project: "storefront",
      title: "Ship worktree proof",
      doneWhen: "Seat runs in its own worktree",
      subtraction: "Remove shared clone usage.",
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }],
        projects: [
          {
            id: "storefront",
            area: "web",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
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
    const view1 = parseStatusView(status1);
    const archSeat = seatOf(view1, "architect");
    const cosSeat = seatOf(view1, "chief-of-staff");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const archWorktree = path.join(stateRoots, "workspaces", archSeat, "storefront");
    const homeRoot = path.join(stateRoots, "home");

    const spawnLog = readFileSync(world.logFile, "utf8");
    expect(spawnLog).toContain(`SPAWN env=acme/${archSeat}`);
    expect(spawnLog).toContain(`--environment ${archWorktree}`);
    expect(spawnLog).toContain(`SPAWN env=acme/${cosSeat}`);
    expect(spawnLog).toContain(`--environment ${homeRoot}`);
    expect(existsSync(archWorktree)).toBe(true);
    expect(git(archWorktree, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`seat/acme/${archSeat}`);

    writeFileSync(
      path.join(world.binDir, "bb"),
      readFileSync(path.join(world.binDir, "bb"), "utf8").replace(
        '"archivedAt":null',
        '"archivedAt":1796042075000',
      ),
    );
    // A thread lost under the architect, who still owes the design, is not an end: the worktree
    // survives for the next thread.
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    expect(pass2.stderr).toContain(`seat ${archSeat}: its thread ended under it; waking a new one`);
    expect(existsSync(archWorktree)).toBe(true);
    expect(existsSync(homeRoot)).toBe(true);
  });
});
