// The User at the wheel: several lanes at once, follow-ups, and questions that cross other work.
// Whoever holds the desk is woken with what reached the User; nobody polls.
import { describe, expect, it } from "vitest";
import { DESK } from "telar-proto/op/trail.ts";
import first from "../spec/first.ts";
import team from "../spec/team.ts";
import { world } from "./world.ts";

const order = (what: string) => ({ what, why: "experiment", done: "one line" });

describe("the User at the wheel", () => {
  it("two lanes at once: each gets its own lead, and both answers wake the desk, each marked with its lane", () => {
    const t = world(first);
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.e.order(DESK, "beta", order("B?"));
    t.run();
    expect(t.h.turns.map((x) => x.seat)).toEqual(["s-3", "s-6"]); // two seats, two turns, at once
    t.answer("lead", "l-4", { text: "B." });
    t.answer("lead", "l-1", { text: "A." });
    expect(t.h.woken).toEqual(["[op · beta · lead] re: «B?»\n\nB.", "[op · alpha · lead] re: «A?»\n\nA."]);
    expect(t.e.peek(DESK)).toEqual([]); // what woke the desk counts as read
  });

  it("a follow-up: the desk says more to a lane, the lead replies, and the reply wakes the desk", () => {
    const t = world(first);
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.answer("lead", "l-1", { text: "A." });
    expect(t.e.tell(DESK, "alpha", "¿y además?")).toEqual({
      ok: true,
      text: "said to the lead of l-1 (alpha)",
    });
    t.run();
    expect(t.h.turns.at(-1)!.message).toBe(
      "You owe l-1: a reply to the User. Run `op` to see it; answer with `op answer '<json>' l-1`.\n\n---\n\nThe User says: ¿y además?",
    );
    t.answer("lead", "l-1", { kind: "answer", text: "Además, B." });
    expect(t.h.woken.at(-1)).toBe("[op · alpha · lead] Además, B.");
    expect(t.e.tell(DESK, "gamma", "hola")).toEqual({
      ok: false,
      reason: "no open case gamma: op order gamma <file> opens one",
    });
    expect(t.e.tell(t.as("lead", "l-1"), "alpha", "x")).toMatchObject({ ok: false });
  });

  it("a question waits while other work goes on: a second order is answered first, then the first once the desk answers", () => {
    const t = world(first);
    t.desk();
    t.e.order(DESK, "alpha", order("first?"));
    t.run();
    t.e.ask(t.as("lead", "l-1"), { about: "the order", what: "which part?" });
    t.h.finish(t.h.turns[0]!.turn);
    t.run();
    expect(t.h.woken.at(-1)).toContain("asks about the order: which part?");
    t.e.order(DESK, "alpha", order("second?"));
    t.run();
    expect(t.h.turns.at(-1)!.message).toBe(
      "You owe o-5: answer (text). Run `op` to see it; answer with `op answer '<json>' o-5`.",
    ); // the new debt reaches the lead
    t.answer("lead", "l-1", { text: "second done" }, "o-5");
    expect(t.h.woken.at(-1)).toBe("[op · alpha · lead] re: «second?»\n\nsecond done");
    t.e.answer(DESK, { text: "the first part" }, "q-4");
    t.run();
    expect(t.h.turns.at(-1)!.message).toBe("[op · alpha · desk] re: «which part?»\n\nthe first part");
    t.answer("lead", "l-1", { text: "first done" });
    expect(t.h.woken.at(-1)).toBe("[op · alpha · lead] re: «first?»\n\nfirst done");
  });

  it("with nobody to wake, what reached the User waits in the inbox", () => {
    const t = world(first);
    t.h.reachable = false;
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.answer("lead", "l-1", { text: "A." });
    expect(t.e.read(DESK)).toEqual(["[op · alpha · lead] re: «A?»\n\nA."]);
  });
});

