import { GO, REDESIGN_REASON } from "./lib/delivery-decisions.ts";
import { existsSync, realpathSync, writeFileSync } from "node:fs";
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

const scratch = realpathSync(createHostScratch("host-design-size-"));

const seatAfterPass = async (world: ReturnType<typeof openingWorld>, role: string) => {
  const bin = inject("telarBin");
  const pass = await runTelar(bin, ["host", "--once"], world.config, world.home, world.env);
  expect(pass.status, pass.stderr).toBe(0);
  const status = await runTelar(bin, ["status", "--json"], world.config, world.home, world.env);
  expect(status.status, status.stderr).toBe(0);
  return seatOf(parseStatusView(status), role);
};

describe("guild host: large designs, 1-turn USD, and worktree cleanup", () => {
  const largeResult = {
    _tag: "Built",
    decisions: [],
    repo: "storefront",
    head: "head-a",
    prodChangedLines: 4620,
    totalChangedLines: 5100,
    removedLines: 30,
    realStartCheck: { command: "just check", result: "passed" },
  };
  const ready = { _tag: "Ready", findings: [], testFindings: [], priorResolutions: [] };
  const largeDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Large cohesive design",
      doneWhen: "Design accepted",
      subtraction: "Remove legacy adapter.",
    };
    const world = openingWorld(scratch, "b2a-single-turn", [outcome], inject("checkedRoot"), {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      architect: { manual: true },
      lead: { manual: true },
      builder: { manual: true },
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
    expect(parseStatusView(status2).seats.some((s) => s.role === "reviewer")).toBe(false);
    const leadSeat = seatOf(parseStatusView(status2), "lead");
    const submit = async (seat: string, payload: object) => {
      const file = path.join(world.root, "result.json");
      writeFileSync(file, JSON.stringify(payload));
      const answer = await runTelar(
        binPath,
        ["answer", "c-000002", file],
        world.config,
        world.home,
        { ...world.env, TELAR_SEAT: `acme/${seat}` },
      );
      expect(answer.status, answer.stderr).toBe(0);
    };
    await submit(leadSeat, GO);
    return { world, submit };
  });
  it("keeps a large design with the lead and opens no sizing judgment", async () => {
    await largeDesigned();
  });
  const resultSubmitted = checkpoint(async () => {
    const { world, submit } = await largeDesigned();
    const builderSeat = await seatAfterPass(world, "builder");
    await submit(builderSeat, largeResult);
    return { world, revSeat: await seatAfterPass(world, "reviewer") };
  });
  it("starts the reviewer on the actual result even above the estimate", async () => {
    await resultSubmitted();
  });
  it("ends the reviewer seat and captures its 1-turn case-bound USD", async () => {
    const binPath = inject("telarBin");
    const { world, revSeat } = await resultSubmitted();
    const judgePath = path.join(world.root, "review-ready.json");
    writeFileSync(judgePath, JSON.stringify(ready));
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
      doneWhen: "Design accepted in repo checkout",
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
      decisions: REDESIGN_REASON,
      findings: [
        {
          title: "Include full migration",
          kind: "contract-violation",
          basis: "Migrate every caller",
          impact: "Remaining callers still need the old path",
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
    await answerJson("c-000002", leadSeat, "go", GO);
    return { world, answerJson };
  });
  it("starts the lead's session after the small design and records a reopened large redesign (B4)", async () => {
    await designSizeLead();
  });

  const redesignedBuilt = checkpoint(async () => {
    const { world, answerJson } = await designSizeLead();
    const builder = await seatAfterPass(world, "builder");
    await answerJson("c-000002", builder, "built", largeResult);
    return { world, answerJson };
  });
  it("delivers the redesigned result with one builder", async () => {
    await redesignedBuilt();
  });
  it("starts the result reviewer's session in a project worktree and removes the worktree on seat end (B4)", async () => {
    const binPath = inject("telarBin");
    const { world, answerJson } = await redesignedBuilt();
    const revSeat = await seatAfterPass(world, "reviewer");
    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const revWorktree = path.join(stateRoots, "workspaces", revSeat, "storefront");
    const revSessions = acpEvents(readLog(world.acp.log)).filter(
      (e) => e.event === "session/new" && e.seat === `acme/${revSeat}`,
    );
    expect(revSessions.map((e) => e.cwd)).toEqual([revWorktree]);
    expect(existsSync(revWorktree)).toBe(true);

    await answerJson("c-000003", revSeat, "review-ready", ready);
    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    expect(existsSync(revWorktree)).toBe(false);
  });

  // A same-shape outcome designed by the architect, its chief of staff and lead to be seated.
});
