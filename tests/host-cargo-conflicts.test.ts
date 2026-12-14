import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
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

function runnerErrorsText(stateDir: string): string {
  const errFile = path.join(stateDir, "runner-errors.json");
  return existsSync(errFile) ? readFileSync(errFile, "utf8") : "";
}

function snapshotTree(rootDir: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!existsSync(rootDir)) return result;
  const walk = (rel: string): void => {
    const abs = rel.length === 0 ? rootDir : path.join(rootDir, rel);
    const entries = readdirSync(abs, { withFileTypes: true }).toSorted((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const childRel = rel.length === 0 ? entry.name : `${rel}/${entry.name}`;
      const childAbs = path.join(abs, entry.name);
      if (entry.isDirectory()) {
        result[`${childRel}/`] = "<dir>";
        walk(childRel);
      } else {
        result[childRel] = readFileSync(childAbs).toString("base64");
      }
    }
  };
  walk("");
  return result;
}

describe("cargo conflicts and unsafe paths fail closed before spawn", () => {
  const checkedTemplate = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "template", [], inject("checkedRoot"));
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
            title: "Conflict fixture template",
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
    return { binPath, template: world, acpLog };
  });

  async function cloneConflictWorld(tag: string) {
    const { binPath, template, acpLog } = await checkedTemplate();
    if (existsSync(acpLog)) writeFileSync(acpLog, "", "utf8");
    const root = path.join(scratch, tag);
    cpSync(template.root, root, { recursive: true });
    const config = path.join(root, "acme");
    const home = path.join(root, "home");
    const stateDir = path.join(home, ".local", "state", "telar", "acme");
    const cacheRoot = path.join(stateDir, "roots", "cache");
    return {
      binPath,
      root,
      config,
      home,
      env: template.env,
      origin: template.origin,
      acpLog,
      stateDir,
      cacheRoot,
    };
  }

  it("prepares one checked conflict fixture template", async () => {
    const { template } = await checkedTemplate();
    expect(existsSync(path.join(template.config, "telar.config.ts"))).toBe(true);
  });

  it("refuses symlinked project prefix before spawn without writing", async () => {
    const { binPath, root, config, home, env, acpLog, stateDir, cacheRoot } =
      await cloneConflictWorld("symlink-project-prefix");
    const outside = path.join(root, "outside-project");
    mkdirSync(outside, { recursive: true });
    mkdirSync(cacheRoot, { recursive: true });
    symlinkSync(outside, path.join(cacheRoot, "storefront"));

    const pass = await runTelar(binPath, ["host", "--once"], config, home, env);
    expect(pass.status, pass.stderr).toBe(0);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(existsSync(path.join(outside, `cargo-target-${FIRST_ARCHITECT_SEAT}`))).toBe(false);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${FIRST_ARCHITECT_SEAT}`);
    expect(errText).toContain("Fix:");
  });

  it("refuses symlinked cache root before spawn without writing", async () => {
    const rootSym = await cloneConflictWorld("symlink-cache-root");
    const outsideRoot = path.join(rootSym.root, "outside-cache");
    mkdirSync(outsideRoot, { recursive: true });
    mkdirSync(path.dirname(rootSym.cacheRoot), { recursive: true });
    symlinkSync(outsideRoot, rootSym.cacheRoot);

    const passRoot = await runTelar(
      rootSym.binPath,
      ["host", "--once"],
      rootSym.config,
      rootSym.home,
      rootSym.env,
    );
    expect(passRoot.status, passRoot.stderr).toBe(0);
    expect(readRecordedAcpEvents(rootSym.acpLog)).toHaveLength(0);
    expect(existsSync(path.join(outsideRoot, "storefront"))).toBe(false);
    expect(runnerErrorsText(rootSym.stateDir)).toContain("symlink rejected");
  });

  it("refuses missing tag on a populated directory before spawn without writing or adopting", async () => {
    const { binPath, config, home, env, acpLog, stateDir, cacheRoot } =
      await cloneConflictWorld("unowned-populated");
    const targetDir = path.join(cacheRoot, "storefront", `cargo-target-${FIRST_ARCHITECT_SEAT}`);
    mkdirSync(targetDir, { recursive: true });
    const sentinel = path.join(targetDir, "preexisting.bin");
    writeFileSync(sentinel, "do-not-adopt", "utf8");
    const before = snapshotTree(targetDir);

    const pass = await runTelar(binPath, ["host", "--once"], config, home, env);
    expect(pass.status, pass.stderr).toBe(0);
    const status = parseStatusView(
      await runTelar(binPath, ["status", "--json"], config, home, env),
    );
    const archSeat = seatOf(status, "architect");
    expect(archSeat).toBe(FIRST_ARCHITECT_SEAT);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(snapshotTree(targetDir)).toEqual(before);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${archSeat}`);
    expect(errText).toContain("Fix:");
  });

  it("refuses a later conflicting child directory without writing intermediates or any sibling tag", async () => {
    const { binPath, config, home, env, acpLog, stateDir, cacheRoot } =
      await cloneConflictWorld("late-child-conflict");
    const targetDir = path.join(cacheRoot, "storefront", `cargo-target-${FIRST_ARCHITECT_SEAT}`);
    const darwinDir = path.join(targetDir, "darwin-check");
    mkdirSync(darwinDir, { recursive: true });
    writeFileSync(
      path.join(targetDir, "CACHEDIR.TAG"),
      cargoCacheDirTag("storefront", FIRST_ARCHITECT_SEAT, "root"),
      "utf8",
    );
    const foreignDarwinTag = `${CACHEDIR_TAG_SIGNATURE}\n# project: other\n# seat: s-999999\n`;
    writeFileSync(path.join(darwinDir, "CACHEDIR.TAG"), foreignDarwinTag, "utf8");
    const before = snapshotTree(targetDir);

    const pass = await runTelar(binPath, ["host", "--once"], config, home, env);
    expect(pass.status, pass.stderr).toBe(0);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(existsSync(path.join(targetDir, "intermediates"))).toBe(false);
    expect(snapshotTree(targetDir)).toEqual(before);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${FIRST_ARCHITECT_SEAT}`);
    expect(errText).toContain("darwin-check");
    expect(errText).toContain("Fix:");
  });

  const mismatchWorld = checkpoint(async () => {
    const ctx = await cloneConflictWorld("tag-mismatch-and-resume");
    const targetDir = path.join(
      ctx.cacheRoot,
      "storefront",
      `cargo-target-${FIRST_ARCHITECT_SEAT}`,
    );
    mkdirSync(targetDir, { recursive: true });
    const foreignTag = `${CACHEDIR_TAG_SIGNATURE}\n# project: other\n# seat: s-999999\n`;
    writeFileSync(path.join(targetDir, "CACHEDIR.TAG"), foreignTag, "utf8");
    const before = snapshotTree(targetDir);
    const pass1 = await runTelar(ctx.binPath, ["host", "--once"], ctx.config, ctx.home, ctx.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    return { ...ctx, targetDir, before };
  });

  it("refuses mismatched CACHEDIR.TAG without retagging", async () => {
    const { acpLog, stateDir, targetDir, before } = await mismatchWorld();
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(snapshotTree(targetDir)).toEqual(before);
    const errText = runnerErrorsText(stateDir);
    expect(errText).toContain(`role=architect seat=${FIRST_ARCHITECT_SEAT}`);
    expect(errText).toContain("Fix:");
  });

  it("resumes interrupted setup under verified parent while preserving existing artifacts", async () => {
    const { binPath, config, home, env, acpLog, stateDir, targetDir } = await mismatchWorld();
    const validRootTag = cargoCacheDirTag("storefront", FIRST_ARCHITECT_SEAT, "root");
    writeFileSync(path.join(targetDir, "CACHEDIR.TAG"), validRootTag, "utf8");
    const preservedArtifact = path.join(targetDir, "kept.artifact");
    writeFileSync(preservedArtifact, "keep-me", "utf8");
    const errFile = path.join(stateDir, "runner-errors.json");
    if (existsSync(errFile)) writeFileSync(errFile, "{}", "utf8");

    const pass2 = await runTelar(binPath, ["host", "--once"], config, home, env);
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
    const { binPath, config, home, env, origin, acpLog, stateDir, cacheRoot } =
      await cloneConflictWorld("empty-unowned-leaf");
    const emptyUnownedDir = path.join(
      cacheRoot,
      "storefront",
      `cargo-target-${FIRST_ARCHITECT_SEAT}`,
    );
    mkdirSync(emptyUnownedDir, { recursive: true });
    const before = snapshotTree(emptyUnownedDir);

    // Empty unowned directory at R (no CACHEDIR.TAG) fails before spawn and stays untagged
    const pass = await runTelar(binPath, ["host", "--once"], config, home, env);
    expect(pass.status, pass.stderr).toBe(0);
    expect(readRecordedAcpEvents(acpLog)).toHaveLength(0);
    expect(snapshotTree(emptyUnownedDir)).toEqual(before);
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
            repos: [{ id: "storefront", remote: origin, defaultBranch: "main" }],
          },
        },
      },
    });
    const basePowers = {
      roots: {
        config,
        home,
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
        config,
        home,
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
