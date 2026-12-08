import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type FakeReadSeat,
  type RunnerSeatRef,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  DEFAULT_HOST_CORES,
  HOST_CPU_PROBE_GRANT,
  SEAT_NICE_INCREMENT,
  bbRunner,
  buildRotatedPrompt,
  cleanupSeatCpuBudget,
  computeSeatCpuBudget,
  detectHostCores,
  materializeSeatCpuBudget,
  renderSeatCargoConfig,
  renderSeatEnvFile,
} from "../index.ts";

const AT = "2026-12-08T10:00:00.000Z";
const ROOT_CARGO = '[build]\ntarget-dir = "/r/cache/app/cargo-target"\n';

const ok = (stdout: string): WorldProcessResult => ({
  exitCode: 0,
  stdout,
  stderr: "",
  startedAt: AT,
  endedAt: AT,
});

const fail = (stderr = "error"): WorldProcessResult => ({
  exitCode: 1,
  stdout: "",
  stderr,
  startedAt: AT,
  endedAt: AT,
});

function makeSeat(id: string, role: string, phase: FakeReadSeat["phase"] = "active"): FakeReadSeat {
  return {
    id,
    role,
    phase,
    binding: { kind: "field", field: "project", value: "core" },
    eligibleFor: [],
    labels: {},
  };
}

function makeProjectSeatRef(seat: string, role: string): RunnerSeatRef {
  return {
    installation: "acme",
    seat,
    role,
    binding: { kind: "field", field: "project", value: "core" },
  };
}

function makeNonProjectSeatRef(seat: string, role: string): RunnerSeatRef {
  return {
    installation: "acme",
    seat,
    role,
    binding: { kind: "all" },
  };
}

