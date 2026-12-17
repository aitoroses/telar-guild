import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RunnerError, type WorldPowers } from "telar/spec";
import {
  activeSeat,
  createWorld,
  git,
  ok,
  outcome,
  removeWorlds,
  rulesFor,
  startTurn,
  worktreeAdds,
} from "./seat-world.ts";

afterEach(removeWorlds);

const SEAT = "refs/heads/seat/acme/s-000007";
/**
 * A world whose seat worktree exists, with one seat commit on its branch. With `bare`, the repo's
 * remote is a bare clone the seat can push to.
 */
const seated = (options: { readonly bare?: boolean } = {}) => {
  const w = createWorld();
  let remote = w.remote;
  if (options.bare === true) {
    remote = `${w.remote}.git`;
    git(w.roots.home, "clone", "-q", "--bare", w.remote, remote);
  }
  const read = { cases: [outcome], rules: rulesFor(remote), seats: [activeSeat("s-000007")] };
  const wake = (powers: WorldPowers = w.powers(read)): unknown => {
    try {
      return startTurn(powers);
    } catch (err) {
      return err;
    }
  };
  const dir = join(w.roots.workspaces, "s-000007", "app");
  wake();
  git(dir, "commit", "-q", "--allow-empty", "-m", "seat work");
  return { w, read, wake, dir };
};
const refusal = (out: unknown): RunnerError | undefined =>
  out instanceof RunnerError && out.code === "WORKSPACE_FOREIGN_BRANCH" ? out : undefined;
const promptPrefix = (out: unknown): unknown =>
  typeof out === "object" && out !== null ? Reflect.get(out, "promptPrefix") : undefined;
const refs = (dir: string, ...names: string[]): string[] =>
  names.map((name) => git(dir, "rev-parse", name));

