import { GO } from "./lib/delivery-decisions.ts";
import * as Schema from "effect/Schema";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { CACHEDIR_TAG_SIGNATURE, cargoCacheDirTag } from "../modules/world/index.ts";
import {
  linkRustProbe,
  loadRustToolchain,
  initRustFixtureOrigin,
  resolveMeasuredFixtureBase,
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
  refusalOf,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";
import { parseStatusView } from "./lib/trail-seats.ts";

const { assignedBase, fixtureDir } = resolveMeasuredFixtureBase(process.env);
const fixtureScratch = mkdtempSync(path.join(fixtureDir, "cargo-accounting-"));
let cargoDir: string;
beforeAll(() => {
  cargoDir = loadRustToolchain(fixtureScratch);
});
beforeAll(() => linkRustProbe(fixtureScratch, cargoDir));
afterAll(() => rmSync(fixtureScratch, { recursive: true, force: true }));

const StatusDiskSchema = Schema.fromJsonString(
  Schema.Struct({
    instances: Schema.Array(
      Schema.Struct({
        disk: Schema.optional(
          Schema.Struct({
            totalBytes: Schema.Number,
            stateBytes: Schema.Number,
            shareBytes: Schema.Number,
            budgetBytes: Schema.Number,
            overBudget: Schema.Boolean,
          }),
        ),
      }),
    ),
  }),
);
const decodeStatusDisk = Schema.decodeUnknownSync(StatusDiskSchema);

const WorkerReportSchema = Schema.fromJsonString(
  Schema.Struct({
    targetDir: Schema.String,
    buildDir: Schema.String,
    binPath: Schema.String,
    output: Schema.String,
  }),
);
const decodeWorkerReport = Schema.decodeUnknownSync(WorkerReportSchema);

function diskReading(statusStdout: string): {
  readonly totalBytes: number;
  readonly stateBytes: number;
  readonly shareBytes: number;
  readonly budgetBytes: number;
  readonly overBudget: boolean;
} {
  const disk = decodeStatusDisk(statusStdout).instances[0]?.disk;
  if (disk === undefined) {
    throw new Error(`expected numeric disk readings in telar status --json: ${statusStdout}`);
  }
  return disk;
}

function copyCheckedWorld(name: string, checkedRoot: string) {
  const root = path.join(fixtureScratch, name);
  cpSync(checkedRoot, root, { recursive: true });
  return {
    root,
    config: path.join(root, "acme"),
    home: path.join(root, "home"),
    binDir: path.join(root, "bin"),
  };
}

describe("cargo accounting hand-off and inactive reclamation", () => {
  const designedAccounting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = copyCheckedWorld("accounting-measured", inject("checkedRoot"));
    const rustRepo = initRustFixtureOrigin(path.join(world.root, "rust-origin"));
    const env = {
      PATH: `${world.binDir}:${cargoDir}:/usr/bin:/bin`,
      TMPDIR: fixtureScratch,
    };

    const reportPath = path.join(world.root, "worker-report.json");
    const workerScript = path.join(world.root, "build-worker.mjs");
    writeFileSync(
      workerScript,
      `import { execFileSync } from "node:child_process";
import { realpathSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const assignedBase = ${JSON.stringify(assignedBase)};
const reportPath = ${JSON.stringify(reportPath)};
const expectedTarget = realpathSync(process.env.CARGO_TARGET_DIR ?? "");
const expectedBuild = realpathSync(process.env.CARGO_BUILD_BUILD_DIR ?? "");
const meta = JSON.parse(
  execFileSync("cargo", ["metadata", "--offline", "--no-deps", "--format-version", "1"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }),
);
const physTarget = realpathSync(meta.target_directory);
const physBuild = realpathSync(meta.build_directory);
if (physTarget !== expectedTarget || physBuild !== expectedBuild) {
  throw new Error(\`metadata mismatch: target=\${physTarget} vs \${expectedTarget}, build=\${physBuild} vs \${expectedBuild}\`);
}
for (const dir of [physTarget, physBuild]) {
  if (!dir.startsWith(\`\${assignedBase}/\`) && dir !== assignedBase) {
    throw new Error(\`cargo directory escaped assigned measured storage: \${dir} not under \${assignedBase}\`);
  }
  const probe = path.join(dir, ".write-probe");
  writeFileSync(probe, "ok", "utf8");
  unlinkSync(probe);
}
execFileSync("cargo", ["build", "--offline", "--locked"], { cwd: process.cwd(), stdio: "pipe" });
const binPath = path.join(physTarget, "debug", "cargo-proof-demo");
const output = execFileSync(binPath, [], { encoding: "utf8" }).trim();
writeFileSync(
  reportPath,
  JSON.stringify({ targetDir: physTarget, buildDir: physBuild, binPath, output }, null, 2),
  "utf8",
);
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
    return { binPath, world, env, reportPath };
  });

  it("designs opted-in accounting fixture inside assigned measured storage before build", async () => {
    const { world } = await designedAccounting();
    const canonicalRoot = realpathSync(world.root);
    expect(canonicalRoot.startsWith(`${assignedBase}/`)).toBe(true);
    expect(existsSync(path.join(world.root, "design.json"))).toBe(true);
  });

  const preparedAccounting = checkpoint(async () => {
    const { binPath, world, env, reportPath } = await designedAccounting();
    execFileSync("rustc", ["--version"], { env, stdio: "pipe" });
    await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    const s1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, env),
    );
    const leadSeat = seatOf(s1, "lead");
    const goFile = path.join(world.root, "go.json");
    writeFileSync(goFile, JSON.stringify(GO), "utf8");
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
    return { binPath, world, env, reportPath, diskBefore };
  });

  it("approves opted-in accounting fixture before build", async () => {
    const { diskBefore } = await preparedAccounting();
    expect(diskBefore.totalBytes).toBe(diskBefore.stateBytes + diskBefore.shareBytes);
  });

  const builtFixture = checkpoint(async () => {
    const { binPath, world, env, reportPath, diskBefore } = await preparedAccounting();
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    expect(pass1.status, pass1.stdout + pass1.stderr).toBe(0);
    const workerReport = decodeWorkerReport(readFileSync(reportPath, "utf8"));
    return { binPath, world, env, diskBefore, workerReport };
  });

  it("verifies cargo metadata, writability, and compiled binary inside assigned measured storage", async () => {
    const { workerReport } = await builtFixture();
    expect(workerReport.targetDir.startsWith(`${assignedBase}/`)).toBe(true);
    expect(workerReport.buildDir).toBe(path.join(workerReport.targetDir, "intermediates"));
    expect(existsSync(workerReport.binPath)).toBe(true);
    expect(workerReport.output).toBe("rev-A");
  });

  const measuredBuild = checkpoint(async () => {
    const { binPath, world, env, diskBefore, workerReport } = await builtFixture();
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
    const seatCacheTree = realpathSync(
      path.join(stateDir, "roots", "cache", "storefront", `cargo-target-${builderSeat}`),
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
      workerReport,
      cacheBytes,
    };
  });

  it("counts one measured subtree per seat in telar status --json", async () => {
    const { diskBefore, diskAfter, stateDir, seatCacheTree, workerReport, cacheBytes } =
      await measuredBuild();
    expect(seatCacheTree.startsWith(`${assignedBase}/`)).toBe(true);
    expect(workerReport.targetDir).toBe(seatCacheTree);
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
    const inactiveWorld = copyCheckedWorld("accounting-inactive-reclaim", inject("checkedRoot"));
    const env = {
      PATH: `${inactiveWorld.binDir}:/usr/bin:/bin`,
      TMPDIR: fixtureScratch,
    };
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
      env,
    );
    expect(updated.status, updated.stdout + updated.stderr).toBe(0);
    const inactiveCheck = await runTelar(
      binPath,
      ["check"],
      inactiveWorld.config,
      inactiveWorld.home,
      env,
    );
    expect(inactiveCheck.status).not.toBe(0);
    expect(refusalOf(inactiveCheck)?.code, inactiveCheck.stdout + inactiveCheck.stderr).toBe(
      "DISPOSABLE_CACHES_INACTIVE",
    );
  });

  it("validates the checked F2 hand-off evidence against pinned status fields, real tag bytes, and warmed fixture bytes", async () => {
    const { diskAfter, cacheBytes } = await measuredBuild();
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
          statusDiskFields: Schema.Array(Schema.String),
          countedOnce: Schema.Boolean,
          sampleBytes: Schema.Struct({
            coldReservedTagBytesBySlot: Schema.Struct({
              root: Schema.Number,
              intermediates: Schema.Number,
              "darwin-check": Schema.Number,
              isolated: Schema.Number,
              "isolated/intermediates": Schema.Number,
              "isolated/darwin-check": Schema.Number,
            }),
            coldReservedTagTotalBytes: Schema.Number,
            warmedZeroDepFixtureBytesRange: Schema.String,
            warmedWorkspacePlanningExampleGiB: Schema.String,
          }),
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

    // Pinned telar.status.v2.schema.json disk fields match the live status reading (never usedBytes)
    const obs = handoff.accountingObservation;
    expect(obs.measurementSurface).not.toContain("usedBytes");
    expect(obs.measurementSurface).toContain("totalBytes");
    expect(obs.measurementSurface).toContain("stateBytes");
    expect(obs.measurementSurface).toContain("shareBytes");
    expect([...obs.statusDiskFields].toSorted()).toEqual(Object.keys(diskAfter).toSorted());

    // Cold tag bytes match actual Buffer.byteLength(cargoCacheDirTag(...)) for every slot and total
    const slots = [
      "root",
      "intermediates",
      "darwin-check",
      "isolated",
      "isolated/intermediates",
      "isolated/darwin-check",
    ] as const;
    let measuredColdTotal = 0;
    for (const slot of slots) {
      const actualBytes = Buffer.byteLength(
        cargoCacheDirTag(handoff.sampleAllocation.project, handoff.sampleAllocation.seat, slot),
        "utf8",
      );
      expect(obs.sampleBytes.coldReservedTagBytesBySlot[slot], slot).toBe(actualBytes);
      measuredColdTotal += actualBytes;
    }
    expect(obs.sampleBytes.coldReservedTagTotalBytes).toBe(measuredColdTotal);

    // Warmed fixture bytes fall inside the recorded zero-dep range and exceed cold tag overhead
    const [minStr, maxStr] = obs.sampleBytes.warmedZeroDepFixtureBytesRange.split("-");
    const minBytes = Number(minStr);
    const maxBytes = Number(maxStr);
    expect(cacheBytes).toBeGreaterThan(measuredColdTotal);
    expect(cacheBytes).toBeGreaterThanOrEqual(minBytes);
    expect(cacheBytes).toBeLessThanOrEqual(maxBytes);

    expect(obs.countedOnce).toBe(true);
    expect(obs.guildReclamationEnabled).toBe(false);
    expect(obs.guildMakesEligibilityVerdict).toBe(false);
    expect(obs.lifecycle.length).toBeGreaterThanOrEqual(4);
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
