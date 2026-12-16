import { GO } from "./lib/delivery-decisions.ts";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { acpPrompts, readLog } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  HOST_SIZE_REFERENCE,
  checkpoint,
  createHostScratch,
  openingWorld,
  refusalOf,
  runTelar,
  seatOf,
  stuckCases,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-escalations-and-consult-");

const designedForEscalation = async (tag: string) => {
  const binPath = inject("telarBin");
  const outcome = {
    project: "storefront",
    title: "Escalation pause and wake",
    doneWhen: "Escalation pauses lead debts without stuck cases",
    subtraction: "Remove duplicate escalation path.",
  };
  const world = openingWorld(scratch, tag, [outcome], inject("checkedRoot"), {
    area: { manual: true },
    "chief-of-staff": { manual: true },
    architect: { manual: true },
    builder: { manual: true },
    reviewer: { manual: true },
    user: { manual: true },
  });

  const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
    const p = path.join(world.root, `${name}.json`);
    writeFileSync(p, JSON.stringify(payload));
    return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${seat}`,
    });
  };

  const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
  expect(pass1.status, pass1.stderr).toBe(0);
  const view1 = parseStatusView(
    await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
  );
  const cosSeat = seatOf(view1, "chief-of-staff");
  const archSeat = seatOf(view1, "architect");

  const designed = await answerJson("c-000002", archSeat, "design", {
    _tag: "Design",
    decisions: [],
    summary: "Small change",
    removes: "Old helper",
    plan: [{ title: "Clean up helper", estLines: 20 }],
    estimatedLines: 20,
    sizeReference: HOST_SIZE_REFERENCE,
    changeKind: "same-shape",
    invariants: ["Existing behavior outside the change stays the same"],
    outOfScope: [],
  });
  expect(designed.status, designed.stderr).toBe(0);
  return { world, cosSeat, archSeat, answerJson };
};

describe("guild host: escalations and consults waiting on escalations", () => {
  const escDesigned = checkpoint(() => designedForEscalation("host-escalation-no-stuck-seats"));
  it("seats the chief of staff and architect and records the architect's design before an escalation", async () => {
    await escDesigned();
  });

  const escNoStuck = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, answerJson } = await escDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const view2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const leadSeat = seatOf(view2, "lead");

    const escalated = await answerJson("c-000002", leadSeat, "esc-1", {
      _tag: "LeadEscalation",
      title: "Proceed with cleanup?",
      doneWhen: "Chief of staff confirms",
      area: "web",
      question: "Should we proceed with this cleanup now?",
    });
    expect(escalated.status, escalated.stderr).toBe(0);

    const leadShowOpen = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(leadShowOpen.status, leadShowOpen.stderr).toBe(0);
    expect(JSON.parse(leadShowOpen.stdout)).toMatchObject({ debts: [] });

    const duplicate = await answerJson("c-000002", leadSeat, "esc-dup", {
      _tag: "LeadEscalation",
      title: "Duplicate escalation",
      doneWhen: "Never opened",
      area: "web",
      question: "Duplicate question?",
    });
    expect(duplicate.status).not.toBe(0);
    expect(refusalOf(duplicate)?.code).toBe("DEBT_NOT_OPEN");
    return { world, cosSeat, leadSeat, answerJson };
  });
  it("opens a lead escalation that clears the lead's debts and refuses a duplicate escalation", async () => {
    await escNoStuck();
  });

  it("clears lead debts and avoids stuck cases while an escalation is open, then wakes lead cleanly on CloseRequest", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, leadSeat, answerJson } = await escNoStuck();
    const logBeforePass3 = readLog(world.acp.log);
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const pass3Log = readLog(world.acp.log).slice(logBeforePass3.length);
    expect(acpPrompts(pass3Log)).toEqual([]);

    const closedEsc = await answerJson("c-000003", cosSeat, "close-esc", {
      _tag: "CloseRequest",
      reason: "Yes, proceed now.",
    });
    expect(closedEsc.status, closedEsc.stderr).toBe(0);

    const leadShowAfter = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(leadShowAfter.status, leadShowAfter.stderr).toBe(0);
    expect(JSON.parse(leadShowAfter.stdout)).toMatchObject({
      debts: [{ case: "c-000002", shape: "outcome-lead-answer", waiting: true }],
    });

    const logBeforePass4 = readLog(world.acp.log);
    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const pass4Log = readLog(world.acp.log).slice(logBeforePass4.length);
    const leadTells = acpPrompts(pass4Log).filter((c) => c.seat === `acme/${leadSeat}`);
    expect(leadTells, pass4Log).toHaveLength(1);
    expect(leadTells[0]?.prompt).toContain("- lead owes `outcome-lead-answer` on case c-000002");
  });

  // The lead's forwarded consult waits on the escalation it opened via telar wait.
  const consultDesigned = checkpoint(() => designedForEscalation("host-consult-waits-escalation"));
  it("seats the chief of staff and architect and records the design before a consult waits on an escalation", async () => {
    await consultDesigned();
  });

  const consultForwarded = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, archSeat, answerJson } = await consultDesigned();
    const host = async () => {
      const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(pass.status, pass.stderr).toBe(0);
      const status = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(status.status, status.stderr).toBe(0);
      return parseStatusView(status);
    };
    const ok = async (caseId: string, seat: string, name: string, payload: object) => {
      const answered = await answerJson(caseId, seat, name, payload);
      expect(answered.status, answered.stderr).toBe(0);
    };
    const leadSeat = seatOf(await host(), "lead");
    await ok("c-000002", leadSeat, "go", GO);
    const builderSeat = seatOf(await host(), "builder");
    await ok("c-000002", builderSeat, "ask", {
      _tag: "Ask",
      questions: [{ id: "q1", prompt: "Keep the helper?", options: [], multiSelect: false }],
    });
    await ok("c-000003", archSeat, "forward", { _tag: "Forward", decisions: [] });
    return { world, cosSeat, leadSeat, answerJson, host, ok };
  });
  it("forwards the builder's consult to the lead before waiting on an escalation", async () => {
    await consultForwarded();
  });

  const consultWaiting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, leadSeat, answerJson, host, ok } = await consultForwarded();
    await ok("c-000002", leadSeat, "escalate", {
      _tag: "LeadEscalation",
      title: "Keep the helper?",
      doneWhen: "The User decides",
      area: "web",
      question: "Should the helper stay?",
    });
    const waited = await runTelar(
      binPath,
      [
        "wait",
        "c-000003",
        "--on",
        "c-000004",
        "--reason",
        "The answer is the User's decision on the escalation",
      ],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${leadSeat}` },
    );
    expect(waited.status, `${waited.stdout}\n${waited.stderr}`).toBe(0);

    const logBefore = readLog(world.acp.log);
    await host();
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const passLog = readLog(world.acp.log).slice(logBefore.length);
    expect(acpPrompts(passLog).filter((c) => c.seat === `acme/${leadSeat}`)).toEqual([]);
    return { world, cosSeat, leadSeat, answerJson, host };
  });
  it("tells the lead nothing and marks no case stuck while its consult waits on an open escalation", async () => {
    await consultWaiting();
  });

  it("wakes the lead once with its consult when the waited escalation closes", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, leadSeat, answerJson, host } = await consultWaiting();
    const closed = await answerJson("c-000004", cosSeat, "close", {
      _tag: "CloseRequest",
      reason: "Keep the helper.",
    });
    expect(closed.status, closed.stderr).toBe(0);
    const logBefore = readLog(world.acp.log);
    await host();
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const passLog = readLog(world.acp.log).slice(logBefore.length);
    const leadTells = acpPrompts(passLog).filter((c) => c.seat === `acme/${leadSeat}`);
    expect(leadTells, passLog).toHaveLength(1);
    expect(leadTells[0]?.prompt).toContain("- lead owes `consult-answer` on case c-000003");
  });
});
