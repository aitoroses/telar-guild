import * as Schema from "effect/Schema";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { CACHEDIR_TAG_SIGNATURE } from "../modules/world/index.ts";
import {
  cargoBinDir,
  initRustFixtureOrigin,
  sumTreeBytes,
  writeEnvAcp,
} from "./lib/cargo-proof-harness.ts";
import {
  HOST_SIZE_REFERENCE,
  MANUAL_ROLES,
  REPO_ROOT,
  acmeConfig,
  acpSeating,
  checkpoint,
  createHostScratch,
  openingWorld,
  refusalOf,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";
import { parseStatusView } from "./lib/trail-seats.ts";

const scratch = createHostScratch("host-cargo-accounting-");

const StatusDiskSchema = Schema.fromJsonString(
  Schema.Struct({
    instances: Schema.Array(
      Schema.Struct({
        disk: Schema.optional(
          Schema.Struct({
            totalBytes: Schema.Number,
            stateBytes: Schema.Number,
            shareBytes: Schema.Number,
          }),
        ),
      }),
    ),
  }),
);
const decodeStatusDisk = Schema.decodeUnknownSync(StatusDiskSchema);

function diskReading(statusStdout: string): {
  readonly totalBytes: number;
  readonly stateBytes: number;
  readonly shareBytes: number;
} {
  const disk = decodeStatusDisk(statusStdout).instances[0]?.disk;
  if (disk === undefined) {
    throw new Error(`expected numeric disk readings in telar status --json: ${statusStdout}`);
  }
  return disk;
}

describe("cargo accounting hand-off and inactive reclamation", () => {
  const designedAccounting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "accounting-measured", [], inject("checkedRoot"));
    const rustRepo = initRustFixtureOrigin(path.join(world.root, "rust-origin"));
    const cargoDir = cargoBinDir();
    const env = { PATH: `${world.binDir}:${cargoDir}:/usr/bin:/bin` };

    const workerScript = path.join(world.root, "build-worker.mjs");
    writeFileSync(
      workerScript,
      `import { execFileSync } from "node:child_process";
execFileSync("cargo", ["build", "--offline", "--locked"], { cwd: process.cwd(), stdio: "pipe" });
`,
      "utf8",
    );
    const acpLog = path.join(world.root, "acp.jsonl");
    const acp = writeEnvAcp(world.binDir, acpLog, { workerScript }, "acct-acp");
    const base = acmeConfig(rustRepo.origin);
    const [project] = base.projects;
    const optedInConfig = {
      ...base,
      projects: [{ ...project, cargoProofCache: true }],
      initialCases: [
        {
          project: "storefront",
          title: "Accounting measurement fixture",
          doneWhen: "One measured subtree per seat",
          subtraction: "None.",
        },
      ],
      seating: acpSeating(acp, {
        ...MANUAL_ROLES,
        area: { manual: true },
        builder: { mode: "turn", profile: acp.profile("acct-builder") },
      }),
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource(optedInConfig),
      "utf8",
    );

    const checked = await runTelar(binPath, ["check"], world.config, world.home, env);
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
    await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    const s0 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, env),
    );
    const archSeat = seatOf(s0, "architect");
    const designFile = path.join(world.root, "design.json");
    writeFileSync(
      designFile,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Accounting fixture design",
        removes: "None",
        plan: [{ title: "Step 1", estLines: 10 }],
        estimatedLines: 10,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["One measured cache subtree per seat"],
        outOfScope: [],
      }),
      "utf8",
    );
    await runTelar(binPath, ["answer", "c-000002", designFile], world.config, world.home, {
      ...env,
      TELAR_SEAT: `acme/${archSeat}`,
    });
    return { binPath, world, env };
  });

  it("designs opted-in accounting fixture before build", async () => {
    const { world } = await designedAccounting();
    expect(existsSync(path.join(world.root, "design.json"))).toBe(true);
  });

  const preparedAccounting = checkpoint(async () => {
    const { binPath, world, env } = await designedAccounting();
    await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    const s1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, env),
    );
    const leadSeat = seatOf(s1, "lead");
    const goFile = path.join(world.root, "go.json");
    writeFileSync(goFile, JSON.stringify({ _tag: "Go", decisions: [] }), "utf8");
    await runTelar(binPath, ["answer", "c-000002", goFile], world.config, world.home, {
      ...env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });

    const statusBefore = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      env,
    );
    expect(statusBefore.status, statusBefore.stderr).toBe(0);
    const diskBefore = diskReading(statusBefore.stdout);
    return { binPath, world, env, diskBefore };
  });

  it("approves opted-in accounting fixture before build", async () => {
    const { diskBefore } = await preparedAccounting();
    expect(diskBefore.totalBytes).toBe(diskBefore.stateBytes + diskBefore.shareBytes);
  });

  const measuredBuild = checkpoint(async () => {
    const { binPath, world, env, diskBefore } = await preparedAccounting();
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    expect(pass1.status, pass1.stdout + pass1.stderr).toBe(0);
    const statusAfter = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      env,
    );
    expect(statusAfter.status, statusAfter.stderr).toBe(0);
    const diskAfter = diskReading(statusAfter.stdout);
    const viewAfter = parseStatusView(statusAfter);
    const builderSeat = seatOf(viewAfter, "builder");
    const stateDir = path.join(world.home, ".local", "state", "telar", "acme");
    const seatCacheTree = path.join(
      stateDir,
      "roots",
      "cache",
      "storefront",
      `cargo-target-${builderSeat}`,
    );
    const cacheBytes = sumTreeBytes(seatCacheTree);
    return {
      binPath,
      world,
      env,
      diskBefore,
      diskAfter,
      builderSeat,
      stateDir,
      seatCacheTree,
      cacheBytes,
    };
  });

  it("counts one measured subtree per seat in telar status --json", async () => {
    const { diskBefore, diskAfter, stateDir, seatCacheTree, cacheBytes } = await measuredBuild();
    expect(cacheBytes).toBeGreaterThan(0);
    expect(diskAfter.totalBytes).toBe(diskAfter.stateBytes + diskAfter.shareBytes);
    expect(diskAfter.stateBytes).toBeGreaterThan(diskBefore.stateBytes);
    // Exact reconciliation: telar status disk.stateBytes equals cacheBytes + non-cache state (counted once)
    const stateTreeBytes = sumTreeBytes(stateDir);
    const nonCacheStateBytes = stateTreeBytes - cacheBytes;
    expect(diskAfter.stateBytes).toBe(cacheBytes + nonCacheStateBytes);
    expect(readFileSync(path.join(seatCacheTree, "CACHEDIR.TAG"), "utf8")).toContain(
      CACHEDIR_TAG_SIGNATURE,
    );
  });

  it("preserves per-seat Cargo output intact after seat settlement", async () => {
    const { binPath, world, env, builderSeat, stateDir, seatCacheTree, cacheBytes } =
      await measuredBuild();
    // Settlement: withdrawing c-000002 closes the case-bound builder seat, removes its worktree + seat-roots,
    // and preserves roots/cache/<project>/cargo-target-<seat> intact for F2
    const withdrawn = await runTelar(
      binPath,
      ["withdraw", "c-000002", "--reason", "accounting settlement check", "--as", "chief-of-staff"],
      world.config,
      world.home,
      env,
    );
    expect(withdrawn.status, withdrawn.stdout + withdrawn.stderr).toBe(0);
    const settle = await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    expect(settle.status, settle.stdout + settle.stderr).toBe(0);
    const statusSettled = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, env),
    );
    expect(statusSettled.closedSeats).toContainEqual({ seat: builderSeat, role: "builder" });
    expect(existsSync(path.join(stateDir, "roots", "workspaces", builderSeat, "storefront"))).toBe(
      false,
    );
    expect(existsSync(path.join(stateDir, "seat-roots", builderSeat))).toBe(false);
    expect(sumTreeBytes(seatCacheTree)).toBe(cacheBytes);
  });

  it("refuses nonempty disposableCaches with DISPOSABLE_CACHES_INACTIVE and leaves reclamation unset", async () => {
    const binPath = inject("telarBin");
    const inactiveWorld = openingWorld(
      scratch,
      "accounting-inactive-reclaim",
      [],
      inject("checkedRoot"),
    );
    // Separate minimal host installation exercising pinned v6.48.3's disposableCaches refusal
    // with Guild's exact grantee/root/path/owner declaration while keeping Guild's config unset.
    writeFileSync(
      path.join(inactiveWorld.config, "probe-installation.ts"),
      `import { compile, defineInstallation, installation, protocol, role, step, t, answer, contract } from "telar/spec";
const r = role("worker", { view: "all" });
const p = protocol("p", {
  states: ["open", "done"],
  start: "open",
  final: ["done"],
  data: {},
  steps: [step("go", { from: "open", to: "done", needs: [answer(r, contract("a", t.struct({})))] })],
});
const spec = compile(installation({
  name: "guild",
  roles: [r],
  classes: [],
  root: p,
  protocols: [p],
  messages: [],
  roster: {
    seating: {},
    caps: {},
    grants: {
      guild: {
        roots: [{ root: "cache" }],
        files: [{ root: "cache", mode: "read-write" }],
      },
    },
  },
}));
const inst = defineInstallation({
  name: "guild",
  capabilities: ["files"],
  spec: () => spec,
  seating: { roles: { worker: { manual: true } } },
});
export const { declare, call } = inst;
export { inst as guild };
`,
      "utf8",
    );
    writeFileSync(
      path.join(inactiveWorld.config, "telar.config.ts"),
      `import { guild } from "./probe-installation.ts";
export default guild.config({
  name: "acme",
  disposableCaches: [
    { grantee: "guild", root: "cache", path: "storefront/cargo-target-{seat}", owner: "ended-seat" },
  ],
});
`,
      "utf8",
    );
    const updated = await runTelar(
      binPath,
      ["update"],
      inactiveWorld.config,
      inactiveWorld.home,
      inactiveWorld.env,
    );
    expect(updated.status, updated.stdout + updated.stderr).toBe(0);
    const inactiveCheck = await runTelar(
      binPath,
      ["check"],
      inactiveWorld.config,
      inactiveWorld.home,
      inactiveWorld.env,
    );
    expect(inactiveCheck.status).not.toBe(0);
    expect(refusalOf(inactiveCheck)?.code, inactiveCheck.stdout + inactiveCheck.stderr).toBe(
      "DISPOSABLE_CACHES_INACTIVE",
    );
  });

  it("validates the checked F2 accounting hand-off evidence file and open cross-case confirmations", () => {
    const handoffPath = path.join(
      REPO_ROOT,
      "docs",
      "evidence",
      "cargo-proof-cache-f2-handoff.json",
    );
    expect(existsSync(handoffPath)).toBe(true);
    const HandoffSchema = Schema.fromJsonString(
      Schema.Struct({
        format: Schema.String,
        declaration: Schema.Struct({
          grantee: Schema.String,
          root: Schema.String,
          pathTemplate: Schema.String,
          owner: Schema.String,
          hostStatus: Schema.String,
        }),
        tag: Schema.Struct({
          filename: Schema.String,
          signature: Schema.String,
          ownershipComments: Schema.Array(Schema.String),
        }),
        sampleAllocation: Schema.Struct({
          project: Schema.String,
          seat: Schema.String,
          path: Schema.String,
          reservedChildren: Schema.Array(Schema.String),
        }),
        accountingObservation: Schema.Struct({
          measurementSurface: Schema.String,
          countedOnce: Schema.Boolean,
          guildReclamationEnabled: Schema.Boolean,
          guildMakesEligibilityVerdict: Schema.Boolean,
          lifecycle: Schema.Array(Schema.String),
        }),
        openConfirmations: Schema.Array(
          Schema.Struct({
            caseId: Schema.String,
            status: Schema.String,
            requiredConfirmation: Schema.String,
          }),
        ),
      }),
    );
    const handoff = Schema.decodeUnknownSync(HandoffSchema)(readFileSync(handoffPath, "utf8"));

    expect(handoff.declaration).toEqual({
      grantee: "guild",
      root: "cache",
      pathTemplate: "<project>/cargo-target-{seat}",
      owner: "ended-seat",
      hostStatus: "inactive (DISPOSABLE_CACHES_INACTIVE on telar v6.48.3; left unset)",
    });
    expect(handoff.tag.filename).toBe("CACHEDIR.TAG");
    expect(handoff.tag.signature).toBe(CACHEDIR_TAG_SIGNATURE);
    expect(handoff.sampleAllocation.path).toBe("telar/cargo-target-s-000804");
    expect(handoff.sampleAllocation.reservedChildren).toEqual([
      "intermediates",
      "darwin-check",
      "isolated",
      "isolated/intermediates",
      "isolated/darwin-check",
    ]);
    expect(handoff.accountingObservation.countedOnce).toBe(true);
    expect(handoff.accountingObservation.guildReclamationEnabled).toBe(false);
    expect(handoff.accountingObservation.guildMakesEligibilityVerdict).toBe(false);
    expect(handoff.accountingObservation.lifecycle.length).toBeGreaterThanOrEqual(4);
    expect(handoff.openConfirmations.map((c) => c.caseId).toSorted()).toEqual([
      "c-000730",
      "c-000738",
    ]);
    for (const item of handoff.openConfirmations) {
      expect(item.status).toBe("pending-owner-confirmation");
      expect(item.requiredConfirmation.length).toBeGreaterThan(0);
    }
  });
});
