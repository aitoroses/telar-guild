import type { GranteeGrantsDecl, NetworkGrantDecl, UpcastInput } from "telar/spec";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { guildWorld, type GuildWorld } from "../../world/index.ts";
import { guildInstallation, outcomeUpcaster } from "../index.ts";

// Proof from the order "the size-gate observer uses the host's authenticated GitHub access, and
// unauthenticated GitHub observers fail admission", written from its doneWhen and invariants
// alone: the guild GitHub grant carries the host secret "github:token", a guild installation whose
// GitHub grant lacks it fails admission, and the outcome upcaster backfills the two attempt fields.

const config = testConfig();
const isGithub = (n: NetworkGrantDecl) => n.authority === "api.github.com";

function withGithubSecrets(world: GuildWorld, secrets: readonly string[] | undefined): GuildWorld {
  const guild = world.grants["guild"];
  if (guild === undefined) throw new Error("guild grants missing");
  const network = (guild.network ?? []).map((n) => {
    if (!isGithub(n)) return n;
    const { secrets: _old, ...rest } = n;
    return secrets === undefined ? rest : { ...rest, secrets };
  });
  const next: GranteeGrantsDecl = { ...guild, network };
  return { ...world, grants: { ...world.grants, guild: next } };
}

describe("guild GitHub observers use the host's authenticated GitHub access", () => {
  const world = guildWorld(config);
  const github = (world.grants["guild"]?.network ?? []).find(isGithub);

  it("grants the GitHub API to guild with the secret github:token", () => {
    expect(github?.scheme).toBe("https");
    expect(github?.secrets).toContain("github:token");
  });

  it("admits the guild installation with that grant", () => {
    expect(() => guildInstallation(config, { world })).not.toThrow();
    const spec = guildInstallation(config);
    expect(JSON.stringify(spec.roster.grants)).toContain("github:token");
  });

  it("fails admission when the GitHub grant carries no secret", () => {
    expect(() => guildInstallation(config, { world: withGithubSecrets(world, undefined) })).toThrow(
      /github:token/,
    );
  });

  it("fails admission when the GitHub grant carries only the retired env secrets", () => {
    expect(() =>
      guildInstallation(config, {
        world: withGithubSecrets(world, ["env:GH_TOKEN", "env:GITHUB_TOKEN"]),
      }),
    ).toThrow(/github:token/);
  });
});

const input = (data: Record<string, unknown>): UpcastInput => ({
  case: "c-000502",
  protocol: "outcome",
  state: "result-sizing",
  from: "old",
  to: "new",
  data,
  facts: [],
});

describe("outcome upcaster backfills the attempt fields", () => {
  const base = { project: "telar-guild", head: "abc", round: "f-018000", resultKind: "built" };

  it("sets sizeAttempt and releaseAttempt to the empty string when missing", () => {
    const out = outcomeUpcaster.upcast(input(base)).data;
    expect(out["sizeAttempt"]).toBe("");
    expect(out["releaseAttempt"]).toBe("");
  });

  it("keeps attempt values a case already has", () => {
    const out = outcomeUpcaster.upcast(
      input({ ...base, sizeAttempt: "f-000010", releaseAttempt: "f-000020" }),
    ).data;
    expect(out["sizeAttempt"]).toBe("f-000010");
    expect(out["releaseAttempt"]).toBe("f-000020");
  });
});
