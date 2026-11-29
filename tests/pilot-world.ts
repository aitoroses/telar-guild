import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as Predicate from "effect/Predicate";

export const PILOT_DESIGN = {
  summary: "Inline duplicate test setup while keeping the same store and inputs",
  removes: "Delete the private setup wrapper",
  plan: [{ title: "Inline the setup wrapper", estLines: 120 }],
  estimatedLines: 120,
  changesShape: false,
} as const;

export interface WorldPull {
  number: number;
  state: string;
  merged_at: string | null;
  merge_commit_sha: string | null;
  head: { sha: string };
  base: { ref: string };
  shas: string[];
}
export interface WorldThread {
  id: string;
  title: string;
  status: string;
  archived: boolean;
  prompts: string[];
  args: string[];
}
export interface World {
  clone: string;
  realGit: string;
  threads: WorldThread[];
  pulls: WorldPull[];
  checkRuns: Record<string, { status: string; conclusion: string | null }[]>;
  tests: Record<string, number>;
  calls: string[][];
}

const isWorld = (v: unknown): v is World =>
  Predicate.hasProperty(v, "threads") && Predicate.hasProperty(v, "pulls");

export function parseWorld(text: string): World {
  const value: unknown = JSON.parse(text);
  if (!isWorld(value)) throw new Error("not a pilot world file");
  return value;
}

const flag = (args: readonly string[], name: string): string => args[args.indexOf(name) + 1] ?? "";

const green = [{ status: "completed", conclusion: "success" }];

function gh(w: World, args: readonly string[]): number {
  const endpoint = /^repos\/[^/]+\/[^/]+\/commits\/([^/]+)\/(check-runs|pulls)/.exec(args[1] ?? "");
  if (args[0] === "api" && endpoint?.[2] === "check-runs") {
    process.stdout.write(JSON.stringify({ check_runs: w.checkRuns[endpoint[1] ?? ""] ?? [] }));
    return 0;
  }
  if (args[0] === "api" && endpoint?.[2] === "pulls") {
    const sha = endpoint[1] ?? "";
    process.stdout.write(JSON.stringify(w.pulls.filter((p) => p.shas.includes(sha))));
    return 0;
  }
  const pr = w.pulls.find((p) => String(p.number) === args[2]);
  if (args[0] === "pr" && args[1] === "merge" && pr !== undefined) {
    if (pr.head.sha !== flag(args, "--match-head-commit")) {
      process.stderr.write("Head branch was modified. Review and try the merge again.\n");
      return 1;
    }
    const merge = `merge-${pr.head.sha}`;
    Object.assign(pr, {
      state: "closed",
      merged_at: "2026-11-29T00:00:00Z",
      merge_commit_sha: merge,
    });
    w.checkRuns[merge] = green;
    return 0;
  }
  return 2;
}

function bb(w: World, args: readonly string[]): number {
  const [noun, verb, id] = args;
  const thread = w.threads.find((t) => t.id === id);
  if (noun !== "thread") return 2;
  if (verb === "list") {
    const live = w.threads.filter((t) => !t.archived);
    process.stdout.write(
      JSON.stringify(live.map(({ id: i, title, status }) => ({ id: i, title, status }))),
    );
  } else if (verb === "spawn") {
    const made = {
      id: `thr_seat${w.threads.length + 1}`,
      title: flag(args, "--title"),
      status: "idle",
      archived: false,
      prompts: [readFileSync(flag(args, "--prompt-file"), "utf8")],
      args: [...args],
    };
    w.threads.push(made);
    process.stdout.write(JSON.stringify({ id: made.id }));
  } else if (verb === "tell" && id !== undefined) {
    const text = readFileSync(0, "utf8");
    if (thread === undefined)
      w.threads.push({ id, title: "", status: "idle", archived: false, prompts: [text], args: [] });
    else thread.prompts.push(text);
  } else if (verb === "history") {
    const prompts = (thread?.prompts ?? []).toReversed().slice(0, Number(flag(args, "--limit")));
    process.stdout.write(
      JSON.stringify(prompts.map((text) => ({ input: [{ type: "text", text }] }))),
    );
  } else if (verb === "archive" && thread !== undefined) {
    thread.archived = true;
  } else return 2;
  return 0;
}

function git(w: World, args: readonly string[]): number {
  if (args[0] !== "-C" || args[1] !== w.clone) {
    return spawnSync(w.realGit, [...args], { stdio: "inherit" }).status ?? 1;
  }
  const [verb, ...rest] = args.slice(2);
  if (verb === "fetch") return 0;
  if (verb === "worktree" && rest[0] === "add") {
    mkdirSync(rest.at(-2) ?? "", { recursive: true });
    return 0;
  }
  if (verb === "grep") {
    const rev = rest.at(-2) ?? "";
    const count = w.tests[rev];
    if (count === undefined) return 1;
    process.stdout.write(`${rev}:crates/x/tests/a.rs:${count}\n`);
    return 0;
  }
  return 2;
}

if (process.argv[1] === import.meta.filename) {
  const [tool = "", ...args] = process.argv.slice(2);
  const file = process.env["PILOT_WORLD"] ?? "";
  const world = parseWorld(readFileSync(file, "utf8"));
  const tools: Record<string, (w: World, a: readonly string[]) => number> = { gh, bb, git };
  const handler = tools[tool];
  if (handler !== undefined) {
    if (tool !== "git" || args[1] === world.clone) world.calls.push([tool, ...args]);
    process.exitCode = handler(world, args);
    writeFileSync(file, JSON.stringify(world));
  } else {
    process.exitCode = 2;
  }
}
