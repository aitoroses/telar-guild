import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { bbRunner } from "../index.ts";

// Proof for guild outcome c-000784, "seat builds share the host's cores", written from its
// doneWhen, invariants and outOfScope before any build. It drives the bb runner's public wake
// and end for several builder seats on one host and asserts only what a seat's tools observe:
// the files in the seat's workspace directory (cargo's own config and a seat env file), the
// processes the runner starts, and what stays untouched. Numbers (I1) to (I5) are the order's
// invariants. The host's core count comes from `getconf _NPROCESSORS_ONLN`, as invariant 3 names.

const AT = "2026-12-08T10:00:00.000Z";
const CARGO = ".cargo/config.toml";
const SEAT_ENV = ".telar-seat.env";
const ROOT_CARGO = '[build]\ntarget-dir = "/r/cache/telar/cargo-target"\n';

interface Host {
  readonly files: ReturnType<typeof fakeFiles>;
  readonly processes: WorldProcessRequest[];
  readonly writes: string[];
  readonly wake: (seat: string, role: string, project: boolean) => string;
  readonly end: (seat: string, role: string, project: boolean, ref: string) => void;
}

const seatRef = (seat: string, role: string, project: boolean) => ({
  installation: "acme",
  seat,
  role,
  binding: project
    ? ({ kind: "field", field: "project", value: "telar" } as const)
    : ({ kind: "all" } as const),
});

const result = (exitCode: number, stdout: string): WorldProcessResult => ({
  exitCode,
  stdout,
  stderr: "",
  startedAt: AT,
  endedAt: AT,
});

/** A host with `cores` cores (or a failing probe) and the given active seats. */
function host(
  cores: number | "probe-fails",
  active: readonly { readonly seat: string; readonly role: string }[],
): Host {
  const files = fakeFiles({ roots: { workspaces: {}, cache: {} } });
  const writes: string[] = [];
  const processes: WorldProcessRequest[] = [];
  files.write("workspaces", CARGO, ROOT_CARGO);
  const tracked = {
    read: (root: string, path: string) => files.read(root, path),
    write: (root: string, path: string, content: string) => {
      writes.push(`${root}:${path}`);
      files.write(root, path, content);
    },
    remove: (root: string, path: string) => files.remove(root, path),
  };
  const seats: FakeReadSeat[] = active.map((a) => ({
    id: a.seat,
    role: a.role,
    phase: "active",
    binding: { kind: "field", field: "project", value: "telar" },
    eligibleFor: [],
    labels: {},
  }));
  const powers: WorldPowers = {
    roots: {
      config: "/r/config",
      home: "/r/home",
      repos: "/r/repos",
      workspaces: "/r/workspaces",
      cache: "/r/cache",
    },
    read: fakeRead({
      seats,
      rules: {
        areas: ["core"],
        projects: {
          telar: {
            area: "core",
            repos: [
              {
                id: "telar",
                remote: "git@github.com:acme/telar.git",
                defaultBranch: "main",
                workspaceCacheFiles: [{ path: CARGO, content: ROOT_CARGO }],
              },
            ],
          },
        },
      },
    }),
    files: tracked,
    network() {
      throw new Error("no network");
    },
    process(req): WorldProcessResult {
      processes.push(req);
      if (req.executable === "getconf") {
        return cores === "probe-fails" ? result(1, "") : result(0, `${cores}\n`);
      }
      if (req.executable === "git") {
        const args = req.args ?? [];
        return result(
          0,
          args.includes("check-ref-format")
            ? `${args.at(-1) ?? ""}\n`
            : args.includes("hash-object")
              ? "0123456789abcdef0123456789abcdef01234567\n"
              : "",
        );
      }
      if (req.executable === "test") return result(1, "");
      const [g, s] = req.args ?? [];
      if (g === "thread" && s === "spawn") return result(0, '{"thread":{"id":"thread-1"}}');
      if (g === "thread" && s === "list") return result(0, '[{"id":"thread-other"}]');
      return result(0, "{}");
    },
  };
  return {
    files,
    processes,
    writes,
    wake: (seat, role, project) =>
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: seatRef(seat, role, project),
          prompt: "work",
          options: { project: "p1" },
        },
        powers,
      ).ref,
    end: (seat, role, project, ref) =>
      bbRunner.end({ seat: seatRef(seat, role, project), ref, options: { project: "p1" } }, powers),
  };
}

const builders = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ seat: `s-builder-${i + 1}`, role: "builder" }));

const num = (text: string | undefined, re: RegExp): number => {
  const m = re.exec(text ?? "");
  if (m?.[1] === undefined) throw new Error(`no match for ${String(re)} in ${text ?? "(missing)"}`);
  return Number(m[1]);
};
const jobsOf = (h: Host, seat: string): number =>
  num(h.files.read("workspaces", `${seat}/${CARGO}`), /^\s*jobs\s*=\s*(\d+)\s*$/m);
