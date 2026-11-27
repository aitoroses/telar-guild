// Shared moves for scenarios: a fresh engine over the fake world, and the agents' answers. A seat
// answers inside a turn: tick starts it, the seat runs `op answer`, the turn ends, tick reads it.
import { Engine } from "telar-proto/op/engine.ts";
import { DESK, type Caller } from "telar-proto/op/trail.ts";
import { FakeHost, FakeWorld } from "telar-proto/op/fake.ts";
import { apply, tick } from "telar-proto/op/turns.ts";
import operator from "../spec/operator.ts";
import type { Installation } from "telar-proto/op/spec.ts";

/** `reload`: each move starts from an op that took up the trail, as each real op process does. */
export function world(installation: Installation = operator, opts: { reload?: boolean } = {}) {
  const w = new FakeWorld();
  const h = new FakeHost(installation);
  let e = new Engine(installation, w, { quota: w.quota });
  const fresh = () => {
    if (!opts.reload) return;
    const next = new Engine(installation, w, { quota: w.quota });
    next.load(e.trail, e.log);
    e = next;
  };
  const run = () => (fresh(), tick(e, h, (i) => void apply(e, i)));
  /** Context the next turns end at. */
  const at = { context: 40_000 };
  /** The seat of `role` on `caseId` now: what its processes carry. */
  const as = (role: string, caseId: string): Caller => {
    const s = e.trail.findLast((x) => x.kind === "seat" && x.op === "open" && x.role === role && x.case === caseId);
    if (s?.kind !== "seat") throw new Error(`no ${role} seat on ${caseId}`);
    return s.seat;
  };
  const running = (seat: Caller) => h.turns.findLast((x) => x.seat === seat && h.result(x.turn) === "running");
  /** The seat of `role` answers in its turn; the turn then ends. */
  const answer = (role: string, caseId: string, payload: Record<string, unknown>, on?: string) => {
    run();
    const seat = as(role, caseId);
    fresh();
    const r = e.answer(seat, payload, on);
    const turn = running(seat);
    if (turn) h.finish(turn.turn, { context: at.context });
    run();
    return r;
  };
  const desk = () => (e.desk(), DESK);
  const children = (parent: string, protocol: string) =>
    e.trail.flatMap((x) => (x.kind === "opened" && x.parent === parent && x.protocol === protocol ? [x.case] : []));
  const lastChild = (parent: string, protocol: string) => children(parent, protocol).at(-1)!;
  return {
    get e() {
      return e;
    },
    w,
    h,
    at,
    as,
    answer,
    desk,
    run,
    running,
    children,
    lastChild,
  };
}
export type World = ReturnType<typeof world>;

/** Each reader of the current round answers with the verdict given for its role. */
export function readAll(t: World, change: string, verdicts: Record<string, string>) {
  const readings = t.children(change, "reading").slice(-3);
  for (const r of readings) {
    const role = t.e.trail.find((x) => x.kind === "opened" && x.case === r && x.for)!;
    const name = role.kind === "opened" ? role.for! : "";
    t.answer(name, r, { verdict: verdicts[name], notes: `notes/${r}.md` });
  }
}

/** One change from design to closed, with an optional round of findings. */
export function runChange(t: World, change: string, opts: { findings?: boolean; head?: string } = {}) {
  const head = opts.head ?? "h1";
  t.answer("architect", change, { verdict: "keep" });
  t.answer("builder", change, { head, title: "t" });
  if (opts.findings) {
    readAll(t, change, { architect: "keep", verifier: "proved", reviewer: "findings" });
    t.answer("builder", change, { head: `${head}b`, title: "t" });
  }
  readAll(t, change, { architect: "keep", verifier: "proved", reviewer: "ready" });
  const { pr, head: h, repo } = t.e.dataOf(change) as { pr: number; head: string; repo: string };
  t.e.observe("github.pr.green", { pr, head: h }, true);
  t.e.observe("lane.seen-in-production", { repo, head: h }, true);
}