describe("bb-cpu budget helpers", () => {
  it("computes core-share math for 18-core (1/2/3/4/6 builders), 8-core, and 4-core hosts", () => {
    const cases: readonly (readonly [number, number, number])[] = [
      [18, 1, 7],
      [18, 2, 7],
      [18, 3, 4],
      [18, 4, 3],
      [18, 6, 2],
      [18, 10, 2],
      [8, 2, 3],
      [4, 1, 2],
      [4, 2, 2],
      [4, 4, 2],
    ];
    for (const [cores, count, expected] of cases) {
      const seats = Array.from({ length: count }, (_, i) => makeSeat(`s-b-${i + 1}`, "builder"));
      const budget = computeSeatCpuBudget(cores, seats, { seat: "s-b-1", role: "builder" });
      expect(budget.workers, `${count} builders on ${cores} cores`).toBe(expected);
      expect(budget.nice).toBe(SEAT_NICE_INCREMENT);
      expect(budget.env).toEqual({
        TELAR_EXPLORE_WORKERS: String(expected),
        CARGO_BUILD_JOBS: String(expected),
        RUST_TEST_THREADS: String(expected),
        NEXTEST_TEST_THREADS: String(expected),
        RAYON_NUM_THREADS: String(expected),
        TELAR_SEAT_WORKERS: String(expected),
        TELAR_NICE: "10",
      });
    }
  });

  it("counts only distinct active builder/verifier seats and includes currentSeat when applicable", () => {
    const seats: readonly FakeReadSeat[] = [
      makeSeat("s-1", "builder", "active"),
      makeSeat("s-2", "verifier", "active"),
      makeSeat("s-3", "builder", "closed"),
      makeSeat("s-4", "reviewer", "active"),
      makeSeat("s-5", "lead", "active"),
    ];
    // Existing 2 active build seats + new current builder s-6 = 3 -> floor(14 / 3) = 4
    expect(computeSeatCpuBudget(18, seats, { seat: "s-6", role: "builder" }).workers).toBe(4);
    // Already-listed s-1 is not double counted: 2 active build seats -> floor(14 / 2) = 7
    expect(computeSeatCpuBudget(18, seats, { seat: "s-1", role: "builder" }).workers).toBe(7);
    // Reviewer does not add to build-seat divisor: 2 active build seats -> 7
    expect(computeSeatCpuBudget(18, seats, { seat: "s-4", role: "reviewer" }).workers).toBe(7);
  });

  it("detects host cores via getconf and fails soft to DEFAULT_HOST_CORES", () => {
    const reqs: WorldProcessRequest[] = [];
    const cores = detectHostCores({
      process(req) {
        reqs.push(req);
        return ok("18\n");
      },
    });
    expect(cores).toBe(18);
    expect(reqs).toEqual([HOST_CPU_PROBE_GRANT]);

    expect(detectHostCores({ process: () => fail("no getconf") })).toBe(DEFAULT_HOST_CORES);
    expect(detectHostCores({ process: () => ok("0\n") })).toBe(DEFAULT_HOST_CORES);
    expect(detectHostCores({ process: () => ok("not-a-number\n") })).toBe(DEFAULT_HOST_CORES);
    expect(
      detectHostCores({
        process() {
          throw new Error("boom");
        },
      }),
    ).toBe(DEFAULT_HOST_CORES);
  });

  it("renders valid Cargo TOML and POSIX seat env files", () => {
    const budget = computeSeatCpuBudget(
      18,
      [makeSeat("s-1", "builder"), makeSeat("s-2", "builder")],
      { seat: "s-1", role: "builder" },
    );
    const toml = renderSeatCargoConfig(budget);
    const parsed: unknown = JSON.parse(
      execFileSync(
        "python3",
        [
          "-I",
          "-c",
          "import json, sys, tomllib; print(json.dumps(tomllib.load(sys.stdin.buffer)))",
        ],
        { input: toml, encoding: "utf8" },
      ),
    );
    expect(parsed).toEqual({
      build: { jobs: 7, "rustc-wrapper": "nice" },
      target: { "cfg(all())": { runner: ["nice", "-n", "10"] } },
      env: {
        TELAR_EXPLORE_WORKERS: "7",
        CARGO_BUILD_JOBS: "7",
        RUST_TEST_THREADS: "7",
        NEXTEST_TEST_THREADS: "7",
        RAYON_NUM_THREADS: "7",
      },
    });

    const envFile = renderSeatEnvFile(budget);
    expect(envFile).toBe(
      [
        "export TELAR_EXPLORE_WORKERS=7",
        "export CARGO_BUILD_JOBS=7",
        "export RUST_TEST_THREADS=7",
        "export NEXTEST_TEST_THREADS=7",
        "export RAYON_NUM_THREADS=7",
        "export TELAR_SEAT_WORKERS=7",
        "export TELAR_NICE=10",
        "",
      ].join("\n"),
    );
  });

  it("materializes idempotently and cleans up best-effort without throwing", () => {
    const files = fakeFiles({ roots: { workspaces: { ".cargo/config.toml": ROOT_CARGO } } });
    const writes: string[] = [];
    const rmdirs: WorldProcessRequest[] = [];
    const powers: Pick<WorldPowers, "files" | "process" | "read" | "roots"> = {
      roots: { workspaces: "/r/workspaces" },
      files: {
        read: (root, path) => files.read(root, path),
        write: (root, path, content) => {
          writes.push(`${root}:${path}`);
          files.write(root, path, content);
        },
        remove: (root, path) => files.remove(root, path),
      },
      read: fakeRead({ seats: [makeSeat("s-1", "builder"), makeSeat("s-2", "builder")] }),
      process(req) {
        if (req.executable === "getconf") return ok("18\n");
        if (req.executable === "rmdir") {
          rmdirs.push(req);
          return ok("");
        }
        return fail();
      },
    };
    const seat = makeProjectSeatRef("s-1", "builder");
    materializeSeatCpuBudget(seat, powers);
    expect(writes).toEqual(["workspaces:s-1/.cargo/config.toml", "workspaces:s-1/.telar-seat.env"]);
    materializeSeatCpuBudget(seat, powers);
    expect(writes).toHaveLength(2);

    cleanupSeatCpuBudget(seat, powers);
    expect(files.read("workspaces", "s-1/.cargo/config.toml")).toBeUndefined();
    expect(files.read("workspaces", "s-1/.telar-seat.env")).toBeUndefined();
    expect(files.read("workspaces", ".cargo/config.toml")).toBe(ROOT_CARGO);
    expect(rmdirs).toEqual([{ executable: "rmdir", args: ["s-1/.cargo"], cwd: "/r/workspaces" }]);

    expect(() =>
      cleanupSeatCpuBudget(seat, {
        roots: { workspaces: "/r/workspaces" },
        files: {
          read: () => undefined,
          write: () => {},
          remove: () => {
            throw new Error("cannot remove");
          },
        },
        process: () => {
          throw new Error("cannot rmdir");
        },
      }),
    ).not.toThrow();
  });
});

