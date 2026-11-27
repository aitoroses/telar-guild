// The conformance suite: each scenario is a promise the engine keeps. The Rust op must pass the same.
import { describe, expect, it } from "vitest";
import { Engine } from "telar-proto/op/engine.ts";
import { SECRET } from "telar-proto/op/fake.ts";
import { callerOf } from "telar-proto/op/identity.ts";
import { actionSpec, bind, defineClass, installation, protocol, verdict } from "telar-proto/op/spec.ts";
import operator from "../spec/operator.ts";
import { people } from "../spec/classes.ts";
import { user } from "../spec/roles.ts";
import { readAll, runChange, world, type World } from "./world.ts";

const spec3 = {
  tickets: [
    { key: "T1", title: "one", branch: "feat/t1", blockedBy: [] },
    { key: "T2", title: "two", branch: "feat/t2", blockedBy: [] },
    { key: "T3", title: "three", branch: "feat/t3", blockedBy: ["T1", "T2"] },
  ],
  decisions: ["D1", "D2"],
};

/** You talk to the lead; the lead opens a plan; the architect accepts it. Returns the plan's id. */
function startPlan(t: World, tickets = spec3) {
  t.w.specs.set("specs/x.md", tickets);
  const lane = t.e.open("lane", { repo: "aitoroses/op" });
  t.e.user(lane, { say: "ejecuta la spec x" });
  t.answer("lead", lane, { kind: "open", protocol: "plan", data: { spec: "specs/x.md" } });
  const plan = t.lastChild(lane, "plan");
  return { lane, plan };
}

describe("you talk to the lead", () => {
  it("op tells each seat who it is, proves it by the token op gave it, and refuses a process with no seat", () => {
    const t = world();
    const lane = t.e.open("lane", { repo: "aitoroses/op" });
    t.e.user(lane, { say: "hola" });
    t.run();
    const turn = t.h.turns.at(-1)!;
    expect(turn.message).toContain("You are a seat of telar, the lead of l-1.");
    const seat = callerOf(turn.env, SECRET);
    expect(seat).toBe(t.as("lead", lane));
    expect(t.e.whoAmI(seat)).toBe("You are the lead of l-1 (lane aitoroses/op), now in active. Seat s-2.");
    expect(callerOf({ ...turn.env, TELAR_TOKEN: "0".repeat(32) }, SECRET)).toBeNull(); // a forged token
    expect(callerOf({ TELAR_SEAT: "s-2" }, SECRET)).toBeNull(); // no token
    expect(t.e.whoAmI(null)).toBe("This process holds no seat in op: it may do nothing here.");
  });

  it("your message is a debt of the lead, and its reply opens the work", () => {
    const t = world();
    const lane = t.e.open("lane", { repo: "aitoroses/op" });
    expect(t.e.owed(lane).size).toBe(0); // closing the lane is an option, not a debt
    t.e.user(lane, { say: "ejecuta la spec x" });
    expect(t.e.owed(lane).get("lead")).toEqual({ what: "reply" });
    expect(t.e.whatDoIOwe(t.as("lead", lane))).toContain("a reply to the User");
    t.w.specs.set("specs/x.md", spec3);
    expect(t.answer("lead", lane, { kind: "open", protocol: "plan", data: { spec: "specs/x.md" } }).ok).toBe(true);
    expect(t.e.owed(lane).size).toBe(0);
  });

  it("the lead may open only what its lane lets it open", () => {
    const t = world();
    const lane = t.e.open("lane", { repo: "aitoroses/op" });
    t.e.user(lane, { say: "lee esto" });
    const r = t.answer("lead", lane, { kind: "open", protocol: "reading", data: {} });
    expect(r).toEqual({ ok: false, reason: "lead may not open reading in lane" });
  });
});

