import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, inject } from "vitest";
import { createHostScratch, openingWorld, runTelar, teamConfigSource } from "./lib/host-harness.ts";
import { guild } from "../installation/installation.mjs";

const runtime = "guild/runtime/acp/1";
const profile = {
  runtime,
  account: "one",
  cfg: { executable: "demo", model: "small" },
  group: "small",
} as const;
const machine = {
  name: "shared",
  profiles: {
    first: profile,
    second: { ...profile, account: "two" },
    third: {
      ...profile,
      account: "three",
      cfg: { executable: "demo", model: "large" },
      group: "large",
    },
  },
  roles: { builder: ["third", "first", "second"] },
} as const;
const team = { name: "sample", machine };
const scratch = createHostScratch("named-profiles-");
function admit(config: unknown) {
  return guild.call({ type: "call", id: "1", point: "install:admit", args: { config } });
}
const spec = (config: unknown) =>
  guild.call({ type: "call", id: "1", point: "install:spec", args: { config } });
describe("named runtime profiles", () => {
  it("only enables build review when configured", () => {
    const stall = { warnAfterMs: 500, reviewAfterMs: 1500 };
    const enabled = guild.config({ ...team, machine: { ...machine, stall } });
    expect(admit(enabled)).toMatchObject({ type: "answer", value: [] });

    expect(spec(enabled)).toMatchObject({
      type: "answer",
      value: {
        rules: {
          turnReview: {
            ...stall,
            protocol: "outcome",
            state: "building",
            role: "builder",
            suspendTag: "Suspend",
          },
        },
      },
    });
    const ordinary = spec(guild.config(team));
    expect(ordinary.type).toBe("answer");
    expect(JSON.stringify(ordinary)).not.toContain('"suspended"');
  });
  it("reports the exact unknown reference through telar check", async () => {
    const world = openingWorld(scratch, "invalid-profile", [], inject("checkedRoot"));
    writeFileSync(
      join(world.config, "telar.config.ts"),
      teamConfigSource({ name: "acme", machine: { ...machine, roles: { builder: ["missing"] } } }),
    );
    const result = await runTelar(
      inject("telarBin"),
      ["check"],
      world.config,
      world.home,
      world.env,
    );
    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain("machine.roles.builder[0]");
    expect(result.stdout).toContain("machine.profiles");
  });
  it("opts in one role and leaves existing seating intact", () => {
    const config = guild.config({ ...team, seating: { roles: { lead: { manual: true } } } });
    expect(config.seating?.roles?.["lead"]).toEqual({ manual: true });
    expect(config.seating?.roles?.["builder"]).toMatchObject({
      machine: "shared",
      profileHook: "guild.profiles",
      profiles: [machine.profiles.third, machine.profiles.first, machine.profiles.second],
    });
    expect(admit(config)).toMatchObject({ type: "answer", value: [] });
  });
  it.each([
    [{ ...machine, roles: { builder: ["missing"] } }, "machine.roles.builder[0]"],
    [
      { ...machine, roles: { lead: ["first"] }, stall: { warnAfterMs: 1, reviewAfterMs: 2 } },
      "machine.stall",
    ],
    [{ ...machine, stall: { warnAfterMs: 0, reviewAfterMs: 2 } }, "machine.stall.warnAfterMs"],
    [{ ...machine, stall: { warnAfterMs: 2, reviewAfterMs: 2 } }, "machine.stall.reviewAfterMs"],
    [{ ...machine, roles: { builder: ["first", "first"] } }, "machine.roles.builder[1]"],
    [{ ...machine, roles: { nonexistent: ["first"] } }, "machine.roles.nonexistent"],
    [{ ...machine, roles: { builder: ["first", "third", "second"] } }, "machine.roles.builder[2]"],
    [
      {
        ...machine,
        profiles: {
          ...machine.profiles,
          second: { ...machine.profiles.second, cfg: { executable: "changed" } },
        },
      },
      "machine.roles.builder[2]",
    ],
    [
      { ...machine, profiles: { ...machine.profiles, first: { ...profile, cfg: {} } } },
      "machine.profiles.first.cfg",
    ],
  ] as const)("refuses invalid profile choices at %s", (invalid, path) => {
    const result = admit(guild.config({ ...team, machine: invalid }));
    expect(result.type).toBe("answer");
    if (result.type === "answer")
      expect(result.value).toContainEqual(expect.objectContaining({ path }));
  });
  it("refuses two execution paths for a role", () => {
    const result = admit(
      guild.config({ ...team, seating: { roles: { builder: { manual: true } } } }),
    );
    expect(result.type).toBe("answer");
    if (result.type === "answer")
      expect(result.value).toContainEqual(
        expect.objectContaining({ path: "machine.roles.builder" }),
      );
  });
  const routed = {
    ...team,
    areas: [{ id: "blue" }],
    accounts: [
      { id: "one", provider: "demo", cap: 1 },
      { id: "two", provider: "demo", cap: 1 },
    ],
  };
  const incompatible = { account: "one", model: "large" };
  const compatible = { account: "two", model: "small" };
  it.each([{ role: "builder" }, { area: "blue" }, {}] as const)(
    "refuses a route with no compatible model for %j",
    (match) => {
      const result = admit(guild.config({ ...routed, routing: [{ match, prefer: incompatible }] }));
      expect(result.type).toBe("answer");
      if (result.type === "answer")
        expect(result.value).toContainEqual(expect.objectContaining({ path: "routing[0].prefer" }));
    },
  );
  it("allows a shared role to use a compatible fallback on a broad route", () => {
    const routing = [{ match: {}, prefer: incompatible, fallback: [compatible] }];
    expect(admit(guild.config({ ...routed, routing }))).toMatchObject({
      type: "answer",
      value: [],
    });
  });
  it("keeps a broad route for other roles when a specific rule covers the shared role", () => {
    const routing = [
      { match: { area: "blue" }, prefer: incompatible },
      { match: { area: "blue", role: "builder" }, prefer: compatible },
    ] as const;
    expect(admit(guild.config({ ...routed, routing }))).toMatchObject({
      type: "answer",
      value: [],
    });
  });
  it("requires compatible fallbacks on a role-specific route", () => {
    const routing = [
      { match: { role: "builder" }, prefer: compatible, fallback: [incompatible] },
    ] as const;
    const result = admit(guild.config({ ...routed, routing }));
    expect(result.type).toBe("answer");
    if (result.type === "answer")
      expect(result.value).toContainEqual(
        expect.objectContaining({ path: "routing[0].fallback[0]" }),
      );
  });
  it("keeps all cases on a shared seat inside their allowed areas", () => {
    const config = guild.config({
      ...team,
      areas: [{ id: "blue" }, { id: "green" }],
      accounts: [
        { id: "one", provider: "demo", cap: 1, allowedAreas: ["blue"] },
        { id: "two", provider: "demo", cap: 1, enabled: false },
        { id: "three", provider: "demo", cap: 1 },
      ],
    });
    const select = (areas: string[]) =>
      guild.call({
        type: "call",
        id: "1",
        point: "hook:guild.profiles",
        args: {
          config,
          role: "builder",
          binding: { kind: "all" },
          cases: areas.map((area) => ({ protocol: "outcome", data: { area } })),
          accounts: ["one", "two", "three"],
        },
      });
    expect(select(["blue"])).toMatchObject({ value: ["three", "one"] });
    expect(select(["blue", "green"])).toMatchObject({ value: ["three"] });
    expect(select([])).toMatchObject({ value: ["three"] });
  });
  it("filters every fallback by area, existing cooldowns and the case's design size", () => {
    const config = guild.config({
      ...team,
      areas: [{ id: "blue" }, { id: "green" }],
      accounts: [
        { id: "one", provider: "demo", cap: 1, allowedAreas: ["blue"] },
        { id: "two", provider: "demo", cap: 1 },
        { id: "three", provider: "demo", cap: 1 },
      ],
      routing: [
        {
          match: { role: "builder", maxEstimatedLines: 80 },
          prefer: { account: "two" },
          fallback: [{ account: "three" }],
        },
      ],
    });
    expect(admit(config)).toMatchObject({ type: "answer", value: [] });
    const select = (
      area: string,
      estimatedLines: number,
      accounts = ["one", "two", "three"],
      kind = "case",
    ) =>
      guild.call({
        type: "call",
        id: "1",
        point: "hook:guild.profiles",
        args: {
          config,
          role: "builder",
          binding: { kind },
          cases: [{ protocol: "outcome", data: { area, estimatedLines } }],
          accounts,
        },
      });
    expect(select("blue", 80)).toMatchObject({ value: ["two", "three"] });
    expect(select("green", 80)).toMatchObject({ value: ["two", "three"] });
    expect(select("blue", 81)).toMatchObject({ value: ["three", "one", "two"] });
    expect(select("green", 80, ["one"])).toMatchObject({ value: [] });
    expect(select("green", 80, ["one", "two", "three"], "all")).toMatchObject({
      value: ["three", "two"],
    });
  });
});