const testThreadsOf = (h: Host, seat: string): number =>
  num(h.files.read("workspaces", `${seat}/${SEAT_ENV}`), /RUST_TEST_THREADS\s*=\s*"?(\d+)/);
const nextestThreadsOf = (h: Host, seat: string): number =>
  num(h.files.read("workspaces", `${seat}/${SEAT_ENV}`), /NEXTEST_TEST_THREADS\s*=\s*"?(\d+)/);

describe("seat builds share the host's cores (c-000784)", () => {
  it("(doneWhen, I2) two builders on an 18-core host get worker counts that sum under 18", () => {
    const h = host(18, builders(2));
    for (const b of builders(2)) h.wake(b.seat, "builder", true);
    const perSeat = builders(2).map((b) => ({
      jobs: jobsOf(h, b.seat),
      tests: testThreadsOf(h, b.seat),
      nextest: nextestThreadsOf(h, b.seat),
    }));
    for (const key of ["jobs", "tests", "nextest"] as const) {
      const total = perSeat.reduce((a, s) => a + s[key], 0);
      expect(total, key).toBeLessThan(18);
      for (const s of perSeat) expect(s[key], key).toBeGreaterThanOrEqual(2);
    }
  });

  it("(I2) more builders still stay under the core count, and an 8-core host with two builders too", () => {
    for (const [cores, n] of [
      [18, 3],
      [18, 4],
      [18, 6],
      [8, 2],
    ] as const) {
      const h = host(cores, builders(n));
      for (const b of builders(n)) h.wake(b.seat, "builder", true);
      const total = builders(n).reduce((a, b) => a + jobsOf(h, b.seat), 0);
      expect(total, `${n} builders on ${cores} cores`).toBeLessThan(cores);
      for (const b of builders(n)) expect(jobsOf(h, b.seat)).toBeGreaterThanOrEqual(2);
    }
  });

  it("(I2) a lone builder never takes every core, and the floor of 2 holds on a 4-core host", () => {
    const solo = host(18, builders(1));
    solo.wake("s-builder-1", "builder", true);
    expect(jobsOf(solo, "s-builder-1")).toBeLessThan(18);
    const small = host(4, builders(2));
    for (const b of builders(2)) small.wake(b.seat, "builder", true);
    for (const b of builders(2)) expect(jobsOf(small, b.seat)).toBeGreaterThanOrEqual(2);
  });

  it("(I2) a probe that fails still budgets the seat: at least 2 workers and nice 10", () => {
    const h = host("probe-fails", builders(2));
    h.wake("s-builder-1", "builder", true);
    expect(jobsOf(h, "s-builder-1")).toBeGreaterThanOrEqual(2);
    expect(h.files.read("workspaces", `s-builder-1/${CARGO}`)).toMatch(/nice/);
  });

  it("(I2) builds and tests run at nice +10, in cargo's config and in the seat env file", () => {
    const h = host(18, builders(2));
    h.wake("s-builder-1", "builder", true);
    const cargo = h.files.read("workspaces", `s-builder-1/${CARGO}`);
    expect(cargo).toMatch(/"nice"/);
    expect(cargo).toMatch(/"10"/);
    expect(h.files.read("workspaces", `s-builder-1/${SEAT_ENV}`)).toMatch(/\b10\b/);
  });

  it("(I1) a project seat's budget files live beside its worktree, and the root cargo config keeps its target-dir untouched", () => {
    const h = host(18, builders(2));
    h.wake("s-builder-1", "builder", true);
    expect(h.files.read("workspaces", `s-builder-1/${CARGO}`)).toBeDefined();
    expect(h.files.read("workspaces", `s-builder-1/${SEAT_ENV}`)).toBeDefined();
    expect(h.files.read("workspaces", CARGO)).toBe(ROOT_CARGO);
    // The worktree itself (s-builder-1/telar) holds neither file, so git status stays clean.
    expect(h.files.read("workspaces", `s-builder-1/telar/${CARGO}`)).toBeUndefined();
    expect(h.files.read("workspaces", `s-builder-1/telar/${SEAT_ENV}`)).toBeUndefined();
  });

  it("(I1) a second wake of the same seat in the same conditions writes nothing", () => {
    const h = host(18, builders(2));
    h.wake("s-builder-1", "builder", true);
    const first = jobsOf(h, "s-builder-1");
    const before = h.writes.length;
    h.wake("s-builder-1", "builder", true);
    expect(h.writes.length).toBe(before);
    expect(jobsOf(h, "s-builder-1")).toBe(first);
  });

  it("(I1) a wake after the host's seat count changes gives the seat the new share", () => {
    const alone = host(18, builders(1));
    alone.wake("s-builder-1", "builder", true);
    const crowded = host(18, builders(6));
    crowded.wake("s-builder-1", "builder", true);
    expect(jobsOf(crowded, "s-builder-1")).toBeLessThan(jobsOf(alone, "s-builder-1"));
  });

  it("(I3) a chief of staff runs no probe and gets no budget files", () => {
    const h = host(18, [{ seat: "s-cos", role: "chief-of-staff" }]);
    h.wake("s-cos", "chief-of-staff", false);
    expect(h.processes.filter((p) => p.executable === "getconf")).toEqual([]);
    expect(h.files.read("workspaces", `s-cos/${CARGO}`)).toBeUndefined();
    expect(h.files.read("workspaces", `s-cos/${SEAT_ENV}`)).toBeUndefined();
    expect(h.writes).toEqual([]);
  });

  it("(I4) ending a project seat removes both budget files and leaves the root cargo config", () => {
    const h = host(18, builders(2));
    const ref = h.wake("s-builder-1", "builder", true);
    h.wake("s-builder-2", "builder", true);
    h.end("s-builder-1", "builder", true, ref);
    expect(h.files.read("workspaces", `s-builder-1/${CARGO}`)).toBeUndefined();
    expect(h.files.read("workspaces", `s-builder-1/${SEAT_ENV}`)).toBeUndefined();
    expect(h.files.read("workspaces", `s-builder-2/${CARGO}`)).toBeDefined();
    expect(h.files.read("workspaces", CARGO)).toBe(ROOT_CARGO);
  });
});
