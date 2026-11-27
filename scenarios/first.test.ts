// The first real test, in the fake world: the desk orders the lead of lane op2, op opens what is
// needed, the lead answers in its turn, and the answer reaches the desk citing the order.
import { describe, expect, it } from "vitest";
import { DESK } from "telar-proto/op/trail.ts";
import { field, type SeatPolicy } from "telar-proto/op/spec.ts";
import first, { lead, user } from "../spec/first.ts";
import { world } from "./world.ts";

const ask = {
  what: "Read spec/protocols.ts and list its protocols.",
  why: "first test",
  done: "one line",
};

describe("an order to a lane's lead", () => {
  it("opens the lane and the lead's seat, and brings the answer to the desk citing the order", () => {
    const t = world(first);
    t.h.reachable = false; // nobody holds the desk: what reaches the User waits in its inbox
    t.desk();
    expect(t.e.order(DESK, "op2", ask)).toEqual({
      ok: true,
      text: "o-2 opened in l-1 (op2); its answer comes back to desk",
    });
    t.run();
    const lead = t.as("lead", "l-1");
    expect(t.h.turns[0]!.env.TELAR_SEAT).toBe(lead);
    expect(t.h.turns[0]!.reads).toEqual(["/Users/aitoroses/code/personal/guild"]); // from the spec, not the host
    expect(t.e.whoAmI(lead)).toBe("You are the lead of l-1 (lane op2), now in active. Seat s-3.");
    expect(t.e.whatDoIOwe(lead)).toContain("Order from desk (user's authority): Read spec/protocols.ts");
    expect(t.answer("lead", "l-1", { text: "lane, order" }).ok).toBe(true);
    expect(t.e.read(DESK)).toEqual([
      "[op · op2 · lead] re: «Read spec/protocols.ts and list its protocols.»\n\nlane, order",
    ]);
    expect(t.e.read(DESK)).toEqual([]); // read once
    expect(t.e.trail.findLast((x) => x.kind === "seat")).toMatchObject({
      role: "lead",
      op: "park",
    });
    expect(t.h.turns).toHaveLength(1); // the desk gets no turns; the parked lead gets none either
  });

  it("a second order to the same lane reuses the lane and gives the same lead a new turn in its session", () => {
    const t = world(first);
    t.h.reachable = false; // nobody holds the desk: what reaches the User waits in its inbox
    t.desk();
    t.e.order(DESK, "op2", ask);
    t.answer("lead", "l-1", { text: "a" });
    t.e.order(DESK, "op2", { ...ask, what: "And how many states has order?" });
    t.run();
    const seats = t.e.trail.flatMap((x) => (x.kind === "seat" && x.role === "lead" ? [`${x.op}:${x.seat}`] : []));
    expect(seats).toEqual(["open:s-3", "park:s-3", "resume:s-3"]);
    expect(t.h.turns.map((x) => x.seat)).toEqual(["s-3", "s-3"]);
    expect(t.e.trail.flatMap((x) => (x.kind === "turn" ? [x.session] : []))).toEqual(["sess-1", "sess-1"]);
  });

  it("only the desk orders: an agent's seat, a process with no seat and an order lacking fields are refused", () => {
    const t = world(first);
    t.h.reachable = false; // nobody holds the desk: what reaches the User waits in its inbox
    expect(t.e.order(DESK, "op2", ask)).toEqual({
      ok: false,
      reason: "op order runs only from a seat op knows",
    }); // no desk yet
    t.desk();
    expect(t.e.order(DESK, "op2", { what: "x" })).toEqual({
      ok: false,
      reason: "the order lacks why, done",
    });
    t.e.order(DESK, "op2", ask);
    expect(t.e.order(t.as("lead", "l-1"), "op3", ask)).toEqual({
      ok: false,
      reason: "an order carries the User's authority: it comes from the desk",
    });
    expect(t.e.order(null, "op2", ask)).toEqual({
      ok: false,
      reason: "op order runs only from a seat op knows",
    });
  });

  it("only the lead's own seat may answer", () => {
    const t = world(first);
    t.h.reachable = false; // nobody holds the desk: what reaches the User waits in its inbox
    t.desk();
    t.e.order(DESK, "op2", ask);
    expect(t.e.answer(DESK, { text: "me" })).toEqual({ ok: false, reason: "you owe nothing now" });
    expect(t.e.answer(null, { text: "me" })).toEqual({
      ok: false,
      reason: "unknown or ended seat",
    });
  });
});

describe("a seat asks", () => {
  it("the lead asks; the spec takes the question to the desk; the desk's answer reaches the lead in a new turn", () => {
    const t = world(first);
    t.h.reachable = false; // nobody holds the desk: what reaches the User waits in its inbox
    t.desk();
    t.e.order(DESK, "op2", ask);
    t.run();
    const lead = t.as("lead", "l-1");
    expect(t.e.whatDoIOwe(lead)).toContain(`to ask: op ask '{"what": "..."}'`);
    expect(t.e.ask(lead, { about: "the order", what: "One line or two?" })).toMatchObject({
      ok: true,
    });
    t.h.finish(t.h.turns[0]!.turn); // the lead ends its turn to wait
    t.run();
    const inbox = t.e.read(DESK);
    expect(inbox).toEqual([
      `The lead of lane op2 asks about the order: One line or two? Answer with {"text": "..."}. · answer: op answer '<json>' q-4`,
    ]);
    expect(t.e.answer(DESK, { text: "Two." }, "q-4")).toMatchObject({ ok: true });
    t.run();
    expect(t.h.turns).toHaveLength(2); // the answer woke the lead
    expect(t.h.turns[1]!.message).toBe("[op · op2 · desk] re: «One line or two?»\n\nTwo.");
    expect(t.answer("lead", "l-1", { text: "a\nb" }).ok).toBe(true);
    expect(t.e.read(DESK)).toEqual(["[op · op2 · lead] re: «Read spec/protocols.ts and list its protocols.»\n\na\nb"]);
  });

  it("with one way to ask, a seat need not name the subject; the desk asks nothing", () => {
    const t = world(first);
    t.h.reachable = false; // nobody holds the desk: what reaches the User waits in its inbox
    t.desk();
    t.e.order(DESK, "op2", ask);
    t.run();
    expect(t.e.ask(t.as("lead", "l-1"), { about: "my own words", what: "?" })).toMatchObject({
      ok: true,
    });
    expect(t.e.ask(DESK, { about: "the order", what: "?" })).toMatchObject({ ok: false });
  });
});

describe("what a seat may read", () => {
  it("comes from the spec: a fixed folder, or one from the case's data", () => {
    const fromData = {
      ...lead,
      seat: { ...(lead.seat as SeatPolicy), reads: [field<string>("lane")] },
    };
    const t = world({ ...first, roles: [user, fromData] });
    t.desk();
    t.e.order(DESK, "op2", ask);
    t.run();
    expect(t.h.turns[0]!.reads).toEqual(["op2"]); // the lane's own data names the folder
  });
});
