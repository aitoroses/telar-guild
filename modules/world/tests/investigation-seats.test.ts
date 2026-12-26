import { fakeFiles, fakeRead, mergeSeating, type WorldPowers } from "telar/spec";
import { CLAUDE_CODE_RUNNER_ID } from "telar/std";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GUILD_SEATING,
  GUILD_ACP_RUNTIME_ID,
  GUILD_RUNNERS,
  admitRunnerSurfaces,
  deriveRunnerProcessGrants,
  guildAcpRuntime,
  type GuildSeating,
} from "../index.ts";

const profile = {
  runtime: GUILD_ACP_RUNTIME_ID,
  account: "sample",
  cfg: { executable: "example" },
} as const;

const merged = (settings: GuildSeating) => mergeSeating(DEFAULT_GUILD_SEATING, settings) ?? {};

describe.each(["retro", "gardener"])("%s isolation", (role) => {
  it("stays manual under a team's ACP seating and rejects general purpose overrides", () => {
    const ordinary = merged({ roles: { builder: { profile } } });
    expect(ordinary.roles?.[role]).toEqual({ manual: true });
    expect(admitRunnerSurfaces(ordinary)).toEqual([]);
    const forbidden: readonly GuildSeating[] = [
      { roles: { [role]: { manual: false } } },
      { roles: { [role]: { runner: CLAUDE_CODE_RUNNER_ID } } },
      { roles: { [role]: { profile } } },
      { roles: { [role]: { machine: "shared", profiles: [profile] } } },
    ];
    for (const setting of forbidden) {
      const problems = admitRunnerSurfaces(merged(setting));
      expect(problems).toHaveLength(1);
      expect(problems[0]?.path).toBe("seating.roles." + role);
      expect(problems[0]?.message).toContain("isolation");
      expect(deriveRunnerProcessGrants(setting)).toEqual({ guild: [], std: [] });
    }
  });

  it("only grants the investigation worker its three fixed operations", () => {
    const runner = GUILD_RUNNERS[1].id;
    const enabled = merged({ roles: { [role]: { manual: false, runner } } });
    expect(admitRunnerSurfaces(enabled)).toEqual([]);
    expect(deriveRunnerProcessGrants(enabled)).toEqual({
      guild: ["start", "poll", "end"].map((op) => ({
        executable: "guild-investigate",
        args: [op],
      })),
      std: [],
    });
    expect(admitRunnerSurfaces(merged({ roles: { [role]: { runner } } }))).not.toEqual([]);
    expect(admitRunnerSurfaces({ roles: { builder: { runner } } })).not.toEqual([]);
    expect(admitRunnerSurfaces({ runner })).not.toEqual([]);
  });

  it("binds the relay to its case, resumes polling and ignores output after closure", () => {
    const runner = GUILD_RUNNERS[1];
    const id = "c-000001";
    const seat = {
      installation: "team",
      role,
      seat: "s-000001",
      binding: { kind: "case", case_id: id },
    } as const;
    const current = {
      id,
      protocol: role === "retro" ? "retro" : "garden",
      state: role === "retro" ? "analyzing" : "gardening",
      data: { project: "app", interviews: role === "retro" },
      parent: null,
      scope: null,
      phase: "open" as const,
    };
    const operations: string[] = [];
    let response: object = { state: "working" };
    const startedAt = "2026-01-01T00:00:00Z",
      endedAt = "2026-01-01T00:00:01Z";
    const powers: WorldPowers = {
      read: fakeRead({ cases: [current] }),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("network");
      },
      process(req) {
        operations.push(...(req.args ?? []));
        return { stdout: JSON.stringify(response), stderr: "", exitCode: 0, startedAt, endedAt };
      },
    };
    const input = {
      seat,
      options: {},
      continuing: false,
      prompt: "",
      debts: [{ case: id, role, shape: "answer" }],
    };
    expect(() => runner.wake({ ...input, debts: [] }, powers)).toThrow();
    const { ref } = runner.wake(input, powers);
    runner.wake({ ...input, ref, continuing: true }, powers);
    expect(runner.poll({ ref, options: {} }, powers).state).toBe("working");
    const source = {
      files: [
        { path: "a.ts", line: 1 },
        { path: "b.md", line: 1 },
      ],
    };
    const scoped = {
      ...powers,
      read: fakeRead({ cases: [{ ...current, data: { ...current.data, source } }] }),
    };
    for (const location of [2, 3, "private diagnostic", 1.5, undefined]) {
      response = { state: "failed", reason: "source", location, summary: "untrusted diagnostic" };
      const label = role === "gardener" && location === 2 ? "Source location 2" : "Source";
      expect(runner.poll({ ref, options: {} }, scoped).answers?.[0]?.payload).toEqual({
        _tag: "Blocked",
        summary:
          label + " unavailable. Check the worker's file policy, repository and line number.",
      });
    }
    for (const [reason, summary] of [
      ["catalog", "No usable source catalog. Check the entries and size limits before selection."],
      ["no-match", "No excerpts selected. Check coverage or supply measured locations."],
      [
        "invalid-picks",
        "Invalid excerpt selection. Check for one to five distinct catalog numbers.",
      ],
    ]) {
      response = { state: "failed", reason, summary: "untrusted diagnostic" };
      expect(runner.poll({ ref, options: {} }, powers).answers?.[0]?.payload).toEqual({
        _tag: "Blocked",
        summary,
      });
    }
    response = { state: "failed", reason: "revision", summary: "untrusted diagnostic" };
    expect(runner.poll({ ref, options: {} }, powers).answers?.[0]?.payload).toEqual({
      _tag: "Blocked",
      summary:
        "Revision unavailable. Verify a named repository ref contains the exact measured commit.",
    });
    response = { state: "failed", reason: "unavailable", summary: "untrusted diagnostic" };
    expect(runner.poll({ ref, options: {} }, powers).answers).toEqual([
      {
        case: id,
        payload: {
          _tag: "Blocked",
          summary: "No eligible visible outcome. Check the target before opening a replacement.",
        },
      },
    ]);
    response = {
      state: "failed",
      reason: "analysis",
      usage: { startedAt, endedAt, analystUsd: 0.07, usd: 1, cases: ["c-999999"] },
      summary: "untrusted diagnostic",
      proposal: { title: "Not approved" },
    };
    // The host runs poll in QuickJS without the Date global.
    const pollWithoutClock = () => {
      vi.stubGlobal("Date", undefined);
      try {
        return runner.poll({ ref, options: {} }, powers);
      } finally {
        vi.unstubAllGlobals();
      }
    };
    const failed = pollWithoutClock();
    expect(failed.answers).toEqual([
      {
        case: id,
        payload: {
          _tag: "Blocked",
          summary: "Analyst did not return a valid report. Check the scope and worker diagnostics.",
        },
      },
    ]);
    expect(failed.work).toEqual([
      {
        id: ref,
        cases: [id],
        startedAt,
        endedAt,
        evidence: { readings: { "analyst.usd": 0.07 }, readingsScope: "turn" },
      },
    ]);
    const offsetStart = "2026-01-01T01:00:00.164+01:00";
    response = {
      state: "failed",
      reason: "worker",
      usage: { startedAt: offsetStart, endedAt, analystUsd: 0.05 },
    };
    const workerFailure = pollWithoutClock();
    expect(workerFailure.answers?.[0]?.payload).toMatchObject({ _tag: "Blocked" });
    expect(workerFailure.work?.[0]?.startedAt).toBe(offsetStart);
    for (const usage of [
      undefined,
      { startedAt: "invalid", endedAt, analystUsd: 1 },
      { startedAt, endedAt: "2026-02-29T00:00:00Z", analystUsd: 1 },
      { startedAt, endedAt: "2026-01-07T00:00:00+24:00", analystUsd: 1 },
      { startedAt: offsetStart, endedAt: startedAt, analystUsd: 1 },
      { startedAt, endedAt, analystUsd: -1 },
      { startedAt: endedAt, endedAt: startedAt, analystUsd: 1 },
    ]) {
      response = { state: "failed", reason: "analysis", usage };
      const blocked = pollWithoutClock();
      expect(blocked.work).toBeUndefined();
      expect(blocked.answers).toEqual(failed.answers);
    }
    response = {
      state: "done",
      summary: "One fix",
      startedAt,
      endedAt,
      usd: 0.1,
      proposal: { _tag: "Accept", title: "One fix" },
      case: "c-999999",
    };
    const done = runner.poll({ ref, options: {} }, powers);
    expect(done.answers).toEqual([
      { case: id, payload: { _tag: "Propose", title: "One fix" } },
      { case: id, payload: { _tag: "Submit", summary: "One fix" } },
    ]);
    expect(done.work?.[0]?.evidence?.readingsScope).toBe("turn");
    response = { ...response, observation: { _tag: "Accept", sample: "c-000003" } };
    if (role === "retro") {
      expect(runner.poll({ ref, options: {} }, powers).answers?.[0]).toEqual({
        case: id,
        payload: { _tag: "Observe", sample: "c-000003" },
      });
    } else {
      expect(() => runner.poll({ ref, options: {} }, powers)).toThrow("Observation requires Retro");
    }
    expect(
      runner.poll(
        { ref, options: {} },
        { ...powers, read: fakeRead({ cases: [{ ...current, phase: "cancelled" }] }) },
      ).answers,
    ).toBeUndefined();
    runner.end({ seat, ref, options: {} }, powers);
    expect(operations).toEqual(["start", ...Array<string>(22).fill("poll"), "end"]);
  });

  it("refuses direct launch before reading files, opening worktrees or starting a process", () => {
    const seat = {
      installation: "team",
      role,
      seat: "s-000001",
      binding: { kind: "case", case_id: "c-000001" },
    } as const;
    const powers: WorldPowers = {
      read: fakeRead(),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("unexpected network");
      },
      process() {
        throw new Error("unexpected process");
      },
    };
    expect(() =>
      guildAcpRuntime.start(
        { seat, profile, prompt: "inspect", workspace: "scratch", session: "", debts: [] },
        powers,
      ),
    ).toThrow(expect.objectContaining({ code: "ISOLATION_REQUIRED" }));
  });
});
