import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { FakeReadSeat, ShowCase, WorldPowers } from "telar/spec";
import { CARGO_TARGET_RULE } from "../../primitives/index.ts";
import {
  createWorld,
  git,
  ok,
  outcome,
  removeWorlds,
  rulesFor,
  startTurn,
  type World,
} from "./seat-world.ts";

afterEach(removeWorlds);

const PREFACE =
  "Work directly in this seat worktree on its seat branch, or its <seat branch>-<part> branches for a stacked split; do not copy the repo elsewhere or check out any other branch.";
const BUILDER_PREFIX = `${PREFACE}\n\n${CARGO_TARGET_RULE}`;

const cases: readonly ShowCase[] = [outcome, { ...outcome, id: "c-000011" }];
const caseSeat = (seat: string, caseId = "c-000010", role = "builder") => ({
  installation: "acme",
  seat,
  role,
  binding: { kind: "case", case_id: caseId } as const,
});
type CaseSeat = ReturnType<typeof caseSeat>;
const readSeat = (seat: CaseSeat, phase: "active" | "closed"): FakeReadSeat => ({
  id: seat.seat,
  role: seat.role,
  binding: { kind: "case", case: seat.binding.case_id },
  labels: {},
  phase,
  eligibleFor: [],
});
const powersFor = (w: World, seats: readonly FakeReadSeat[]): WorldPowers =>
  w.powers({ rules: rulesFor(w.remote), cases, seats });
/** Pushes a branch for `seat` with one commit of its own to the remote and returns its head. */
const pushedBranch = (w: World, seat: CaseSeat): string => {
  git(w.remote, "switch", "-q", "-c", `seat/acme/${seat.seat}`);
  git(w.remote, "commit", "-q", "--allow-empty", "-m", `work of ${seat.seat}`);
  const head = git(w.remote, "rev-parse", "HEAD");
  git(w.remote, "switch", "-q", "main");
  return head;
};

describe("a replacement seat continues its predecessor's pushed branch", () => {
  it("starts on its own branch from the newest pushed predecessor and names it in the preface", () => {
    const w = createWorld();
    const pushed = caseSeat("s-000001");
    const unpushed = caseSeat("s-000002");
    const next = caseSeat("s-000003");
    const pushedHead = pushedBranch(w, pushed);
    const powers = powersFor(w, [
      readSeat(pushed, "closed"),
      readSeat(unpushed, "closed"),
      readSeat(next, "active"),
    ]);

    const spec = startTurn(powers, next);
    const dir = join(w.roots.workspaces, "s-000003", "app");
    expect(spec.cwd).toBe(dir);
    expect(git(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000003");
    expect(git(dir, "rev-parse", "HEAD")).toBe(pushedHead);
    expect(spec.promptPrefix).toContain(
      "This seat continues its predecessor's pushed work: repo app starts from seat/acme/s-000001.",
    );
    expect(spec.promptPrefix).toContain(
      "close any open pull request from the predecessor branch with a comment linking the new one",
    );
    expect(spec.promptPrefix?.startsWith(PREFACE)).toBe(true);
    expect(spec.promptPrefix?.endsWith(`.\n\n${CARGO_TARGET_RULE}`)).toBe(true);

    const lsRemotes = () => w.gitCalls.filter((c) => c.args?.[0] === "ls-remote").length;
    const before = lsRemotes();
    expect(startTurn(powers, next)).toMatchObject({ cwd: dir, promptPrefix: BUILDER_PREFIX });
    expect(lsRemotes()).toBe(before);
    expect(git(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000003");
  });

  it("fails the start when the remote lookup fails, and the next start continues the predecessor", () => {
    const w = createWorld();
    const pushed = caseSeat("s-000001");
    const next = caseSeat("s-000002");
    const pushedHead = pushedBranch(w, pushed);
    const powers = powersFor(w, [readSeat(pushed, "closed"), readSeat(next, "active")]);
    const flaky: WorldPowers = {
      ...powers,
      process: (req) =>
        req.args?.[0] === "ls-remote"
          ? { ...ok(""), exitCode: 128, stderr: "fatal: unable to access remote" }
          : powers.process(req),
    };
    const dir = join(w.roots.workspaces, "s-000002", "app");

    expect(() => startTurn(flaky, next)).toThrow(/ls-remote .*unable to access remote/);
    expect(existsSync(dir)).toBe(false);

    expect(startTurn(powers, next).promptPrefix).toContain(
      "repo app starts from seat/acme/s-000001.",
    );
    expect(git(dir, "rev-parse", "HEAD")).toBe(pushedHead);
  });

  it("starts from main when its predecessor never pushed", () => {
    const w = createWorld();
    const mainHead = git(w.remote, "rev-parse", "HEAD");
    const unpushed = caseSeat("s-000001");
    const next = caseSeat("s-000002");

    const spec = startTurn(
      powersFor(w, [readSeat(unpushed, "closed"), readSeat(next, "active")]),
      next,
    );

    const dir = join(w.roots.workspaces, "s-000002", "app");
    expect(git(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000002");
    expect(git(dir, "rev-parse", "HEAD")).toBe(mainHead);
    expect(spec.promptPrefix).toBe(BUILDER_PREFIX);
  });

  it.each([
    ["another role", caseSeat("s-000002", "c-000010", "reviewer")],
    ["another case", caseSeat("s-000002", "c-000011")],
  ])("starts a seat of %s from main", (_, seat) => {
    const w = createWorld();
    const mainHead = git(w.remote, "rev-parse", "HEAD");
    const pushed = caseSeat("s-000001");
    pushedBranch(w, pushed);

    const spec = startTurn(
      powersFor(w, [readSeat(pushed, "closed"), readSeat(seat, "active")]),
      seat,
    );

    const dir = join(w.roots.workspaces, "s-000002", "app");
    expect(git(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("seat/acme/s-000002");
    expect(git(dir, "rev-parse", "HEAD")).toBe(mainHead);
    expect(spec.promptPrefix).not.toContain("continues its predecessor");
  });
});