describe("a plan runs its frontier on its own", () => {
  it("opens every ticket, starts those with no blockers, and the rest as their blockers close", () => {
    const t = world();
    const { plan } = startPlan(t);
    expect(t.e.stateOf(plan)).toBe("reviewing");
    t.answer("architect", plan, { verdict: "keep" });
    const [d1, d2, d3] = t.children(plan, "delivery") as [string, string, string];
    expect([t.e.stateOf(d1), t.e.stateOf(d2), t.e.stateOf(d3)]).toEqual(["design", "design", "waiting"]);

    runChange(t, d1);
    expect(t.e.stateOf(d1)).toBe("closed");
    expect(t.e.stateOf(d3)).toBe("waiting"); // T2 is still open
    runChange(t, d2);
    expect(t.e.stateOf(d3)).toBe("design");
    runChange(t, d3);
    expect(t.e.stateOf(plan)).toBe("done");
  });

  it("refuses tickets that block each other, and cancels the plan with the reason", () => {
    const t = world();
    const { plan } = startPlan(t, {
      tickets: [
        { key: "T1", title: "a", branch: "feat/a", blockedBy: ["T2"] },
        { key: "T2", title: "b", branch: "feat/b", blockedBy: ["T1"] },
      ],
      decisions: [],
    });
    t.answer("architect", plan, { verdict: "keep" });
    expect(t.e.trail.findLast((x) => x.kind === "cancelled")).toMatchObject({
      case: plan,
      why: expect.stringContaining("cycle"),
    });
  });
});

describe("a change", () => {
  it("a reader owes its verdict on its reading, and once every reader agrees the change waits only for CI", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    t.answer("builder", d, { head: "h1", title: "t" });
    expect([...t.e.owed(d).keys()]).toEqual([]); // the readers owe on their readings
    readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "ready" });
    expect(t.e.stateOf(d)).toBe("result");
    expect([...t.e.owed(d).keys()]).toEqual([]); // nobody is woken to say "change"
    const woken = t.e.log.filter((l) => l.includes("bb thread tell") && l.includes(`${d}:`));
    expect(woken).toEqual([]);
  });

  it("goes from design to closed: worktree, draft, three blind readings, merge, then released", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    runChange(t, d, { findings: true });
    expect(t.e.stateOf(d)).toBe("closed");
    const calls = t.w.calls.map((c) => c.split(" ")[0]);
    expect(calls).toEqual(
      expect.arrayContaining(["git.worktree.add", "github.pr.open-draft", "github.pr.ready", "github.pr.merge"]),
    );
    expect(t.children(d, "reading")).toHaveLength(6); // two rounds, three readings each
    expect(
      t.e.trail
        .filter((x) => x.kind === "undone" && x.case === d && x.how === "release")
        .map((x) => x.kind === "undone" && x.id),
    ).toEqual(["git.worktree.remove"]);
  });

  it("does not count CI evidence for an older head", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    t.answer("builder", d, { head: "new", title: "t" });
    readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "ready" });
    const { pr } = t.e.dataOf(d) as { pr: number };
    t.e.observe("github.pr.green", { pr, head: "old" }, true);
    expect(t.e.stateOf(d)).toBe("result");
    t.e.observe("github.pr.green", { pr, head: "new" }, true);
    expect(t.e.stateOf(d)).toBe("merged");
  });

  it("at the round limit, the lead decides; cancelling reverts the draft and releases the worktree", () => {
    const t = world();
    const { plan, lane } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    for (const head of ["a", "b", "c"]) {
      t.answer("builder", d, { head, title: "t" });
      readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "findings" });
    }
    expect(t.e.stateOf(d)).toBe("result");
    expect(t.e.owed(d).get("lead")).toEqual({
      what: "verdict",
      values: ["merge-with-exceptions", "cancel"],
    });
    expect(t.answer("lead", lane, { verdict: "cancel" }, d).ok).toBe(true);
    const undone = t.e.trail
      .filter((x) => x.kind === "undone" && x.case === d)
      .map((x) => (x.kind === "undone" ? `${x.how} ${x.id}` : ""));
    expect(undone).toEqual(["revert github.pr.close", "release git.worktree.remove"]);
  });

  it("at the round limit, the lead can merge with exceptions once CI is green", () => {
    const t = world();
    const { plan, lane } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    t.answer("builder", d, { head: "a", title: "t" });
    expect(t.answer("lead", lane, { verdict: "merge-with-exceptions" }, d).ok).toBe(false); // not before the limit
    readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "findings" });
    for (const head of ["b", "c"]) {
      t.answer("builder", d, { head, title: "t" });
      readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "findings" });
    }
    expect(t.answer("lead", lane, { verdict: "merge-with-exceptions" }, d).ok).toBe(true);
    expect(t.e.owed(d).has("lead")).toBe(false); // paid: the case now waits on CI
    expect(t.e.stateOf(d)).toBe("result"); // CI has not said green yet
    const { pr } = t.e.dataOf(d) as { pr: number };
    t.e.observe("github.pr.green", { pr, head: "c" }, true);
    expect(t.e.stateOf(d)).toBe("merged");
  });

  it("a builder sent back is told what each reader of the last round said", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    t.run();
    expect(t.e.whatDoIOwe(t.as("builder", d))).not.toContain("readers");
    t.answer("builder", d, { head: "a", title: "t" });
    readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "findings" });
    t.run();
    const owe = t.e.whatDoIOwe(t.as("builder", d));
    const reviewing = t.children(d, "reading")[2]!;
    expect(owe).toContain("The readers of the last round said:");
    expect(owe).toContain(`- reviewer (${reviewing}): findings · notes/${reviewing}.md`);
  });
});