describe("a lead with a helper", () => {
  it("the lead hands a task; the helper's question goes to the lead, not the User; the result comes back to the lead", () => {
    const t = world(team);
    t.desk();
    t.e.order(DESK, "alpha", order("Summarize two files."));
    t.run();
    const lead = t.as("lead", "l-1");
    expect(t.e.whatDoIOwe(lead)).toContain(`to hand work on: op open task '{"task": "..."}'`);
    // Found on claude -p: the lead opened a task with another field, and the helper got "undefined".
    expect(t.e.openAs(lead, "task", { summary: "x" })).toEqual({
      ok: false,
      reason: `a task needs task: op open task '{"task": "..."}'`,
    });
    expect(t.e.openAs(lead, "task", { task: "Summarize turns.ts." })).toMatchObject({ ok: true });
    expect(t.e.openAs(lead, "order", { what: "x" })).toEqual({
      ok: false,
      reason: "a lead may open task here",
    });
    t.h.finish(t.h.turns[0]!.turn);
    t.run();
    const helper = t.as("helper", "t-4");
    expect(t.h.turns.at(-1)!.env.TELAR_SEAT).toBe(helper);
    // run8: a helper named what its question was about in its own words; with one way to ask, it still asks
    expect(t.e.ask(helper, { about: "t-4 summary", what: "One line?" })).toMatchObject({
      ok: true,
    });
    t.h.finish(t.h.turns.at(-1)!.turn);
    t.run();
    expect(t.h.turns.at(-1)!.seat).toBe(lead); // the question woke the lead
    expect(t.h.turns.at(-1)!.message).toContain("You owe q-6: answer (text)");
    expect(t.h.woken).toEqual([]); // nothing reached the User
    // Found on claude -p: the lead owes the order and the question; an answer with no case was paid to the order.
    expect(t.e.answer(lead, { text: "yes" })).toEqual({
      ok: false,
      reason: "you owe on o-2 and q-6: name the case, op answer '<json>' <case>",
    });
    expect(t.e.whatDoIOwe(lead)).toContain("you owe these 2:\n- o-2: answer (text)");
    t.answer("lead", "l-1", { text: "Yes, one line." }, "q-6");
    expect(t.h.turns.at(-1)!.message).toBe("[op · alpha · lead] re: «One line?»\n\nYes, one line.");
    t.answer("helper", "t-4", { text: "turns.ts runs turns." });
    expect(t.h.turns.at(-1)!.message).toBe("[op · alpha · helper] re: «Summarize turns.ts.»\n\nturns.ts runs turns.");
    t.answer("lead", "l-1", { text: "Done: turns.ts runs turns." }, "o-2");
    expect(t.h.woken).toEqual(["[op · alpha · lead] re: «Summarize two files.»\n\nDone: turns.ts runs turns."]);
  });
});

