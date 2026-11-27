// Turns: op runs one turn at a time per seat, gives it every message since the last turn that worked,
// keeps the seat's session, and never runs a turn twice, however often tick is called.
import { describe, expect, it } from "vitest";
import { world } from "./world.ts";

function leadOwes() {
  const t = world();
  const lane = t.e.open("lane", { repo: "aitoroses/op" });
  t.e.user(lane, { say: "hola" });
  return { t, lane };
}

describe("turns", () => {
  it("tick starts one turn for a seat that owes, and calling it again starts nothing more", () => {
    const { t } = leadOwes();
    t.run();
    t.run();
    expect(t.h.turns.map((x) => x.seat)).toEqual(["s-2"]);
  });

  it("a message that arrives while a turn runs waits for the next turn, which resumes the session", () => {
    const { t, lane } = leadOwes();
    t.run();
    expect(t.h.turns[0]!.message).toContain("The User says: hola");
    t.e.user(lane, { say: "y otra cosa" });
    t.run();
    expect(t.h.turns).toHaveLength(1); // one turn at a time per seat
    t.h.finish(t.h.turns[0]!.turn);
    t.run();
    expect(t.h.turns).toHaveLength(2);
    expect(t.h.turns[1]!.message).toBe("The User says: y otra cosa");
    const sessions = t.e.trail.flatMap((x) => (x.kind === "turn" ? [x.session] : []));
    expect(sessions).toEqual(["sess-1", "sess-1"]);
  });

  it("a failed turn read nothing: its messages go to the next turn, and after two failures op waits for news", () => {
    const { t, lane } = leadOwes();
    t.run();
    t.h.finish(t.h.turns[0]!.turn, { exit: 1 });
    t.run();
    expect(t.h.turns).toHaveLength(2);
    expect(t.h.turns[1]!.message).toContain("You are a seat of telar, the lead of l-1."); // the brief again
    t.h.lost.add(t.h.turns[1]!.turn); // its process died without a result
    t.run();
    expect(t.h.turns).toHaveLength(2); // two failures in a row: no third turn
    expect(t.e.trail.flatMap((x) => (x.kind === "ended" ? [x.exit] : []))).toEqual([1, -1]);
    t.e.user(lane, { say: "¿estás?" });
    t.run();
    expect(t.h.turns).toHaveLength(3); // news: op tries again, with everything still unread
    expect(t.h.turns[2]!.message).toContain("You are a seat of telar");
    expect(t.h.turns[2]!.message).toContain("The User says: ¿estás?");
  });

  it("each seat's turn carries its own seat and token, and works in its case's folder", () => {
    const { t } = leadOwes();
    t.run();
    const turn = t.h.turns.at(-1)!;
    expect(turn.env.TELAR_SEAT).toBe("s-2");
    expect(turn.env.TELAR_TOKEN).toMatch(/^[0-9a-f]{32}$/);
    expect(turn.cwd).toBe("/tmp/op/l-1");
    expect(turn.reads).toEqual([]); // operator's lead reads nothing outside its case
  });
});
