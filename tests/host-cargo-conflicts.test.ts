import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { fakeFiles, fakeRead } from "telar/spec";
import {
  CACHEDIR_TAG_SIGNATURE,
  GUILD_ACP_RUNTIME_ID,
  cargoCacheDirTag,
  deriveCargoProofCachePlan,
  guildAcpRuntime,
} from "../modules/world/index.ts";
import { readRecordedAcpEvents, writeEnvAcp } from "./lib/cargo-proof-harness.ts";
import {
  MANUAL_ROLES,
  acmeConfig,
  acpSeating,
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";
import { parseStatusView } from "./lib/trail-seats.ts";

const scratch = createHostScratch("host-cargo-conflicts-");

// In a fresh single-area, single-outcome installation, area gets s-000001 and architect gets s-000002.
const FIRST_ARCHITECT_SEAT = "s-000002";

async function prepareOptedInArchitectWorld(tag: string) {
  const binPath = inject("telarBin");
  const world = openingWorld(scratch, tag, [], inject("checkedRoot"));
  const acpLog = path.join(world.root, "acp.jsonl");
  const acp = writeEnvAcp(world.binDir, acpLog, { env: { CUSTOM_FLAG: "keep" } }, "conflict-acp");
  const base = acmeConfig(world.origin);
  const [project] = base.projects;
  writeFileSync(
    path.join(world.config, "telar.config.ts"),
    teamConfigSource({
      ...base,
      projects: [{ ...project, cargoProofCache: true }],
      initialCases: [
        {
          project: "storefront",
          title: `Conflict fixture ${tag}`,
          doneWhen: "Fail closed before spawn",
          subtraction: "None.",
        },
      ],
      seating: acpSeating(world.acp, {
        ...MANUAL_ROLES,
        area: { manual: true },
        architect: { mode: "turn", profile: acp.profile("acct-arch") },
      }),
    }),
    "utf8",
  );
  const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
  expect(checked.status, checked.stdout + checked.stderr).toBe(0);
  const stateDir = path.join(world.home, ".local", "state", "telar", "acme");
  const cacheRoot = path.join(stateDir, "roots", "cache");
  return { binPath, world, acpLog, stateDir, cacheRoot };
}

function runnerErrorsText(stateDir: string): string {
  const errFile = path.join(stateDir, "runner-errors.json");
  return existsSync(errFile) ? readFileSync(errFile, "utf8") : "";
}

describe("cargo conflicts and unsafe paths fail closed before spawn", () => {
  it("refuses symlinked project prefix before spawn without writing", async () => {
    const { binPath, world, acpLog, stateDir, cacheRoot } =
      await prepareOptedInArchitectWorld("symlink-project-prefix");
    const outside = path.join(world.root, "outside-project");
    mkdirSync(outside, { recursive: true });
    mkdirSync(cacheRoot, { recursive: true });
    symlinkSync(outside, path.join(cacheRoot, "storefront"));

    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass.status, pass.stderr).toBe(0);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(existsSync(path.join(outside, `cargo-target-${FIRST_ARCHITECT_SEAT}`))).toBe(false);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${FIRST_ARCHITECT_SEAT}`);
    expect(errText).toContain("Fix:");
  });

  it("refuses symlinked cache root before spawn without writing", async () => {
    const rootSym = await prepareOptedInArchitectWorld("symlink-cache-root");
    const outsideRoot = path.join(rootSym.world.root, "outside-cache");
    mkdirSync(outsideRoot, { recursive: true });
    mkdirSync(path.dirname(rootSym.cacheRoot), { recursive: true });
    symlinkSync(outsideRoot, rootSym.cacheRoot);

    const passRoot = await runTelar(
      rootSym.binPath,
      ["host", "--once"],
      rootSym.world.config,
      rootSym.world.home,
      rootSym.world.env,
    );
    expect(passRoot.status, passRoot.stderr).toBe(0);
    expect(readRecordedAcpEvents(rootSym.acpLog)).toHaveLength(0);
    expect(existsSync(path.join(outsideRoot, "storefront"))).toBe(false);
    expect(runnerErrorsText(rootSym.stateDir)).toContain("symlink rejected");
  });

  it("refuses missing tag on a populated directory before spawn without writing or adopting", async () => {
    const { binPath, world, acpLog, stateDir, cacheRoot } =
      await prepareOptedInArchitectWorld("unowned-populated");
    const targetDir = path.join(cacheRoot, "storefront", `cargo-target-${FIRST_ARCHITECT_SEAT}`);
    mkdirSync(targetDir, { recursive: true });
    const sentinel = path.join(targetDir, "preexisting.bin");
    writeFileSync(sentinel, "do-not-adopt", "utf8");

    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass.status, pass.stderr).toBe(0);
    const status = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const archSeat = seatOf(status, "architect");
    expect(archSeat).toBe(FIRST_ARCHITECT_SEAT);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(existsSync(path.join(targetDir, "CACHEDIR.TAG"))).toBe(false);
    expect(readFileSync(sentinel, "utf8")).toBe("do-not-adopt");
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${archSeat}`);
    expect(errText).toContain("Fix:");
  });

  const mismatchWorld = checkpoint(async () => {
    const ctx = await prepareOptedInArchitectWorld("tag-mismatch-and-resume");
    const targetDir = path.join(
      ctx.cacheRoot,
      "storefront",
      `cargo-target-${FIRST_ARCHITECT_SEAT}`,
    );
    mkdirSync(targetDir, { recursive: true });
    const foreignTag = `${CACHEDIR_TAG_SIGNATURE}\n# project: other\n# seat: s-999999\n`;
    writeFileSync(path.join(targetDir, "CACHEDIR.TAG"), foreignTag, "utf8");
    const pass1 = await runTelar(
      ctx.binPath,
      ["host", "--once"],
      ctx.world.config,
      ctx.world.home,
      ctx.world.env,
    );
    expect(pass1.status, pass1.stderr).toBe(0);
    return { ...ctx, targetDir, foreignTag };
  });

  it("refuses mismatched CACHEDIR.TAG without retagging", async () => {
    const { acpLog, stateDir, targetDir, foreignTag } = await mismatchWorld();
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(readFileSync(path.join(targetDir, "CACHEDIR.TAG"), "utf8")).toBe(foreignTag);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${FIRST_ARCHITECT_SEAT}`);
    expect(errText).toContain("Fix:");
  });

  it("resumes interrupted setup under verified parent while preserving existing artifacts", async () => {
    const { binPath, world, acpLog, stateDir, targetDir } = await mismatchWorld();
    const validRootTag = cargoCacheDirTag("storefront", FIRST_ARCHITECT_SEAT, "root");
    writeFileSync(path.join(targetDir, "CACHEDIR.TAG"), validRootTag, "utf8");
    const preservedArtifact = path.join(targetDir, "kept.artifact");
    writeFileSync(preservedArtifact, "keep-me", "utf8");
    const errFile = path.join(stateDir, "runner-errors.json");
    if (existsSync(errFile)) writeFileSync(errFile, "{}", "utf8");

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    expect(readRecordedAcpEvents(acpLog).filter((e) => e.event === "prompt")).toHaveLength(1);
    expect(readFileSync(preservedArtifact, "utf8")).toBe("keep-me");
    expect(readFileSync(path.join(targetDir, "intermediates", "CACHEDIR.TAG"), "utf8")).toBe(
      cargoCacheDirTag("storefront", FIRST_ARCHITECT_SEAT, "intermediates"),
    );
    expect(
      readFileSync(path.join(targetDir, "isolated", "darwin-check", "CACHEDIR.TAG"), "utf8"),
    ).toBe(cargoCacheDirTag("storefront", FIRST_ARCHITECT_SEAT, "isolated/darwin-check"));
  });

  it("refuses conflicting profile env keys, ungranted cache, empty unowned leaf, and elsewhere-inside-cache override before spawn", async () => {
    const { binPath, world, acpLog, stateDir, cacheRoot } =
      await prepareOptedInArchitectWorld("empty-unowned-leaf");
    const emptyUnownedDir = path.join(
      cacheRoot,
      "storefront",
      `cargo-target-${FIRST_ARCHITECT_SEAT}`,
    );
    mkdirSync(emptyUnownedDir, { recursive: true });

    // Empty unowned directory at R (no CACHEDIR.TAG) fails before spawn and stays untagged
    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass.status, pass.stderr).toBe(0);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(existsSync(path.join(emptyUnownedDir, "CACHEDIR.TAG"))).toBe(false);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${FIRST_ARCHITECT_SEAT}`);
    expect(errText).toContain("Fix:");

    // Profile cfg.env conflicts (including path elsewhere inside cache root) and ungranted cache fail before spawn
    const seat = {
      installation: "acme",
      seat: "s-000804",
      role: "builder",
      binding: { kind: "field", field: "project", value: "storefront" } as const,
    };
    const read = fakeRead({
      rules: {
        projects: {
          storefront: {
            cargoProofCache: true,
            repos: [{ id: "storefront", remote: world.origin, defaultBranch: "main" }],
          },
        },
      },
    });
    const basePowers = {
      roots: {
        config: world.config,
        home: world.home,
        repos: path.join(stateDir, "roots", "repos"),
        workspaces: path.join(stateDir, "roots", "workspaces"),
        cache: cacheRoot,
      },
      read,
      files: fakeFiles({ roots: { workspaces: {}, cache: {} } }),
      network: () => {
        throw new Error("no network");
      },
      process: () => {
        throw new Error("no spawn expected");
      },
    };
    for (const key of ["CARGO_BUILD_TARGET_DIR", "CARGO_TARGET_DIR", "CARGO_BUILD_BUILD_DIR"]) {
      expect(() =>
        guildAcpRuntime.start(
          {
            seat,
            profile: {
              runtime: GUILD_ACP_RUNTIME_ID,
              account: "acct-a",
              cfg: {
                executable: "demo",
                env: { [key]: path.join(cacheRoot, "storefront", "shared-target") },
              },
            },
            workspace: "",
            prompt: "build",
            session: "new",
            debts: [],
          },
          basePowers,
        ),
      ).toThrow(new RegExp(`role=builder seat=s-000804.*key=${key}.*Fix:`));
    }

    // Ungranted cache root (absent from roots) fails before spawn
    const noCachePowers = {
      ...basePowers,
      roots: {
        config: world.config,
        home: world.home,
        repos: path.join(stateDir, "roots", "repos"),
        workspaces: path.join(stateDir, "roots", "workspaces"),
      },
    };
    expect(() => deriveCargoProofCachePlan(seat, undefined, noCachePowers)).toThrow(
      /role=builder seat=s-000804.*roots\/cache.*Fix:/,
    );

    // Read-only cache files grant fails checkWritable before spawn with zero writes
    const readOnlyCachePowers = {
      ...basePowers,
      files: fakeFiles({ roots: { workspaces: {}, cache: {} }, readOnly: ["cache"] }),
    };
    expect(() =>
      guildAcpRuntime.start(
        {
          seat,
          profile: {
            runtime: GUILD_ACP_RUNTIME_ID,
            account: "acct-a",
            cfg: { executable: "demo" },
          },
          workspace: "",
          prompt: "build",
          session: "new",
          debts: [],
        },
        readOnlyCachePowers,
      ),
    ).toThrow(/role=builder seat=s-000804.*Fix:/);
  });
});
