/** One bb thread per seat: adopt a timed-out spawn's thread, archive unheld leftovers. */

import { parseIsoUtc, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import { gitWorkspace } from "telar/std";
import { bbArchiveArgs, bbShowArgs, isRec, optNum, optStr, parseBbShow } from "./bb-cli.ts";
import { bbBin, type BbOptions } from "./bb-options.ts";
import { ruleRepoIds, workspaceRoots } from "./bb-routing.ts";

export const SEAT_THREAD_GRACE_MS: number = 15 * 60 * 1000;

export interface BbListedThread {
  readonly id: string;
  readonly projectId?: string | undefined;
  readonly parentId?: string | undefined;
  readonly lifecycleOwnerId?: string | undefined;
  readonly title?: string | undefined;
  readonly status?: string | undefined;
  readonly createdAtMs?: number | undefined;
  readonly environmentPath?: string | undefined;
}

/** Every unarchived thread on the bb host: archive cascades cross projects, so cleanup reads them all. */
export const bbThreadListArgs: readonly string[] = ["thread", "list", "--include-hidden", "--json"];

/** Parses `bb thread list --json`, skipping archived and deleted threads. `undefined` on any malformed item. */
export function parseBbThreadList(stdout: string): readonly BbListedThread[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  const rawList: readonly unknown[] | undefined = Array.isArray(parsed)
    ? parsed
    : isRec(parsed) && Array.isArray(parsed["threads"])
      ? parsed["threads"]
      : undefined;
  if (rawList === undefined) return undefined;
  const threads: BbListedThread[] = [];
  for (const item of rawList) {
    if (!isRec(item)) return undefined;
    if (
      (item["archivedAt"] !== undefined && item["archivedAt"] !== null) ||
      (item["deletedAt"] !== undefined && item["deletedAt"] !== null)
    ) {
      continue;
    }
    const id = optStr(item, "id");
    if (id === undefined) return undefined;
    threads.push({
      id,
      projectId: optStr(item, "projectId"),
      parentId: optStr(item, "parentThreadId"),
      lifecycleOwnerId: optStr(item, "lifecycleOwnerThreadId"),
      title: optStr(item, "title"),
      status: optStr(item, "status"),
      createdAtMs: optNum(item, "createdAt"),
      environmentPath: optStr(item, "environmentPath"),
    });
  }
  return threads;
}

export function tryBb(
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
): string | undefined {
  try {
    const out = powers.process({ executable: bbBin(options), args });
    return out.exitCode === 0 ? out.stdout : undefined;
  } catch {
    return undefined;
  }
}

function heldThreads(read: WorldPowers["read"]): ReadonlySet<string> {
  const held = new Set<string>();
  for (const s of read.seats()) {
    const thread = s.holder?.["thread"];
    if (s.phase === "active" && typeof thread === "string" && thread.length > 0) held.add(thread);
  }
  return held;
}

const isRunnerMade = (title: string | undefined): boolean =>
  title !== undefined && /^[a-z-]+ · /.test(title);

/** `bb thread show` says the thread is running a turn. A failed show counts as not active. */
export function threadIsActive(ref: string, options: BbOptions, powers: WorldPowers): boolean {
  const stdout = tryBb(options, bbShowArgs(ref), powers);
  if (stdout === undefined) return false;
  try {
    return parseBbShow(stdout, ref).state === "working";
  } catch {
    return false;
  }
}

/**
 * One listing of every thread on the host. `subtree(id)` is the thread and everything `bb thread
 * archive` would take with it (children and lifecycle-owned threads). `disposable(id)` is true when
 * archiving that subtree loses nothing: every thread in it is runner-made, held by no active seat,
 * not running, and older than the grace window. A thread with an unknown age is never disposable.
 */
export interface BbThreadGraph {
  readonly threads: readonly BbListedThread[];
  readonly nowMs: number;
  readonly held: ReadonlySet<string>;
  readonly children: (id: string) => readonly BbListedThread[];
  readonly subtree: (id: string) => readonly BbListedThread[];
  readonly disposable: (id: string) => boolean;
}

export function listBbThreadGraph(
  options: BbOptions,
  powers: WorldPowers,
): BbThreadGraph | undefined {
  let threads: readonly BbListedThread[] | undefined;
  let nowMs: number | undefined;
  try {
    const out = powers.process({ executable: bbBin(options), args: bbThreadListArgs });
    nowMs = parseIsoUtc(out.startedAt);
    threads = out.exitCode === 0 ? parseBbThreadList(out.stdout) : undefined;
  } catch {
    return undefined;
  }
  if (threads === undefined || nowMs === undefined) return undefined;
  const now = nowMs;
  const byId = new Map(threads.map((t) => [t.id, t]));
  const childrenOf = new Map<string, BbListedThread[]>();
  for (const t of threads) {
    for (const owner of new Set([t.parentId, t.lifecycleOwnerId])) {
      if (owner !== undefined) childrenOf.set(owner, [...(childrenOf.get(owner) ?? []), t]);
    }
  }
  const children = (id: string): readonly BbListedThread[] => childrenOf.get(id) ?? [];
  const subtree = (id: string): readonly BbListedThread[] => {
    const seen = new Set<string>();
    const out: BbListedThread[] = [];
    const stack = [id];
    for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      const t = byId.get(next);
      if (t !== undefined) out.push(t);
      stack.push(...children(next).map((c) => c.id));
    }
    return out;
  };
  const held = heldThreads(powers.read);
  const leftover = (t: BbListedThread): boolean =>
    isRunnerMade(t.title) &&
    !held.has(t.id) &&
    t.status !== "active" &&
    t.createdAtMs !== undefined &&
    now - t.createdAtMs > SEAT_THREAD_GRACE_MS;
  const disposable = (id: string): boolean => {
    const tree = subtree(id);
    return tree.length > 0 && tree.every(leftover);
  };
  return { threads, nowMs: now, held, children, subtree, disposable };
}

