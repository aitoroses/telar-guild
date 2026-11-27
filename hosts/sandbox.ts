// A sandbox: real turns on this Mac, and a world made of one local git repo, so op runs end to end
// without GitHub. A PR is a file in op's home; it is green when the repo's `./check` passes at its head;
// merging merges the head into main; a head is in production once main contains it.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { claude } from "telar-proto/op/claude.ts";
import type { Data } from "telar-proto/op/machine.ts";
import type { ActionPort } from "telar-proto/op/trail.ts";
import type { Runtime } from "telar-proto/op/turns.ts";

const op = fileURLToPath(import.meta.resolve("telar-proto/bin/telar"));
const home = process.env.TELAR_HOME ?? join(homedir(), ".local/share/telar");
const forge = join(home, "forge");

export const runtimes: Readonly<Record<string, Runtime>> = {
  "claude.sandbox.sonnet": claude({
    model: "sonnet",
    configDir: join(homedir(), ".cc-subscription-switch/accounts/personal2"),
    allow: [`Bash(${op}:*)`, "Bash(git:*)", "Bash(node:*)", "Bash(./check:*)", "Read", "Write", "Edit"],
  }),
};

const git = (repo: string, ...args: string[]) =>
  execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

interface Pr {
  repo: string;
  branch: string;
  title: string;
  state: "draft" | "ready" | "merged" | "closed";
}
const prsFile = join(forge, "prs.json");
const prs = (): Record<string, Pr> => (existsSync(prsFile) ? (JSON.parse(readFileSync(prsFile, "utf8")) as never) : {});
const save = (all: Record<string, Pr>) => {
  mkdirSync(forge, { recursive: true });
  writeFileSync(prsFile, JSON.stringify(all, null, 2));
};
const setState = (pr: unknown, state: Pr["state"]) => {
  const all = prs();
  const p = all[String(pr)];
  if (!p) throw new Error(`no PR ${String(pr)}`);
  all[String(pr)] = { ...p, state };
  save(all);
  return p;
};

export const actions: ActionPort = {
  run(id: string, a: Data): Data {
    switch (id) {
      case "tickets.read":
        return JSON.parse(readFileSync(String(a.spec), "utf8")) as Data;
      case "git.worktree.add": {
        const path = join(home, "worktrees", String(a.branch).replaceAll("/", "-"));
        if (!existsSync(path)) git(String(a.repo), "worktree", "add", "-b", String(a.branch), path);
        return { path };
      }
      case "git.worktree.detached": {
        const path = join(home, "worktrees", `at-${String(a.head).slice(0, 12)}`);
        if (!existsSync(path)) git(String(a.repo), "worktree", "add", "--detach", path, String(a.head));
        return { path };
      }
      case "git.worktree.remove": {
        const path = String(a.path);
        if (!existsSync(path)) return {};
        const main = dirname(git(path, "rev-parse", "--path-format=absolute", "--git-common-dir"));
        git(main, "worktree", "remove", "--force", path);
        return {};
      }
      case "github.pr.open-draft": {
        const all = prs();
        const n = 100 + Object.keys(all).length + 1;
        all[n] = {
          repo: String(a.repo),
          branch: String(a.branch),
          title: String(a.title),
          state: "draft",
        };
        save(all);
        return { pr: n };
      }
      case "github.pr.ready":
        return (setState(a.pr, "ready"), {});
      case "github.pr.to-draft":
        return (setState(a.pr, "draft"), {});
      case "github.pr.close":
        return (setState(a.pr, "closed"), {});
      case "github.pr.merge": {
        const p = setState(a.pr, "merged");
        git(p.repo, "merge", "--no-edit", String(a.head));
        return {};
      }
      default:
        throw new Error(`the sandbox runs no ${id}`);
    }
  },
};

/** Green: the repo's ./check passes at the head, run once per head in a worktree of its own. */
function green(repo: string, head: string): boolean {
  const seen = join(forge, `green-${head}`);
  if (existsSync(seen)) return readFileSync(seen, "utf8") === "pass";
  const at = join(home, "worktrees", `check-${head.slice(0, 12)}`);
  let pass = false;
  try {
    if (!existsSync(at)) git(repo, "worktree", "add", "--detach", at, head);
    execFileSync("./check", { cwd: at, stdio: "ignore", timeout: 120_000 });
    pass = true;
  } catch {
    pass = false;
  } finally {
    if (existsSync(at)) git(repo, "worktree", "remove", "--force", at);
    rmSync(at, { recursive: true, force: true });
  }
  mkdirSync(forge, { recursive: true });
  writeFileSync(seen, pass ? "pass" : "fail");
  return pass;
}

export function check(id: string, a: Data): boolean | undefined {
  if (typeof a.head !== "string" || !a.head) return undefined;
  if (id === "github.pr.green") {
    const p = prs()[String(a.pr)];
    return p ? green(p.repo, a.head) : undefined;
  }
  if (id === "lane.seen-in-production") {
    try {
      git(String(a.repo), "merge-base", "--is-ancestor", a.head, "main");
      return true;
    } catch {
      return false;
    }
  }
  return undefined;
}