function makeHost(
  seats: readonly FakeReadSeat[],
  opts?: { readonly routed?: boolean; readonly existingThread?: boolean },
) {
  const files = fakeFiles({
    roots: { workspaces: { ".cargo/config.toml": ROOT_CARGO }, cache: {} },
  });
  const writes: string[] = [];
  const calls: WorldProcessRequest[] = [];
  const nowMs = Date.parse(AT);
  const rules: Record<string, unknown> = {
    areas: ["core"],
    projects: {
      core: {
        area: "core",
        repos: [
          {
            id: "app",
            remote: "git@github.com:acme/app.git",
            defaultBranch: "main",
            workspaceCacheFiles: [{ path: ".cargo/config.toml", content: ROOT_CARGO }],
          },
        ],
      },
    },
    ...(opts?.routed === true
      ? {
          accounts: [
            {
              id: "acct-1",
              provider: "acp-claude",
              cap: 0.8,
              allowedAreas: ["core"],
              enabled: true,
            },
            {
              id: "acct-2",
              provider: "acp-codex",
              cap: 0.8,
              allowedAreas: ["core"],
              enabled: true,
            },
          ],
          routing: [
            {
              match: { area: "core", role: "builder" },
              prefer: { account: "acct-2" },
              fallback: [{ account: "acct-1" }],
            },
          ],
        }
      : {}),
  };
  const powers: WorldPowers = {
    roots: {
      config: "/r/config",
      home: "/r/home",
      repos: "/r/repos",
      workspaces: "/r/workspaces",
      cache: "/r/cache",
    },
    read: fakeRead({ seats, rules }),
    files: {
      read: (root, path) => files.read(root, path),
      write: (root, path, content) => {
        writes.push(`${root}:${path}`);
        files.write(root, path, content);
      },
      remove: (root, path) => files.remove(root, path),
    },
    network() {
      throw new Error("no network");
    },
    process(req): WorldProcessResult {
      calls.push(req);
      if (req.executable === "getconf") return ok("18\n");
      if (req.executable === "git") {
        const args = req.args ?? [];
        return ok(
          args.includes("check-ref-format")
            ? `${args.at(-1) ?? ""}\n`
            : args.includes("hash-object")
              ? "0123456789abcdef0123456789abcdef01234567\n"
              : "",
        );
      }
      if (req.executable === "test") return fail();
      if (req.executable === "rmdir") return ok("");
      const [group, sub] = req.args ?? [];
      if (group === "provider" && sub === "list") {
        return ok(
          JSON.stringify([
            { id: "acp-claude", available: true },
            { id: "acp-codex", available: true },
          ]),
        );
      }
      if (group === "thread" && sub === "list") {
        if (opts?.existingThread === true) {
          return ok(
            JSON.stringify([
              {
                id: "thread-adopted",
                projectId: "p1",
                title: "builder · core",
                status: "idle",
                createdAt: nowMs - 60_000,
                environmentPath: "/r/workspaces/s-b-1/app",
              },
            ]),
          );
        }
        return ok("[]");
      }
      if (group === "thread" && sub === "spawn") {
        return ok('{"thread":{"id":"thread-new"}}');
      }
      return ok("{}");
    },
  };
  return { files, writes, calls, powers };
}

