/** One bb thread per seat: adopt this seat's timed-out spawn, archive its own idle duplicates. */

import { parseIsoUtc, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import { bbArchiveArgs, isRec, optNum, optStr } from "./bb-cli.ts";
import { bbBin, type BbOptions } from "./bb-options.ts";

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

/**
 * Parses `bb thread list --json`, skipping archived and deleted threads. `undefined` on any
 * malformed item, including a parent or lifecycle owner that is present but not a string.
 */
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
    // A relation that does not decode would hide a child from the archive cascade check.
    for (const k of ["parentThreadId", "lifecycleOwnerThreadId"]) {
      if (item[k] !== undefined && item[k] !== null && typeof item[k] !== "string")
        return undefined;
    }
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

/**
 * One listing of every thread on the host. `children(id)` is every thread `bb thread archive`
 * would take with it directly: its children and its lifecycle-owned threads.
 */
export interface BbThreadGraph {
  readonly threads: readonly BbListedThread[];
  readonly nowMs: number;
  readonly children: (id: string) => readonly BbListedThread[];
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
  const childrenOf = new Map<string, BbListedThread[]>();
  for (const t of threads) {
    for (const owner of new Set([t.parentId, t.lifecycleOwnerId])) {
      if (owner !== undefined) childrenOf.set(owner, [...(childrenOf.get(owner) ?? []), t]);
    }
  }
  return { threads, nowMs, children: (id) => childrenOf.get(id) ?? [] };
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
 * The threads in `graph` that look like this seat's own and that no active seat holds: in
 * `project`, titled `title` and in the seat's environment. `ambiguous` is true in a shared
 * environment that another seat with the same role and binding (a predecessor or a replacement)
 * could also use: the title and environment then do not tell their threads apart, so none of
 * `threads` may be treated as this seat's.
 */
export function ownSeatThreads(
  graph: BbThreadGraph,
  input: {
    readonly seat: RunnerSeatRef;
    readonly title: string;
    readonly project: string;
    readonly environment: { readonly dir: string; readonly hasWorktree: boolean };
    readonly powers: WorldPowers;
  },
): { readonly threads: readonly BbListedThread[]; readonly ambiguous: boolean } {
  const { seat, title, project, environment, powers } = input;
  const held = heldThreads(powers.read);
  return {
    threads: graph.threads.filter(
      (t) =>
        t.projectId === project &&
        t.title === title &&
        t.environmentPath === environment.dir &&
        !held.has(t.id),
    ),
    ambiguous: !environment.hasWorktree && seatIsAmbiguous(seat, powers.read),
  };
}

/**
 * Lists the host's threads once and touches only this seat's own threads: in `project`, titled
 * `title` and in the seat's environment, held by no active seat the seat can see. Returns the
 * newest one created within the grace window (a timed-out spawn) to adopt instead of spawning, and
 * archives every other one that is not running and has no children, so the archive cascade takes
 * nothing else. In a shared environment it adopts and archives only while no other seat shares the
 * role and binding. It never touches another seat's thread or any workspace: `end` archives a
 * closed seat's thread. Any listing failure adopts nothing and archives nothing.
 */
export function settleSeatThreads(input: {
  readonly seat: RunnerSeatRef;
  readonly title: string;
  readonly project: string;
  readonly environment: { readonly dir: string; readonly hasWorktree: boolean };
  readonly options: BbOptions;
  readonly powers: WorldPowers;
}): string | undefined {
  const { options, powers } = input;
  const graph = listBbThreadGraph(options, powers);
  if (graph === undefined) return undefined;
  const { threads: own, ambiguous } = ownSeatThreads(graph, input);
  if (ambiguous) return undefined;
  const adopted = own
    .filter(
      (t) => t.createdAtMs !== undefined && graph.nowMs - t.createdAtMs <= SEAT_THREAD_GRACE_MS,
    )
    .toSorted((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0))[0]?.id;
  for (const t of own) {
    if (t.id === adopted || t.status === "active" || graph.children(t.id).length > 0) continue;
    tryBb(options, bbArchiveArgs(t.id), powers);
  }
  return adopted;
}