describe("agents get told what is wrong", () => {
  it("refuses a missing field, a verdict the role does not have, and a seat that owes nothing", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    expect(t.answer("builder", d, { head: "h" })).toEqual({
      ok: false,
      reason: "result lacks title. Add it and answer again.",
    });
    t.answer("builder", d, { head: "h", title: "t" });
    const reviewing = t.children(d, "reading")[2]!;
    expect(t.answer("reviewer", reviewing, { verdict: "ok", notes: "n" })).toEqual({
      ok: false,
      reason: 'a reviewer answers ready | findings, not "ok"',
    });
    expect(t.e.whatDoIOwe(t.as("architect", plan))).toBe(
      "you owe nothing. End your turn; op gives you a new one when you owe more.",
    ); // parked
  });
});

describe("seats", () => {
  it("a fresh builder each round", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    runChange(t, d, { findings: true });
    const builders = t.e.trail.filter((x) => x.kind === "seat" && x.role === "builder" && x.op === "open");
    expect(new Set(builders.map((x) => x.kind === "seat" && x.seat)).size).toBe(2);
  });

  it("a lasting seat past its context limit is relieved when it is next woken", () => {
    const t = world();
    t.at.context = 300_000; // the lead's turns end past its limit
    const { lane } = startPlan(t);
    const first = t.as("lead", lane);
    t.at.context = 40_000;
    t.e.user(lane, { say: "¿cómo va?" });
    const leads = t.e.trail.filter((x) => x.kind === "seat" && x.role === "lead");
    expect(leads.map((x) => x.kind === "seat" && `${x.op}:${x.why.split(" ")[0]}`)).toEqual([
      "open:owes",
      "park:owes",
      "close:context",
      "open:relief",
    ]);
    expect(t.e.answer(first, { kind: "answer", text: "va bien" })).toEqual({
      ok: false,
      reason: "unknown or ended seat",
    });
    expect(t.answer("lead", lane, { kind: "answer", text: "va bien" }).ok).toBe(true);
  });

  it("a seat opens on the first runtime under its cap, and new caps apply at the next seat", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.w.quotas.set("primary", 0.97);
    t.answer("architect", d, { verdict: "keep" });
    const spawned = () => t.e.trail.findLast((x) => x.kind === "seat" && x.role === "builder" && x.op === "open");
    expect(spawned()).toMatchObject({ runtime: "bb.gemini.default" });
    t.answer("builder", d, { head: "h", title: "t" });
    t.e.applyCaps({ primary: 0.99 });
    readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "findings" });
    expect(spawned()).toMatchObject({ runtime: "bb.acp-claude.primary" });
  });

  it("a blind reading sees its own case and its order, never a sibling", () => {
    const t = world();
    const { plan } = startPlan(t, { tickets: [spec3.tickets[0]!], decisions: [] });
    t.answer("architect", plan, { verdict: "keep" });
    const d = t.children(plan, "delivery")[0]!;
    t.answer("architect", d, { verdict: "keep" });
    t.answer("builder", d, { head: "h", title: "t" });
    const [byArchitect, , byReviewer] = t.children(d, "reading") as [string, string, string];
    const reviewer = t.as("reviewer", byReviewer);
    expect(t.e.show(byReviewer, reviewer)).toContain("is in reading");
    expect(t.e.show(d, reviewer)).toContain("is in result");
    expect(t.e.show(byArchitect, reviewer)).toContain("refused: a blind reading");
  });
});

