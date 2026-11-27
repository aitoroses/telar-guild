// Minimal story runner for viz/: drives the real engine over telar-proto/std/testing.
import { Engine } from "telar-proto/core/case";
import type { Installation } from "telar-proto/core/protocol";
import type { Caller } from "telar-proto/core/seat";
import { FakeHost, FakeWorld } from "telar-proto/std/testing";
import { apply, tick } from "telar-proto/std/turns";
import operator from "../../modules/installation/index.ts";

export function world(installation: Installation = operator) {
  const w = new FakeWorld();
  const h = new FakeHost(installation);
  const e = new Engine(installation, w, { quota: w.quota });
  const run = () => tick(e, h, (i) => void apply(e, i));
  const as = (role: string, caseId: string): Caller => {
    const s = e.trail.findLast((x) => x.kind === "seat" && x.op === "open" && x.role === role && x.case === caseId);
    if (s?.kind !== "seat") throw new Error(`no ${role} seat on ${caseId}`);
    return s.seat;
  };
  const running = (seat: Caller) => h.turns.findLast((x) => x.seat === seat && h.result(x.turn) === "running");
  const answer = (role: string, caseId: string, payload: Record<string, unknown>, on?: string) => {
    run();
    const seat = as(role, caseId);
    const r = e.answer(seat, payload, on);
    const turn = running(seat);
    if (turn) h.finish(turn.turn, { context: 40_000 });
    run();
    return r;
  };
  const children = (parent: string, protocol: string) =>
    e.trail.flatMap((x) => (x.kind === "opened" && x.parent === parent && x.protocol === protocol ? [x.case] : []));
  const lastChild = (parent: string, protocol: string) => children(parent, protocol).at(-1)!;
  return { e, w, answer, children, lastChild };
}
export type World = ReturnType<typeof world>;