describe("failures and relief", () => {
  it("a turn whose process dies is tried again with the same messages, in the same session", () => {
    const t = world(first);
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.run();
    t.h.lost.add(t.h.turns[0]!.turn);
    t.run();
    expect(t.h.turns).toHaveLength(2);
    expect(t.h.turns[1]!.message).toBe(t.h.turns[0]!.message);
    const sessions = t.e.trail.flatMap((x) => (x.kind === "turn" ? [x.session] : []));
    expect(sessions[1]).toBe(sessions[0]);
  });

  it("a seat that fails twice in a row tells the desk, and what the User says gives it a new try", () => {
    const t = world(first);
    t.h.reachable = false;
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.run();
    t.h.finish(t.h.turns[0]!.turn, { exit: 143 });
    t.run();
    expect(t.e.read(DESK)).toEqual([]); // one failure is tried again, not reported
    t.h.lost.add(t.h.turns[1]!.turn);
    t.run();
    const [stuck] = t.e.read(DESK);
    expect(stuck).toContain(
      "[op · alpha · op] the lead (s-3) failed 2 turns in a row (exit 143; -1, lost: its process ended and left no result)",
    );
    expect(stuck).toContain("op say alpha <text>");
    t.e.tell(DESK, "alpha", "inténtalo otra vez");
    t.run();
    expect(t.h.turns).toHaveLength(3);
  });

  it("a helper that fails twice is named by its case, and op say on that case reaches it", () => {
    const t = world(team);
    t.h.reachable = false;
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.run();
    t.e.openAs(t.as("lead", "l-1"), "task", { task: "Summarize a file" });
    t.run();
    const helper = t.as("helper", "t-4");
    const turns = () => t.h.turns.filter((x) => x.seat === helper);
    t.h.finish(turns()[0]!.turn, { exit: 1 });
    t.run();
    t.h.finish(turns()[1]!.turn, { exit: 1 });
    t.run();
    expect(t.e.read(DESK).at(-1)).toContain(
      "the helper (s-5) failed 2 turns in a row (exit 1; 1) and waits. op say t-4 <text>",
    );
    expect(t.e.tell(DESK, "t-4", "try again")).toMatchObject({ ok: true });
    t.run();
    expect(turns()).toHaveLength(3);
    expect(turns()[2]!.message).toContain("The User says: try again");
  });

  it("a lane past its budget starts no more turns and tells the desk; op budget lets it go on", () => {
    const t = world(first);
    t.h.reachable = false;
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    expect(t.e.budget(DESK, "alpha", 0.15)).toEqual({
      ok: true,
      text: "alpha may spend 0.15 USD; it has spent 0.00",
    });
    t.run();
    t.h.finish(t.h.turns[0]!.turn, { usd: 0.1 });
    t.e.tell(DESK, "alpha", "one more thing");
    t.run();
    t.h.finish(t.h.turns[1]!.turn, { usd: 0.1 });
    t.run();
    expect(t.e.read(DESK).at(-1)).toBe(
      "[op · alpha · op] alpha spent 0.20 of its 0.15 USD and starts no more turns. op budget alpha <usd> lets it go on.",
    );
    t.e.tell(DESK, "alpha", "and another");
    t.run();
    expect(t.h.turns).toHaveLength(2); // over budget: the message waits
    t.e.budget(DESK, "alpha", 1);
    t.run();
    expect(t.h.turns).toHaveLength(3);
    expect(t.h.turns[2]!.message).toContain("The User says: and another");
  });

  it("a seat that ends its turn still owing is reminded once; a second such turn reaches the desk", () => {
    const t = world(first);
    t.h.reachable = false;
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.run();
    t.h.finish(t.h.turns[0]!.turn); // it ended without answering
    t.run();
    expect(t.h.turns).toHaveLength(2);
    expect(t.h.turns[1]!.message).toBe(
      "Your turn ended and you still owe o-2: answer (text). Pay it now with op answer '<json>' <case>, or op ask if something blocks you.",
    );
    t.h.finish(t.h.turns[1]!.turn);
    t.run();
    expect(t.h.turns).toHaveLength(2);
    expect(t.e.read(DESK).at(-1)).toBe(
      "[op · alpha · op] the lead (s-3) ended two turns still owing o-2: answer (text), and waits. op say alpha <text> gives it a new try.",
    );
  });

  it("a seat that waits for the answer to its own question is not reminded", () => {
    const t = world(first);
    t.h.reachable = false;
    t.desk();
    t.e.order(DESK, "alpha", order("A?"));
    t.run();
    t.e.ask(t.as("lead", "l-1"), { what: "which?" });
    t.h.finish(t.h.turns[0]!.turn);
    t.run();
    expect(t.h.turns).toHaveLength(1);
  });

  it("the seat that takes over is told the work done before it: each order, and what was answered", () => {
    // run 10: s-5 took over from s-3 and could not say what s-3 had quoted in the order before
    const t = world(first);
    t.desk();
    t.e.order(DESK, "alpha", order("Quote the first line of roles/lead.md."));
    t.at.context = 300_000;
    t.answer("lead", "l-1", { text: "# Lead" }, "o-2");
    t.e.order(DESK, "alpha", order("Which file did you quote, and what did it say?"));
    t.run();
    const handover = t.h.turns.at(-1)!.message;
    expect(t.h.turns.at(-1)!.seat).toBe("s-5");
    expect(handover).toContain("o-2 (order): «Quote the first line of roles/lead.md.» → you answered: # Lead");
    expect(handover).not.toContain("got: You are a seat of telar"); // its own brief tells the new seat nothing
  });

  it("a lead past its context is relieved by a fresh seat that is told what it still owes", () => {
    const t = world(first);
    t.desk();
    t.at.context = 300_000;
    t.e.order(DESK, "alpha", order("A?"));
    t.run();
    t.e.ask(t.as("lead", "l-1"), { about: "the order", what: "which?" }); // it still owes the order
    t.h.finish(t.h.turns[0]!.turn, { context: 300_000 });
    t.run();
    const seats = t.e.trail.flatMap((x) => (x.kind === "seat" && x.role === "lead" ? [`${x.op}:${x.seat}`] : []));
    expect(seats).toEqual(["open:s-3", "close:s-3", "open:s-5"]);
    expect(t.h.turns.at(-1)!.seat).toBe("s-5");
    const handover = t.h.turns.at(-1)!.message;
    expect(handover).toContain("You take over from seat s-3, whose context was full.");
    expect(handover).toContain("- waits for the answer to q-4 (question): which?");
    expect(handover).toContain("Now you owe o-2: answer (text).");
    t.h.finish(t.h.turns.at(-1)!.turn, { context: 40_000 });
    t.e.answer(DESK, { text: "this one" }, "q-4"); // the answer was meant for s-3
    t.run();
    expect(t.h.turns.at(-1)!.seat).toBe("s-5");
    expect(t.h.turns.at(-1)!.message).toBe("[op · alpha · desk] re: «which?»\n\nthis one");
  });
});
