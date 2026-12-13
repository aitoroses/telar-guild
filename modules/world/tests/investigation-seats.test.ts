import { fakeFiles, fakeRead, mergeSeating, type WorldPowers } from "telar/spec";
import { CLAUDE_CODE_RUNNER_ID } from "telar/std";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_GUILD_SEATING,
  GUILD_ACP_RUNTIME_ID,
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
  it("stays manual under a team's ACP seating and rejects every launch override", () => {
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
