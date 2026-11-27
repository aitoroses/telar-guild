// The journal: op takes up the trail as it happened, so what a past op did stays true whatever the code
// says today, and an op that takes it up goes on exactly as the one that wrote it.
import { describe, expect, it } from "vitest";
import { Engine } from "telar-proto/op/engine.ts";
import { DESK, turnsRunning } from "telar-proto/op/trail.ts";
import team, { order as orderCase } from "../spec/team.ts";
import { runChange, world, type World } from "./world.ts";

const order = { what: "Summarize a file.", why: "test", done: "One line." };

describe("the journal", () => {
  it("an op that takes up the trail owes, delivers and goes on exactly as the one that wrote it", () => {
    const t = world(team);
    t.desk();
    t.e.order(DESK, "alpha", order);
    t.run();
    t.e.openAs(t.as("lead", "l-1"), "task", { task: "Summarize op/launcher.ts" });
    t.run();
    const helper = t.as("helper", t.lastChild("l-1", "task"));

    const again = new Engine(team, t.w, { quota: t.w.quota });
    again.load(t.e.trail, t.e.log);
    expect(again.trail).toEqual(t.e.trail); // taking it up adds nothing
    expect(again.whatDoIOwe(helper)).toBe(t.e.whatDoIOwe(helper));
    expect(turnsRunning(again.trail)).toEqual(turnsRunning(t.e.trail));

    // Both go on with the same moves, to the end of the order: each step gives the same answer and trail.
    const lead = t.as("lead", "l-1");
    const task = t.lastChild("l-1", "task");
    const moves = [
      (e: Engine) => e.ask(helper, { what: "Under 15 words?" }),
      (e: Engine) => e.answer(lead, { text: "yes" }, t.lastChild(task, "question to the lead")),
      (e: Engine) => e.answer(helper, { text: "It runs turns." }),
      (e: Engine) => e.answer(lead, { text: "It runs turns." }, "o-2"),
    ];
    for (const move of moves) {
      expect(move(again)).toEqual(move(t.e));
      expect(again.trail).toEqual(t.e.trail);
    }
    expect(again.log).toEqual(t.e.log);
    expect(again.read(DESK)).toEqual(t.e.read(DESK));
  });

  it("a whole change, each move from an op that took up the trail, ends as one op that never stopped", () => {
    const play = (t: World) => {
      const tickets = [
        { key: "T1", title: "one", branch: "feat/t1", blockedBy: [] },
        { key: "T2", title: "two", branch: "feat/t2", blockedBy: ["T1"] },
      ];
      t.w.specs.set("specs/x.md", { tickets, decisions: ["D1"] });
      const lane = t.e.open("lane", { repo: "aitoroses/op" });
      t.e.user(lane, { say: "ejecuta la spec x" });
      t.answer("lead", lane, { kind: "open", protocol: "plan", data: { spec: "specs/x.md" } });
      const plan = t.lastChild(lane, "plan");
      t.answer("architect", plan, { verdict: "keep" });
      for (const d of t.children(plan, "delivery")) runChange(t, d, { findings: d.endsWith("3") });
      const other = t.e.open("lane", { repo: "aitoroses/other" });
      t.run();
      t.e.cancel(other, "not needed");
      t.run();
      t.e.user(other, { say: "¿sigues?" }); // a cancelled lane hears nothing
      t.run();
      return t;
    };
    const once = play(world());
    const reloaded = play(world(undefined, { reload: true }));
    expect(reloaded.e.trail).toEqual(once.e.trail);
    expect(reloaded.w.calls).toEqual(once.w.calls); // no action ran twice
    expect(reloaded.e.log).toEqual(once.e.log);
  });

  it("a case keeps the protocol version it opened on; new cases take the current one", () => {
    const t = world(team);
    t.desk();
    t.e.order(DESK, "alpha", order);
    const v2 = { ...orderCase, version: 2, final: orderCase.final };
    const next = { ...team, protocols: team.protocols.map((p) => (p.name === "order" ? v2 : p)) };
    expect(() => new Engine(next, t.w).load(t.e.trail, t.e.log)).toThrow(
      "o-2 runs on order v1, which the spec no longer has: keep it in retired until its cases end",
    );
    const again = new Engine({ ...next, retired: [orderCase] }, t.w);
    again.load(t.e.trail, t.e.log);
    expect(again.show("o-2")).toContain("(order v1)");
    again.order(DESK, "alpha", order);
    expect(again.trail.findLast((x) => x.kind === "opened")).toMatchObject({
      protocol: "order",
      version: 2,
    });
  });
});
