import { writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { guild } from "../installation/installation.mjs";
import {
  MANUAL_ROLES,
  acmeConfig,
  acpSeating,
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-cargo-seating-");

function optedInProjectConfig(origin: string, cargoProofCache: boolean | undefined = true) {
  const base = acmeConfig(origin);
  const [project] = base.projects;
  return {
    ...base,
    projects: [
      {
        ...project,
        ...(cargoProofCache !== undefined ? { cargoProofCache } : {}),
      },
    ],
  };
}

function admitViaInstall(config: unknown) {
  return guild.call({ type: "call", id: "admit-1", point: "install:admit", args: { config } });
}

describe("cargo effective seating admission", () => {
  const sharedWorld = checkpoint(() =>
    Promise.resolve(openingWorld(scratch, "seating-shared", [], inject("checkedRoot"))),
  );

  it("returns structured admission errors (not HANDLER_ERROR) on malformed projects without opt-in", () => {
    const base = acmeConfig("https://example.com/storefront.git");
    const objectProjects = admitViaInstall({ ...base, name: "acme", projects: {} });
    expect(objectProjects).toMatchObject({ type: "answer" });
    if (objectProjects.type === "answer" && Array.isArray(objectProjects.value)) {
      expect(
        objectProjects.value.some(
          (p: unknown) =>
            typeof p === "object" && p !== null && Reflect.get(p, "path") === "projects",
        ),
      ).toBe(true);
    }

    const nullProject = admitViaInstall({ ...base, name: "acme", projects: [null] });
    expect(nullProject).toMatchObject({ type: "answer" });
    if (nullProject.type === "answer" && Array.isArray(nullProject.value)) {
      expect(
        nullProject.value.some(
          (p: unknown) =>
            typeof p === "object" && p !== null && Reflect.get(p, "path") === "projects[0]",
        ),
      ).toBe(true);
    }

    // Malformed profile entry in seating on an opted-in project also never throws HANDLER_ERROR
    const optedIn = optedInProjectConfig("https://example.com/storefront.git", true);
    const nullProfile = admitViaInstall({
      ...optedIn,
      name: "acme",
      seating: { roles: { builder: { mode: "turn", profiles: [null] } } },
    });
    expect(nullProfile).toMatchObject({ type: "answer" });
  });

  it("refuses non-Guild ACP fallback profile on a proof role when cargoProofCache is enabled", async () => {
    const binPath = inject("telarBin");
    const world = await sharedWorld();
    const stdAcpProfile = {
      runtime: "telar.std/runtime/acp/1",
      account: "acct-std",
      cfg: { executable: world.acp.executable, args: [world.acp.cfgFile] },
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...optedInProjectConfig(world.origin, true),
        seating: acpSeating(world.acp, {
          user: { manual: true },
          reviewer: {
            mode: "turn",
            profiles: [world.acp.profile("acct-primary"), stdAcpProfile],
          },
        }),
      }),
      "utf8",
    );
    const fallbackRefused = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(fallbackRefused.status).not.toBe(0);
    expect(fallbackRefused.stdout + fallbackRefused.stderr).toContain(
      "CARGO_PROOF_CACHE_REQUIRES_GUILD_ACP",
    );
    expect(fallbackRefused.stdout + fallbackRefused.stderr).toContain(
      "seating.roles.reviewer.profiles[1].runtime",
    );
  });

  it("refuses inherited headless runners on an automated proof role when cargoProofCache is enabled", async () => {
    const binPath = inject("telarBin");
    const world = await sharedWorld();
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...optedInProjectConfig(world.origin, true),
        seating: {
          runner: "telar.std/runner/claude-code/1",
          roles: {
            user: { manual: true },
            "chief-of-staff": { manual: true },
            area: { manual: true },
            "area-architect": { manual: true },
            topic: { manual: true },
            lead: { manual: true },
            architect: { manual: true },
            reviewer: { manual: true },
            verifier: { manual: true },
          },
        },
      }),
      "utf8",
    );
    const runnerRefused = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(runnerRefused.status).not.toBe(0);
    expect(runnerRefused.stdout + runnerRefused.stderr).toContain(
      "CARGO_PROOF_CACHE_REQUIRES_GUILD_ACP",
    );
    expect(runnerRefused.stdout + runnerRefused.stderr).toContain("builder");
  });

  it.each(["CARGO_TARGET_DIR", "CARGO_BUILD_BUILD_DIR", "CARGO_BUILD_TARGET_DIR"] as const)(
    "refuses static %s override in profile cfg.env when cargoProofCache is enabled",
    async (badKey) => {
      const binPath = inject("telarBin");
      const world = await sharedWorld();
      const baseProfile = world.acp.profile("acct-primary");
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          ...optedInProjectConfig(world.origin, true),
          seating: acpSeating(world.acp, {
            user: { manual: true },
            builder: {
              mode: "turn",
              profile: {
                ...baseProfile,
                cfg: { ...baseProfile.cfg, env: { [badKey]: "/tmp/shared-target" } },
              },
            },
          }),
        }),
        "utf8",
      );
      const envRefused = await runTelar(binPath, ["check"], world.config, world.home, world.env);
      expect(envRefused.status, badKey).not.toBe(0);
      expect(envRefused.stdout + envRefused.stderr, badKey).toContain(
        "CARGO_PROOF_CACHE_ENV_CONFLICT",
      );
      expect(envRefused.stdout + envRefused.stderr, badKey).toContain(badKey);
    },
  );

  it("keeps manual proof routes and unrelated roles unchanged at admission", async () => {
    const binPath = inject("telarBin");
    const world = await sharedWorld();
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...optedInProjectConfig(world.origin, true),
        seating: {
          roles: {
            ...MANUAL_ROLES,
            area: { manual: true },
            lead: { runner: "telar.std/runner/claude-code/1" },
          },
        },
      }),
      "utf8",
    );
    const manualOk = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(manualOk.status, manualOk.stdout + manualOk.stderr).toBe(0);
  });

  it("keeps disabled projects unchanged at admission even with headless runners on proof roles", async () => {
    const binPath = inject("telarBin");
    const world = await sharedWorld();
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...optedInProjectConfig(world.origin, false),
        seating: {
          roles: {
            ...MANUAL_ROLES,
            area: { manual: true },
            builder: { runner: "telar.std/runner/claude-code/1" },
          },
        },
      }),
      "utf8",
    );
    const disabledOk = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(disabledOk.status, disabledOk.stdout + disabledOk.stderr).toBe(0);
  });

  it("admits opted-in projects when all automated proof roles use Guild ACP", async () => {
    const binPath = inject("telarBin");
    const world = await sharedWorld();
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...optedInProjectConfig(world.origin, true),
        seating: acpSeating(world.acp, { user: { manual: true }, area: { manual: true } }),
      }),
      "utf8",
    );
    const guildAcpOk = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(guildAcpOk.status, guildAcpOk.stdout + guildAcpOk.stderr).toBe(0);
  });
});