describe("bbRunner CPU budget wiring", () => {
  it("materializes budget and passes env on spawn, follow-up wake, rotation, and cleans up on end", () => {
    const seats = [
      {
        ...makeSeat("s-b-1", "builder"),
        holder: {
          runner: "bb",
          thread: "thread-old",
          account: "acct-1",
          routedAccount: "acct-1",
          routedPrefer: "acct-1",
          provider: "acp-claude",
        },
      },
      makeSeat("s-b-2", "builder"),
    ];
    const unrouted = makeHost(seats);
    const seat = makeProjectSeatRef("s-b-1", "builder");
    const woke = bbRunner.wake(
      { debts: [], continuing: false, seat, prompt: "build", options: { project: "p1" } },
      unrouted.powers,
    );
    const spawnCall = unrouted.calls.find((c) => c.executable === "bb" && c.args?.[1] === "spawn");
    expect(spawnCall?.env).toEqual({
      TELAR_SEAT: "acme/s-b-1",
      TELAR_EXPLORE_WORKERS: "7",
      CARGO_BUILD_JOBS: "7",
      RUST_TEST_THREADS: "7",
      NEXTEST_TEST_THREADS: "7",
      RAYON_NUM_THREADS: "7",
      TELAR_SEAT_WORKERS: "7",
      TELAR_NICE: "10",
    });
    expect(spawnCall?.stdin).toContain("../.telar-seat.env");

    // Follow-up wake passes budget env and writes nothing new when concurrency is unchanged
    const writesBeforeFollowUp = unrouted.writes.length;
    bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat,
        ref: woke.ref,
        prompt: "keep going",
        options: { project: "p1" },
      },
      unrouted.powers,
    );
    expect(unrouted.writes.length).toBe(writesBeforeFollowUp);
    const tellCall = unrouted.calls.find((c) => c.executable === "bb" && c.args?.[1] === "tell");
    expect(tellCall?.env?.["TELAR_SEAT_WORKERS"]).toBe("7");
    expect(tellCall?.env?.["TELAR_NICE"]).toBe("10");

    // End removes both seat budget files and preserves root Cargo config
    bbRunner.end({ seat, ref: woke.ref, options: { project: "p1" } }, unrouted.powers);
    expect(unrouted.files.read("workspaces", "s-b-1/.cargo/config.toml")).toBeUndefined();
    expect(unrouted.files.read("workspaces", "s-b-1/.telar-seat.env")).toBeUndefined();
    expect(unrouted.files.read("workspaces", ".cargo/config.toml")).toBe(ROOT_CARGO);

    // Rotation materializes budget, passes env, and includes budget note in rotated prompt
    const routed = makeHost(seats, { routed: true });
    bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat,
        ref: "thread-old",
        prompt: "continue",
        options: { project: "p1" },
      },
      routed.powers,
    );
    const rotatedSpawn = routed.calls.find((c) => c.executable === "bb" && c.args?.[1] === "spawn");
    expect(rotatedSpawn?.env?.["TELAR_SEAT_WORKERS"]).toBe("7");
    expect(rotatedSpawn?.stdin).toContain("../.telar-seat.env");
    expect(routed.files.read("workspaces", "s-b-1/.cargo/config.toml")).toContain("jobs = 7");
    // Adoption materializes budget, passes env, and includes budget note on tell
    const adopted = makeHost([makeSeat("s-b-1", "builder"), makeSeat("s-b-2", "builder")], {
      existingThread: true,
    });
    const adoptedWoke = bbRunner.wake(
      { debts: [], continuing: false, seat, prompt: "resume", options: { project: "p1" } },
      adopted.powers,
    );
    expect(adoptedWoke.ref).toBe("thread-adopted");
    const adoptedTell = adopted.calls.find((c) => c.executable === "bb" && c.args?.[1] === "tell");
    expect(adoptedTell?.env?.["TELAR_SEAT_WORKERS"]).toBe("7");
    expect(adoptedTell?.stdin).toContain("../.telar-seat.env");
    expect(adopted.files.read("workspaces", "s-b-1/.cargo/config.toml")).toContain("jobs = 7");
  });

  it("skips getconf and budget files for non-project seats and omits budget note without worktree", () => {
    const h = makeHost([makeSeat("s-cos", "chief-of-staff")]);
    const cos = makeNonProjectSeatRef("s-cos", "chief-of-staff");
    bbRunner.wake(
      { debts: [], continuing: false, seat: cos, prompt: "hello", options: { project: "p1" } },
      h.powers,
    );
    expect(h.calls.filter((c) => c.executable === "getconf")).toEqual([]);
    expect(h.writes).toEqual([]);
    const spawn = h.calls.find((c) => c.executable === "bb" && c.args?.[1] === "spawn");
    expect(spawn?.env).toEqual({ TELAR_SEAT: "acme/s-cos" });
    expect(spawn?.stdin).toBe("hello");
    expect(buildRotatedPrompt(cos, "thr_1", "move", false, "next")).not.toContain(
      "../.telar-seat.env",
    );
    expect(
      buildRotatedPrompt(makeProjectSeatRef("s-b-1", "builder"), "thr_1", "move", true, "next"),
    ).toContain("../.telar-seat.env");
  });
});