function removeClosedSeatWorkspace(
  environmentPath: string | undefined,
  activeSeats: ReadonlySet<string>,
  powers: WorldPowers,
): void {
  if (environmentPath === undefined) return;
  try {
    const roots = workspaceRoots(powers);
    const prefix = `${roots.workspaces}/`;
    if (!environmentPath.startsWith(prefix)) return;
    const seatId = environmentPath.slice(prefix.length).split("/")[0];
    if (seatId === undefined || seatId.length === 0 || activeSeats.has(seatId)) return;
    gitWorkspace(powers, roots).remove({ seat: seatId, repos: ruleRepoIds(powers) });
  } catch {
    // Best-effort: the next spawn's cleanup retries.
  }
}

/**
 * Another seat with this seat's role and binding (a predecessor or a replacement) could own a
 * thread in the same shared environment, so the environment does not identify the seat.
 */
function seatIsAmbiguous(seat: RunnerSeatRef, read: WorldPowers["read"]): boolean {
  const seats = read.seats();
  const self = seats.find((s) => s.id === seat.seat);
  if (self === undefined) return true;
  const key = JSON.stringify(self.binding);
  return seats.some(
    (s) => s.id !== self.id && s.role === self.role && JSON.stringify(s.binding) === key,
  );
}

/**
 * Lists the host's threads once. Returns this seat's thread from a timed-out spawn to adopt
 * instead of spawning: in `project`, titled `title`, in the seat's environment, created within the
 * grace window and held by no active seat. In a shared environment it adopts only while no other
 * seat shares the role and binding. Archives each disposable subtree of the project's threads at
 * its root. Any listing failure adopts nothing and archives nothing.
 */
export function settleSeatThreads(input: {
  readonly seat: RunnerSeatRef;
  readonly title: string;
  readonly project: string;
  readonly environment: { readonly dir: string; readonly hasWorktree: boolean };
  readonly options: BbOptions;
  readonly powers: WorldPowers;
}): string | undefined {
  const { seat, title, project, environment, options, powers } = input;
  const graph = listBbThreadGraph(options, powers);
  if (graph === undefined) return undefined;
  const ownable = environment.hasWorktree || !seatIsAmbiguous(seat, powers.read);
  const adopted = ownable
    ? graph.threads
        .filter(
          (t) =>
            t.projectId === project &&
            t.title === title &&
            t.environmentPath === environment.dir &&
            !graph.held.has(t.id) &&
            t.createdAtMs !== undefined &&
            graph.nowMs - t.createdAtMs <= SEAT_THREAD_GRACE_MS,
        )
        .toSorted((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0))[0]?.id
    : undefined;
  const activeSeats = new Set(
    powers.read
      .seats()
      .filter((s) => s.phase === "active")
      .map((s) => s.id),
  );
  const roots = graph.threads.filter((t) => t.projectId === project && graph.disposable(t.id));
  const rootIds = new Set(roots.map((t) => t.id));
  for (const t of roots) {
    if ([t.parentId, t.lifecycleOwnerId].some((o) => o !== undefined && rootIds.has(o))) continue;
    if (tryBb(options, bbArchiveArgs(t.id), powers) === undefined) continue;
    for (const gone of graph.subtree(t.id)) {
      removeClosedSeatWorkspace(gone.environmentPath, activeSeats, powers);
    }
  }
  return adopted;
}
