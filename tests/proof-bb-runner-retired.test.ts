import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import { admitGuildConfig } from "../modules/config/index.ts";
import { DEFAULT_GUILD_SEATING } from "../modules/world/index.ts";

const base = { format: "telar-guild.config/1", accounts: [], areas: [{ id: "guild" }], projects: [] };

function refusal(seating: unknown): string {
  const admitted = admitGuildConfig({ ...base, seating } as never);
  expect(Result.isFailure(admitted)).toBe(true);
  return JSON.stringify(admitted);
}

describe("the bb runner is retired", () => {
  it("refuses the legacy runner id at default level with RETIRED_RUNNER", () => {
    expect(refusal({ runner: "guild/runner/bb/1" })).toContain("RETIRED_RUNNER");
  });

  it("refuses the legacy runner id at role level with RETIRED_RUNNER", () => {
    expect(refusal({ roles: { lead: { runner: "guild/runner/bb/1" } } })).toContain(
      "RETIRED_RUNNER",
    );
  });

  it("admits an empty seating, and the default seating names no runner", () => {
    expect(Result.isSuccess(admitGuildConfig({ ...base, seating: {} } as never))).toBe(true);
    expect(DEFAULT_GUILD_SEATING.runner).toBeUndefined();
    expect(JSON.stringify(DEFAULT_GUILD_SEATING)).not.toContain("bb");
  });
});
