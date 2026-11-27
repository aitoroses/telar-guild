// The sandbox host for real: a git repo on disk, actions that make worktrees, PRs and merges, and checks
// that run the repo's ./check. Seats are played by the scenario, so no model runs.
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Engine } from "telar-proto/op/engine.ts";
import { FakeHost } from "telar-proto/op/fake.ts";
import { DESK } from "telar-proto/op/trail.ts";
import { apply, tick } from "telar-proto/op/turns.ts";
import sandbox from "../spec/sandbox.ts";

const sh = (cwd: string, ...args: string[]) => execFileSync(args[0]!, args.slice(1), { cwd, encoding: "utf8" }).trim();

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "op-sandbox-repo-"));
  sh(dir, "git", "init", "-q", "-b", "main");
  writeFileSync(join(dir, "check"), "#!/bin/sh\nnode --test\n");
  chmodSync(join(dir, "check"), 0o755);
  writeFileSync(join(dir, "lib.test.mjs"), 'import test from "node:test";\ntest("starts", () => {});\n');
  sh(dir, "git", "add", ".");
  sh(dir, "git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "start");
  return dir;
}

describe("the sandbox", () => {
  it("an order runs to production: worktree, commit, PR, readings, green, merge, seen on main", async () => {
    const home = mkdtempSync(join(tmpdir(), "op-sandbox-home-"));
    process.env.TELAR_HOME = home;
    const world = await import("../hosts/sandbox.ts");
    const r = repo();
    const spec = join(home, "spec.json");
    writeFileSync(
      spec,
      JSON.stringify({
        tickets: [{ key: "T1", title: "add one", branch: "op/t1", blockedBy: [] }],
        decisions: [],
      }),
    );

    const e = new Engine(sandbox, world.actions);
    const h = new FakeHost(sandbox);
    h.reachable = false;
    h.holds = (id, args) => world.check(id, args);
    const run = () => tick(e, h, (i) => void apply(e, i));
    const seat = (role: string, c: string) =>
      e.trail.findLast((x) => x.kind === "seat" && x.op === "open" && x.role === role && x.case === c)!;
    const opened = (protocol: string, role?: string) =>
      e.trail
        .flatMap((x) => (x.kind === "opened" && x.protocol === protocol && (!role || x.for === role) ? [x.case] : []))
        .at(-1)!;
    const pay = (role: string, c: string, payload: Record<string, unknown>) => {
      run();
      const s = seat(role, c);
      expect(e.answer(s.kind === "seat" ? s.seat : "", payload, c)).toMatchObject({ ok: true });
      for (const t of h.turns) if (h.result(t.turn) === "running") h.finish(t.turn);
      run();
    };

    e.desk();
    expect(e.order(DESK, "demo", { spec, repo: r })).toMatchObject({ ok: true });
    const plan = "p-2";
    pay("architect", plan, { verdict: "keep" });
    const d = opened("delivery");
    pay("architect", d, { verdict: "keep" });
    const { path } = e.dataOf(d) as { path: string };
    expect(existsSync(path)).toBe(true);
    writeFileSync(join(path, "one.test.mjs"), 'import test from "node:test";\ntest("one", () => {});\n');
    sh(path, "git", "add", ".");
    sh(path, "git", "-c", "user.name=b", "-c", "user.email=b@b", "commit", "-qm", "add one");
    pay("builder", d, { head: sh(path, "git", "rev-parse", "HEAD"), title: "add one" });
    for (const [role, verdict] of [
      ["architect", "keep"],
      ["verifier", "proved"],
      ["reviewer", "ready"],
    ] as const) {
      const rd = opened("reading", role);
      pay(role, rd, { verdict, notes: "notes.md" });
    }
    run();
    expect(e.stateOf(d)).toBe("closed");
    expect(sh(r, "git", "log", "--oneline", "main")).toContain("add one");
    expect(e.stateOf(plan)).toBe("done");
    expect(e.read(DESK).at(-1)).toContain("is done: every change merged and seen in production");
    expect(existsSync(path)).toBe(false); // the worktree went with the case
    expect(JSON.parse(readFileSync(join(home, "forge", "prs.json"), "utf8"))).toMatchObject({
      "101": { state: "merged" },
    });
  }, 60_000);
});