describe("classes", () => {
  it("an action of a class that needs the User waits for the User's yes, then runs once", () => {
    const send = bind(actionSpec<{ text: string }>("slack.send", { revert: "impossible" }), people);
    const announce = protocol({
      name: "announce",
      version: 1,
      states: ["draft", "sent"],
      start: "draft",
      final: ["sent"],
      steps: [{ from: "draft", to: "sent", then: [send({ text: "hola" })] }],
    });
    const governing = defineClass("spec-change", { requires: [verdict(user, "yes")] });
    const t = world(
      installation({
        name: "x",
        governedBy: governing,
        roles: [user],
        root: announce,
        protocols: [announce],
      }),
    );
    const id = t.e.open("announce", {});
    expect(t.e.owed(id).get("user")).toEqual({ what: "verdict", values: ["yes"] });
    expect(t.w.calls).toEqual([]);
    expect(t.e.user(id, { verdict: "no" }).ok).toBe(false);
    expect(t.e.user(id, { verdict: "yes" }).ok).toBe(true);
    expect(t.e.stateOf(id)).toBe("sent");
    expect(t.w.calls).toEqual(['slack.send {"text":"hola"}']);
  });
});

describe("the trail is the only state", () => {
  it("replaying it rebuilds every case, running nothing", () => {
    const t = world();
    const { plan } = startPlan(t);
    t.answer("architect", plan, { verdict: "keep" });
    for (const d of t.children(plan, "delivery").slice(0, 2)) runChange(t, d, { findings: d.endsWith("1") });
    const calls = t.w.calls.length;
    const replayed = new Engine(operator, t.w);
    replayed.load(t.e.trail, t.e.log);
    for (const id of t.e.ids()) expect(replayed.stateOf(id)).toBe(t.e.stateOf(id));
    for (const id of t.e.ids()) expect(replayed.dataOf(id)).toEqual(t.e.dataOf(id));
    expect(t.w.calls.length).toBe(calls);
  });
});

describe("readers", () => {
  it("each reader works in its own checkout of the head and is told which verdicts it may give", () => {
    const t = world();
    const { plan } = startPlan(t, {
      tickets: [{ key: "T1", title: "one", branch: "feat/t1", blockedBy: [] }],
      decisions: [],
    });
    t.answer("architect", plan, { verdict: "keep" });
    const [d] = t.children(plan, "delivery") as [string];
    t.answer("architect", d, { verdict: "keep" });
    t.answer("builder", d, { head: "h1", title: "t" });
    t.run();
    const verifier = t.as("verifier", t.children(d, "reading")[1]!);
    const turn = t.h.turns.findLast((x) => x.seat === verifier)!;
    expect(turn.cwd).toBe("/work/h1"); // its checkout, not the builder's worktree
    expect(turn.message).toContain("findings (verdict: proved | not-proved, notes)");
    expect(t.w.calls.filter((c) => c.startsWith("git.worktree.detached"))).toHaveLength(3);
  });
});

describe("checks", () => {
  it("op asks the host only for the checks a case waits on now, and writes down those that hold", () => {
    const t = world();
    const { plan } = startPlan(t, {
      tickets: [{ key: "T1", title: "one", branch: "feat/t1", blockedBy: [] }],
      decisions: [],
    });
    t.answer("architect", plan, { verdict: "keep" });
    const [d] = t.children(plan, "delivery") as [string];
    t.answer("architect", d, { verdict: "keep" });
    t.answer("builder", d, { head: "h1", title: "t" });
    readAll(t, d, { architect: "keep", verifier: "proved", reviewer: "ready" });
    expect(t.e.stateOf(d)).toBe("result"); // green not seen yet
    expect(t.h.asked.at(-1)).toBe('github.pr.green {"pr":101,"head":"h1"}');
    t.h.holds = (id) => id === "github.pr.green";
    t.run();
    expect(t.e.stateOf(d)).toBe("merged");
    t.h.holds = () => true;
    t.run();
    expect(t.e.stateOf(d)).toBe("closed");
    expect(t.h.asked.filter((x) => x.startsWith("lane.seen-in-production"))).not.toHaveLength(0);
    expect(new Set(t.h.asked.map((x) => x.split(" ")[0]))).toEqual(
      new Set(["github.pr.green", "lane.seen-in-production"]),
    );
  });

  it("a check reaches only the cases that could need it", () => {
    const t = world();
    const lanes = [1, 2, 3].map((i) => t.e.open("lane", { repo: `r${i}` }));
    const before = t.e.trail.length;
    t.e.observe("github.pr.green", { pr: 7, head: "h" }, true);
    expect(t.e.trail.slice(before).filter((x) => x.kind === "event")).toEqual([]);
    expect(lanes.map((l) => t.e.stateOf(l))).toEqual(["active", "active", "active"]);
  });
});
