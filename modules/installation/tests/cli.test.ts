// The op command itself, with real processes and a runtime that ends each turn at once: the journal
// survives a write cut short, and many op processes at once lose and repeat nothing.
import { execFile, execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { Engine } from "telar-proto/core/case";
import { turnsRunning } from "telar-proto/core/seat";
import { readJournal } from "telar-proto/std/journal/node";
import first from "../first.ts";

const op = fileURLToPath(import.meta.resolve("telar-proto/bin/telar"));
const run = promisify(execFile);

function home() {
  const dir = mkdtempSync(join(tmpdir(), "op-cli-"));
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TELAR_HOME: dir,
    TELAR_SPEC: resolve(import.meta.dirname, "../first.ts"),
    TELAR_HOST: resolve(import.meta.dirname, "fixtures/instant-host.ts"),
  };
  const desk = execFileSync(op, ["desk"], { env, encoding: "utf8" });
  const token = /TELAR_TOKEN=(\S+)/.exec(desk)![1]!;
  return { dir, env: { ...env, TELAR_SEAT: "desk", TELAR_TOKEN: token } };
}
const settle = async (dir: string) => {
  for (let i = 0; i < 100; i++) {
    const e = new Engine(first, { run: () => ({}) });
    const lines = readJournal(join(dir, "journal.jsonl"));
    e.load(
      lines.flatMap((l) => l.facts),
      lines.flatMap((l) => l.log),
    );
    if (!turnsRunning(e.trail).length && !e.turnsDue().length) return e;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw new Error("op did not settle");
};
const order = JSON.stringify({ what: "A?", why: "test", done: "a line" });

describe("the op command", () => {
  it("a journal line cut short by a crash is dropped, and op goes on", async () => {
    const { dir, env } = home();
    appendFileSync(join(dir, "journal.jsonl"), '{"at":"2026-11-26T00:00:00Z","input":{"cmd":"or');
    await run(op, ["order", "alpha", order], { env });
    const text = readFileSync(join(dir, "journal.jsonl"), "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(() =>
      text
        .trim()
        .split("\n")
        .map((l) => JSON.parse(l) as unknown),
    ).not.toThrow();
    expect((await settle(dir)).stateOf("o-2")).toBe("sent");
  }, 20_000);

  it("a lock left by an op that died before writing its pid is taken over", async () => {
    const { dir, env } = home();
    mkdirSync(join(dir, "lock"));
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(dir, "lock"), old, old);
    const t0 = Date.now();
    await run(op, ["order", "alpha", order], { env });
    expect(Date.now() - t0).toBeLessThan(5_000);
  }, 20_000);

  it("twenty op processes at once: every one recorded once, one turn at a time per seat", async () => {
    const { dir, env } = home();
    await run(op, ["order", "alpha", order], { env });
    await Promise.all(Array.from({ length: 20 }, (_, i) => run(op, ["say", "alpha", `note ${i}`], { env })));
    const e = await settle(dir);
    const said = e.trail.flatMap((x) => (x.kind === "said" ? [x.text] : []));
    expect(said.toSorted((a, b) => a.localeCompare(b))).toEqual(
      Array.from({ length: 20 }, (_, i) => `note ${i}`).toSorted((a, b) => a.localeCompare(b)),
    );
    // a seat's turns never overlap: each starts after the one before it ended
    let open: string | null = null;
    for (const x of e.trail) {
      if (x.kind === "turn") {
        expect(open).toBeNull();
        open = x.turn;
      }
      if (x.kind === "ended") {
        expect(x.turn).toBe(open);
        open = null;
      }
    }
    const started = e.trail.filter((x) => x.kind === "turn").map((x) => (x.kind === "turn" ? x.turn : ""));
    expect(new Set(started).size).toBe(started.length);
    const told = e.trail.filter((x) => x.kind === "queued" && x.text.startsWith("The User says: note")).length;
    expect(told).toBe(20); // every note reached the lead, none twice
  }, 60_000);
});
