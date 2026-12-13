import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { acpEvents, acpPrompts, readLog } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  acpSeating,
  checkpoint,
  createHostScratch,
  initOrigin,
  isJsonRecord,
  openingWorld,
  refusalOf,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-project-lifecycle-");

describe("guild host: dropped projects and persistent project seats", () => {
  const droppedProjectDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "host-seat-end-dropped-project", [], inject("checkedRoot"));
    const seating = acpSeating(world.acp, {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      architect: { manual: true },
      lead: { manual: true },
      builder: { manual: true },
      user: { manual: true },
    });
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
                remote: world.origin,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Ship worktree proof",
            doneWhen: "Seat closes after project drop",
            subtraction: "Remove stale config.",
          },
        ],
        seating,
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

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Short design",
      removes: "Legacy helper",
      plan: [{ title: "Step 1", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, seating, answerJson };
  });
  it("records the architect's design on a project outcome before its project is dropped", async () => {
    await droppedProjectDesigned();
  });

  const droppedProjectWent = checkpoint(async () => {
    const binPath = inject("telarBin");
    const designed = await droppedProjectDesigned();
    const { world, answerJson } = designed;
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
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    return designed;
  });
  it("records the lead's Go on a project outcome before its project is dropped", async () => {
    await droppedProjectWent();
  });

  const droppedProject = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, seating, answerJson } = await droppedProjectWent();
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
    const builderSeat = seatOf(parseStatusView(status3), "builder");
    await answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: "abc1234",
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    return { world, seating, answerJson };
  });
  it("walks a project outcome to Built before its project is dropped", async () => {
    await droppedProject();
  });

  const droppedProjectReviewed = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, seating, answerJson } = await droppedProject();
    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    const status4 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status4.status, status4.stderr).toBe(0);
    const reviewerSeat = seatOf(parseStatusView(status4), "reviewer");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const reviewerWorktree = path.join(stateRoots, "workspaces", reviewerSeat, "storefront");
    expect(existsSync(reviewerWorktree)).toBe(true);

    await answerJson("c-000003", reviewerSeat, "ready", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });
    return { world, seating, reviewerSeat, reviewerWorktree };
  });
  it("seats the reviewer in its project worktree and records its Ready", async () => {
    await droppedProjectReviewed();
  });

  const droppedProjectAdopted = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, seating, reviewerSeat, reviewerWorktree } = await droppedProjectReviewed();
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }],
        projects: [],
        initialCases: [],
        seating,
      }),
    );
    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, checked.stderr).toBe(0);
    expect(checked.stdout).toMatch(/^rules [0-9a-f]+ -> [0-9a-f]+$/m);
    expect(checked.stdout).toContain("open cases:");
    return { world, reviewerSeat, reviewerWorktree };
  });
  it("adopts rules that drop a project with open cases through telar check", async () => {
    await droppedProjectAdopted();
  });

  it("closes a project seat on end after adopting rules that drop its project", async () => {
    const binPath = inject("telarBin");
    const { world, reviewerSeat, reviewerWorktree } = await droppedProjectAdopted();
    const logBefore5 = readLog(world.acp.log);
    const pass5 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass5.status, pass5.stderr).toBe(0);
    const pass6 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass6.status, pass6.stderr).toBe(0);

    const statusFinal = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusFinal.status, statusFinal.stderr).toBe(0);
    const finalJson: unknown = JSON.parse(statusFinal.stdout);
    expect(finalJson).toMatchObject({
      format: "telar.status/2",
      instances: [{ host: "paused" }],
      stuck: [],
    });
    const finalInst: unknown =
      isJsonRecord(finalJson) && Array.isArray(finalJson["instances"])
        ? finalJson["instances"][0]
        : undefined;
    expect(isJsonRecord(finalInst) && typeof finalInst["lastPassAt"] === "number").toBe(true);
    const viewFinal = parseStatusView(statusFinal);
    expect(viewFinal.endedSeats).toEqual([]);
    expect(viewFinal.seats.some((s) => s.seat === reviewerSeat)).toBe(false);
    expect(viewFinal.closedSeats).toContainEqual({ seat: reviewerSeat, role: "reviewer" });
    const closedLog = readLog(world.acp.log).slice(logBefore5.length);
    expect(acpEvents(closedLog).filter((e) => e.seat === `acme/${reviewerSeat}`)).toEqual([]);
    expect(existsSync(reviewerWorktree)).toBe(true);
  });

  const persistentStart = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "persistent-project-architect", [], inject("checkedRoot"));
    const billingOrigin = initOrigin(path.join(world.root, "billing-origin"));

    const writeTwoProjectConfig = (cases: readonly object[]): void => {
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
                  remote: world.origin,
                  defaultBranch: "main",
                  idealPath: "storefront",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "storefront tests pass",
              productionReady: false,
            },
            {
              id: "billing",
              area: "web",
              kinds: ["service"],
              repos: [
                {
                  id: "billing",
                  remote: billingOrigin,
                  defaultBranch: "main",
                  idealPath: "billing",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "billing tests pass",
              productionReady: false,
            },
          ],
          initialCases: cases,
          seating: acpSeating(world.acp, {
            area: { manual: true },
            builder: { manual: true },
            reviewer: { manual: true },
            user: { manual: true },
          }),
        }),
      );
    };

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

    const outcome1 = {
      project: "storefront",
      title: "First storefront outcome",
      doneWhen: "First outcome ships",
      subtraction: "Remove first legacy helper.",
    };
    const outcome2 = {
      project: "storefront",
      title: "Second storefront outcome",
      doneWhen: "Second outcome ships",
      subtraction: "Remove second legacy helper.",
    };
    const outcome3 = {
      project: "billing",
      title: "First billing outcome",
      doneWhen: "Billing outcome ships",
      subtraction: "Remove legacy invoice helper.",
    };

    writeTwoProjectConfig([outcome1]);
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
    const cosSeat = seatOf(view1, "chief-of-staff");
    const storefrontArch = seatOf(view1, "architect");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const sfWorktree = path.join(stateRoots, "workspaces", storefrontArch, "storefront");
    const sessions1 = acpEvents(readLog(world.acp.log)).filter((e) => e.event === "session/new");
    expect(sessions1).toContainEqual(expect.objectContaining({ seat: `acme/${cosSeat}` }));
    const sfArchSession = sessions1.find((e) => e.seat === `acme/${storefrontArch}`);
    expect(sfArchSession).toMatchObject({ cwd: sfWorktree });
    expect(existsSync(sfWorktree)).toBe(true);
    return {
      world,
      answerJson,
      writeTwoProjectConfig,
      outcome1,
      outcome2,
      outcome3,
      stateRoots,
      storefrontArch,
      sfArchSession: sfArchSession?.session,
      sfWorktree,
    };
  });
  it("spawns the chief of staff and one storefront architect worktree for a first project outcome", async () => {
    await persistentStart();
  });

  const persistentBuilt = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, stateRoots, storefrontArch } = await persistentStart();
    const designPayload = {
      _tag: "Design",
      decisions: [],
      summary: "Implement requested change",
      removes: "Legacy helper",
      plan: [{ title: "Add handler", estLines: 15 }],
      estimatedLines: 15,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    };
    const designPath = path.join(world.root, "design.json");
    writeFileSync(designPath, JSON.stringify(designPayload));
    await answerJson("c-000002", storefrontArch, "design-o1", designPayload);

    const passLead = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passLead.status, passLead.stderr).toBe(0);
    const statusLead = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusLead.status, statusLead.stderr).toBe(0);
    const storefrontLead = seatOf(parseStatusView(statusLead), "lead");
    const sfLeadWorktree = path.join(stateRoots, "workspaces", storefrontLead, "storefront");
    const sfLeadSession = acpEvents(readLog(world.acp.log)).find(
      (e) => e.event === "session/new" && e.seat === `acme/${storefrontLead}`,
    );
    expect(sfLeadSession).toMatchObject({ cwd: sfLeadWorktree });
    expect(existsSync(sfLeadWorktree)).toBe(true);

    await answerJson("c-000002", storefrontLead, "go-o1", { _tag: "Go", decisions: [] });

    const passBuilder = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passBuilder.status, passBuilder.stderr).toBe(0);
    const statusBuilder = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusBuilder.status, statusBuilder.stderr).toBe(0);
    const builderSeat = seatOf(parseStatusView(statusBuilder), "builder");
    await answerJson("c-000002", builderSeat, "built-o1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: "abc1234",
      prodChangedLines: 15,
      totalChangedLines: 15,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    return {
      designPayload,
      designPath,
      storefrontLead,
      sfLeadSession: sfLeadSession?.session,
      sfLeadWorktree,
    };
  });
  it("spawns the storefront lead in its own worktree and walks the first outcome to Built", async () => {
    await persistentBuilt();
  });

  const persistentMerged = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, storefrontArch, sfWorktree } = await persistentStart();
    const { designPayload, designPath, storefrontLead, sfLeadSession, sfLeadWorktree } =
      await persistentBuilt();
    const passReviewer = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passReviewer.status, passReviewer.stderr).toBe(0);
    const statusReviewer = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusReviewer.status, statusReviewer.stderr).toBe(0);
    const reviewerSeat = seatOf(parseStatusView(statusReviewer), "reviewer");
    await answerJson("c-000003", reviewerSeat, "ready-o1", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });

    await answerJson("c-000002", storefrontLead, "accept-o1", { _tag: "Accept", decisions: [] });
    await answerJson("c-000002", storefrontLead, "merge-o1", { _tag: "Merge", decisions: [] });

    const passGap = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passGap.status, passGap.stderr).toBe(0);
    const statusGap = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusGap.status, statusGap.stderr).toBe(0);
    const gapJson: unknown = JSON.parse(statusGap.stdout);
    expect(gapJson).toMatchObject({ format: "telar.status/2" });
    const viewGap = parseStatusView(statusGap);
    expect(viewGap.endedSeats).toEqual([]);
    expect(viewGap.closedSeats).toContainEqual({ seat: reviewerSeat, role: "reviewer" });
    expect(viewGap.seats.some((s) => s.seat === storefrontArch && s.role === "architect")).toBe(
      true,
    );
    expect(viewGap.seats.some((s) => s.seat === storefrontLead && s.role === "lead")).toBe(true);
    expect(existsSync(sfWorktree)).toBe(true);
    expect(existsSync(sfLeadWorktree)).toBe(true);
    const logAfterGap = readLog(world.acp.log);
    return { designPayload, designPath, storefrontLead, sfLeadSession, logAfterGap };
  });
  it("keeps the storefront architect and lead seats and worktrees after the first outcome merges", async () => {
    await persistentMerged();
  });

  const billingArchitect = checkpoint(async () => {
    const binPath = inject("telarBin");
    const {
      world,
      answerJson,
      writeTwoProjectConfig,
      outcome1,
      outcome2,
      outcome3,
      stateRoots,
      storefrontArch,
      sfArchSession,
    } = await persistentStart();
    const { designPayload, storefrontLead, sfLeadSession, logAfterGap } = await persistentMerged();
    writeTwoProjectConfig([outcome1, outcome2, outcome3]);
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
    const archSeats = view2.seats.filter((s) => s.role === "architect");
    expect(archSeats).toHaveLength(2);
    const billingArch = archSeats.find((s) => s.seat !== storefrontArch)?.seat;
    expect(billingArch).toBeDefined();

    const logAfter2 = readLog(world.acp.log);
    const pass2Log = logAfter2.slice(logAfterGap.length);
    const sessions2 = acpEvents(pass2Log).filter((e) => e.event === "session/new");
    const billingWorktree = path.join(stateRoots, "workspaces", billingArch ?? "", "billing");
    expect(sessions2, pass2Log).toEqual([
      expect.objectContaining({ seat: `acme/${billingArch}`, cwd: billingWorktree }),
    ]);
    expect(existsSync(billingWorktree)).toBe(true);

    const sfArchTells = acpPrompts(pass2Log).filter((c) => c.seat === `acme/${storefrontArch}`);
    expect(sfArchTells, pass2Log).toEqual([expect.objectContaining({ session: sfArchSession })]);
    expect(sfArchTells[0]?.prompt).toContain("- architect owes `outcome-design` on case c-000004");

    await answerJson("c-000004", storefrontArch, "design-o2", designPayload);

    const passLead2 = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passLead2.status, passLead2.stderr).toBe(0);
    const statusLead2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusLead2.status, statusLead2.stderr).toBe(0);
    expect(parseStatusView(statusLead2).seats.filter((s) => s.role === "lead")).toEqual([
      { seat: storefrontLead, role: "lead" },
    ]);
    const lead2Slice = readLog(world.acp.log).slice(logAfter2.length);
    expect(acpEvents(lead2Slice).filter((e) => e.event === "session/new")).toEqual([]);
    const sfLeadTells = acpPrompts(lead2Slice).filter((c) => c.seat === `acme/${storefrontLead}`);
    expect(sfLeadTells, lead2Slice).toEqual([expect.objectContaining({ session: sfLeadSession })]);
    expect(sfLeadTells[0]?.prompt).toContain("- lead owes `outcome-lead-answer` on case c-000004");
    await answerJson("c-000004", storefrontLead, "go-o2", { _tag: "Go", decisions: [] });
    return billingArch;
  });
  it("reuses the storefront architect and lead for a second outcome and spawns one billing architect", async () => {
    await billingArchitect();
  });

  it("refuses the storefront architect on the billing outcome and replays the two-project trail", async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, storefrontArch } = await persistentStart();
    const { designPayload, designPath } = await persistentMerged();
    const billingArch = await billingArchitect();
    const crossProjectRefused = await runTelar(
      binPath,
      ["answer", "c-000005", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${storefrontArch}` },
    );
    expect(crossProjectRefused.status).not.toBe(0);
    expect(refusalOf(crossProjectRefused)).toEqual({
      message: `seat ${storefrontArch} has no open debt on case c-000005`,
      code: "DEBT_NOT_OPEN",
    });

    await answerJson("c-000005", billingArch ?? "", "design-o3", designPayload);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });
});
