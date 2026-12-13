import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { acpEvents, acpSessionSeats, readLog } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  seatOf,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-design-size-");

describe("guild host: design-size review, 1-turn USD, and worktree cleanup", () => {
  const b2aReviewerSeated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Large single-turn design-size review",
      doneWhen: "Design sized",
      subtraction: "Remove legacy adapter.",
    };
    const world = openingWorld(scratch, "b2a-single-turn", [outcome], inject("checkedRoot"), {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      architect: { manual: true },
      lead: { manual: true },
    });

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

    const designPath = path.join(world.root, "large-design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Rewrite storefront handlers within existing boundaries",
        removes: "Legacy handler switch",
        plan: [
          { title: "Rewrite part A", estLines: 650 },
          { title: "Rewrite part B", estLines: 550 },
        ],
        estimatedLines: 1200,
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
    const revSeat = seatOf(parseStatusView(status2), "reviewer");
    return { world, revSeat };
  });
  it("seats the design-size reviewer on a large design (B2a)", async () => {
    await b2aReviewerSeated();
  });

  it("ends the reviewer seat on its judgment and captures its 1-turn case-bound USD (B2a)", async () => {
    const binPath = inject("telarBin");
    const { world, revSeat } = await b2aReviewerSeated();
    const judgePath = path.join(world.root, "judge-one.json");
    writeFileSync(
      judgePath,
      JSON.stringify({
        option: "one",
        probability: 0.95,
        cost: 0.002,
        rationale: "Cohesive change; fits as one PR.",
        evidence: [
          {
            kind: "pull-request",
            id: "488",
            title: "Merged PR 488 of the same kind: 112 production lines",
          },
        ],
      }),
    );
    const judged = await runTelar(
      binPath,
      ["answer", "c-000003", judgePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${revSeat}` },
    );
    expect(judged.status, judged.stderr).toBe(0);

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
    expect(parseStatusView(status3).seats.find((s) => s.seat === revSeat)).toBeUndefined();

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    const turn = { key: "c-000003", keyKind: "case", seat: revSeat, model: "model-a" };
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ ...turn, measure: "usd", value: 0.006 }),
        expect.objectContaining({ ...turn, measure: "tokens-input", value: 1000 }),
        expect.objectContaining({ ...turn, measure: "tokens-output", value: 200 }),
      ]),
    );
  });

  const designSizeDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Design size worktree check",
      doneWhen: "Design sized in repo checkout",
      subtraction: "Remove legacy module.",
    };
    const world = openingWorld(
      scratch,
      "b4-design-size-worktree",
      [outcome],
      inject("checkedRoot"),
      {
        area: { manual: true },
        builder: { manual: true },
        user: { manual: true },
      },
    );

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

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

    await answerJson("c-000002", archSeat, "small-design", {
      _tag: "Design",
      decisions: [],
      summary: "Initial small design",
      removes: "Legacy helper",
      plan: [{ title: "Small change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, answerJson, archSeat };
  });
  it("seats the architect on a local storefront repo and records its small design (B4)", async () => {
    await designSizeDesigned();
  });

  const designSizeLead = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, archSeat } = await designSizeDesigned();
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
    expect(acpSessionSeats(readLog(world.acp.log))).toContain(`acme/${leadSeat}`);

    await answerJson("c-000002", leadSeat, "reopen-design", {
      _tag: "ReopenDesign",
      decisions: [],
      findings: [
        {
          title: "Include full migration",
          detail: "Cover all call sites in the design.",
          evidence: [],
        },
      ],
    });
    await answerJson("c-000002", archSeat, "large-redesign", {
      _tag: "Design",
      decisions: [],
      summary: "Full migration across storefront",
      removes: "All legacy call sites",
      plan: [
        { title: "Migrate handlers", estLines: 650 },
        { title: "Migrate tests", estLines: 550 },
      ],
      estimatedLines: 1200,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, answerJson };
  });
  it("starts the lead's session after the small design and records a reopened large redesign (B4)", async () => {
    await designSizeLead();
  });

  it("starts the design-size reviewer's session in a project worktree and removes the worktree on seat end (B4)", async () => {
    const binPath = inject("telarBin");
    const { world, answerJson } = await designSizeLead();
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
    const revSeat = seatOf(parseStatusView(status3), "reviewer");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const revWorktree = path.join(stateRoots, "workspaces", revSeat, "storefront");
    const revSessions = acpEvents(readLog(world.acp.log)).filter(
      (e) => e.event === "session/new" && e.seat === `acme/${revSeat}`,
    );
    expect(revSessions.map((e) => e.cwd)).toEqual([revWorktree]);
    expect(existsSync(revWorktree)).toBe(true);

    await answerJson("c-000003", revSeat, "judge-one", {
      option: "one",
      probability: 0.95,
      cost: 0.002,
      rationale: "Fits as one coherent PR.",
      evidence: [
        {
          kind: "pull-request",
          id: "488",
          title: "Merged PR 488 of the same kind: 112 production lines",
        },
      ],
    });

    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    expect(existsSync(revWorktree)).toBe(false);
  });

  // A same-shape outcome designed by the architect, its chief of staff and lead to be seated.
});