describe("T5 a turn's start keeps the seat's own worktree and returns it to its branch", () => {
  it("resolves the worktree from the requested Git environment independently of cwd", () => {
    const w = createWorld();
    const result = w.powers({}).process({
      executable: "git",
      args: ["rev-parse", "--show-toplevel"],
      cwd: w.roots.repos,
      env: { GIT_DIR: join(w.remote, ".git"), GIT_WORK_TREE: w.roots.workspaces },
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout.trim()).toBe(w.roots.workspaces);
  });

  it("reuses the worktree on its seat branch or detached, with no return", () => {
    const { w, wake, dir } = seated();
    const head = git(dir, "rev-parse", "HEAD");
    const calls = w.gitCalls.length;
    expect(wake()).toMatchObject({ cwd: dir });
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    git(dir, "checkout", "-q", "--detach", head);
    expect(wake()).toMatchObject({ cwd: dir });
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(worktreeAdds(w)).toBe(1);
    expect(w.gitCalls.filter((c) => c.args?.[0] === "fetch")).toHaveLength(1);
    expect(
      w.gitCalls.slice(calls).map((c) => c.args?.[0]),
      "a kept worktree costs no git call beyond the listing",
    ).toEqual(["worktree", "worktree"]);
  });

  it("keeps a worktree on one of the seat's stack branches as is", () => {
    const { w, wake, dir } = seated();
    git(dir, "checkout", "-q", "-b", "seat/acme/s-000007-part2");
    git(dir, "commit", "-q", "--allow-empty", "-m", "part two");
    writeFileSync(join(dir, "part.txt"), "tracked\n");
    git(dir, "add", "part.txt");
    git(dir, "commit", "-q", "-m", "part file");
    writeFileSync(join(dir, "part.txt"), "edited\n");
    const status = git(dir, "status", "--porcelain");
    const before = refs(dir, SEAT, `${SEAT}-part2`);
    const calls = w.gitCalls.length;

    expect(refusal(wake())).toBeUndefined();

    expect(git(dir, "symbolic-ref", "HEAD")).toBe(`${SEAT}-part2`);
    expect(refs(dir, SEAT, `${SEAT}-part2`)).toEqual(before);
    expect(git(dir, "status", "--porcelain")).toBe(status);
    expect(w.gitCalls.slice(calls).map((c) => c.args?.[0])).toEqual(["worktree"]);
    expect(worktreeAdds(w)).toBe(1);
  });

  it("returns a worktree on a branch that only shares the seat branch's prefix", () => {
    const { wake, dir } = seated();
    git(dir, "checkout", "-q", "-b", "seat/acme/s-000007x");
    git(dir, "commit", "-q", "--allow-empty", "-m", "not the stack");
    const [head] = refs(dir, "HEAD");

    expect(refusal(wake())).toBeUndefined();

    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
    expect(refs(dir, SEAT)).toEqual([head]);
  });

  it("returns a worktree on a new branch to the seat branch, keeping every change", () => {
    const { w, wake, dir } = seated();
    git(dir, "checkout", "-q", "-b", "feat/other");
    writeFileSync(join(dir, "done.txt"), "committed\n");
    git(dir, "add", "done.txt");
    git(dir, "commit", "-q", "-m", "work on the wrong branch");
    writeFileSync(join(dir, "done.txt"), "edited\n");
    writeFileSync(join(dir, "new.txt"), "untracked\n");
    const status = git(dir, "status", "--porcelain");
    const [other] = refs(dir, "refs/heads/feat/other");
    const calls = w.gitCalls.length;

    const started = wake();
    expect(refusal(started)).toBeUndefined();

    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
    expect(refs(dir, SEAT, "refs/heads/feat/other")).toEqual([other, other]);
    expect(git(dir, "status", "--porcelain")).toBe(status);
    expect(readFileSync(join(dir, "done.txt"), "utf8")).toBe("edited\n");
    const verbs = w.gitCalls.slice(calls).map((c) => c.args?.[0]);
    expect(verbs).not.toContain("fetch");
    expect(verbs).not.toContain("push");
    expect(worktreeAdds(w)).toBe(1);
    expect(promptPrefix(started)).toContain(
      "The wake returned repo app from branch feat/other to this seat's branch seat/acme/s-000007 at the same commit, with uncommitted changes kept; feat/other is left as it was.",
    );
  });

  it("converges on the next wake when renaming HEAD fails after the seat branch moved", () => {
    const { w, read, wake, dir } = seated();
    git(dir, "checkout", "-q", "-b", "feat/other");
    git(dir, "commit", "-q", "--allow-empty", "-m", "more");
    const [other] = refs(dir, "HEAD");
    const powers = w.powers(read);
    const failing: WorldPowers = {
      ...powers,
      process: (req) =>
        req.args?.[0] === "symbolic-ref"
          ? { ...ok(""), exitCode: 1, stderr: "symbolic-ref failed" }
          : powers.process(req),
    };

    const out = wake(failing);
    expect(out instanceof RunnerError && out.code).toBe("RUNNER_ERROR");
    expect(refs(dir, SEAT)).toEqual([other]);
    expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/other");

    expect(refusal(wake())).toBeUndefined();
    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
    expect(refs(dir, SEAT)).toEqual([other]);
  });

  it("fails closed on diverged history, naming both branches and the repair", () => {
    const { wake, dir } = seated();
    git(dir, "commit", "-q", "--allow-empty", "-m", "second seat commit");
    git(dir, "checkout", "-q", "-b", "feat/side", "HEAD~1");
    git(dir, "commit", "-q", "--allow-empty", "-m", "side work");
    const before = refs(dir, "HEAD", SEAT, "refs/heads/feat/side");

    const refused = refusal(wake());
    expect(refused?.message).toContain("is on refs/heads/feat/side, and seat/acme/s-000007 is not");
    expect(refused?.message).toContain("is not an ancestor of it; nothing was changed");
    expect(refused?.message).toContain(
      `Repair in ${dir}: commit or stash, git switch seat/acme/s-000007, bring the seat's commits over from feat/side with git merge or git cherry-pick`,
    );
    expect(refs(dir, "HEAD", SEAT, "refs/heads/feat/side")).toEqual(before);
    expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/side");
  });

  it("fails closed when the seat branch is missing, and its repair lets the next wake return", () => {
    const { wake, dir } = seated();
    git(dir, "checkout", "-q", "-b", "feat/other");
    git(dir, "branch", "-q", "-D", "seat/acme/s-000007");

    const refused = refusal(wake());
    expect(refused?.message).toContain(
      "is on refs/heads/feat/other, and seat/acme/s-000007 is missing; nothing was changed",
    );
    expect(refused?.message).toContain(
      `Repair in ${dir}: if seat/acme/s-000007 was pushed, git fetch origin seat/acme/s-000007:seat/acme/s-000007; otherwise git branch seat/acme/s-000007 feat/other. The next wake returns the worktree, or, if seat/acme/s-000007 is not an ancestor of feat/other, refuses with the diverged repair.`,
    );
    expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/other");

    git(dir, "branch", "seat/acme/s-000007", "feat/other");
    expect(refusal(wake())).toBeUndefined();
    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
  });

  it("restores a pushed seat branch with the fetch repair, and the next wake returns", () => {
    const { wake, dir } = seated({ bare: true });
    git(dir, "push", "-q", "origin", "seat/acme/s-000007");
    git(dir, "checkout", "-q", "-b", "feat/other");
    git(dir, "commit", "-q", "--allow-empty", "-m", "builds on the pushed seat branch");
    git(dir, "branch", "-q", "-D", "seat/acme/s-000007");
    expect(refusal(wake())?.message).toContain("seat/acme/s-000007 is missing");

    git(dir, "fetch", "-q", "origin", "seat/acme/s-000007:seat/acme/s-000007");
    const [head] = refs(dir, "HEAD");
    expect(refusal(wake())).toBeUndefined();
    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
    expect(refs(dir, SEAT)).toEqual([head]);
  });

  it("refuses a restored seat branch that diverged with the diverged repair, which then works", () => {
    const { wake, dir } = seated({ bare: true });
    git(dir, "commit", "-q", "--allow-empty", "-m", "pushed seat work");
    git(dir, "push", "-q", "origin", "seat/acme/s-000007");
    git(dir, "checkout", "-q", "-b", "feat/other", "HEAD~1");
    git(dir, "commit", "-q", "--allow-empty", "-m", "side work");
    git(dir, "branch", "-q", "-D", "seat/acme/s-000007");
    expect(refusal(wake())?.message).toContain("seat/acme/s-000007 is missing");

    git(dir, "fetch", "-q", "origin", "seat/acme/s-000007:seat/acme/s-000007");
    const refused = refusal(wake());
    expect(refused?.message).toContain("is not an ancestor of it; nothing was changed");
    expect(refused?.message).toContain(
      `Repair in ${dir}: commit or stash, git switch seat/acme/s-000007, bring the seat's commits over from feat/other with git merge or git cherry-pick`,
    );

    git(dir, "switch", "-q", "seat/acme/s-000007");
    git(dir, "merge", "-q", "--no-edit", "feat/other");
    expect(refusal(wake())).toBeUndefined();
    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
    expect(git(dir, "merge-base", "--is-ancestor", "feat/other", SEAT)).toBe("");
  });

  it("fails closed when another worktree holds the seat branch, and its repair lets the next wake return", () => {
    const { w, wake, dir } = seated();
    git(dir, "checkout", "-q", "-b", "feat/other");
    const holder = join(w.roots.home, "holder");
    git(dir, "worktree", "add", "-q", holder, "seat/acme/s-000007");

    const refused = refusal(wake());
    expect(refused?.message).toContain(
      `is on refs/heads/feat/other, and seat/acme/s-000007 is checked out in ${holder}`,
    );
    expect(refused?.message).toContain(
      `Repair in ${holder}: commit, then git switch --detach. The next wake returns the worktree.`,
    );
    expect(git(dir, "symbolic-ref", "HEAD")).toBe("refs/heads/feat/other");

    git(holder, "switch", "-q", "--detach");
    expect(refusal(wake())).toBeUndefined();
    expect(git(dir, "symbolic-ref", "HEAD")).toBe(SEAT);
  });

  it("T8 prepares only the repo that lacks the seat's worktree and keeps the detached one", () => {
    const { w, read, dir } = seated();
    const head = git(dir, "rev-parse", "HEAD");
    git(dir, "checkout", "-q", "--detach", head);
    const twoRepos = {
      projects: {
        shop: {
          repos: [
            { id: "app", remote: w.remote, defaultBranch: "main" },
            { id: "api", remote: w.remote, defaultBranch: "main" },
          ],
        },
      },
    };

    const spec = startTurn(w.powers({ ...read, rules: twoRepos }));

    expect(spec.cwd).toBe(join(w.roots.workspaces, "s-000007"));
    expect(git(dir, "rev-parse", "HEAD")).toBe(head);
    expect(
      git(join(w.roots.workspaces, "s-000007", "api"), "rev-parse", "--abbrev-ref", "HEAD"),
    ).toBe("seat/acme/s-000007");
    expect(worktreeAdds(w)).toBe(2);
  });
});
