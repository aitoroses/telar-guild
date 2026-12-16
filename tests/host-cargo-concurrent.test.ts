import { GO } from "./lib/delivery-decisions.ts";
import * as Schema from "effect/Schema";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import {
  linkRustProbe,
  loadRustToolchain,
  initRustFixtureOrigin,
  resolveMeasuredFixtureBase,
  writeEnvAcp,
} from "./lib/cargo-proof-harness.ts";
import {
  HOST_SIZE_REFERENCE,
  MANUAL_ROLES,
  acmeConfig,
  acpSeating,
  checkpoint,
  git,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";
import { parseStatusView } from "./lib/trail-seats.ts";

const { assignedBase, fixtureDir } = resolveMeasuredFixtureBase(process.env);
const fixtureScratch = mkdtempSync(path.join(fixtureDir, "cargo-concurrent-"));
let cargoDir: string;
beforeAll(() => {
  cargoDir = loadRustToolchain(fixtureScratch);
});
beforeAll(() => linkRustProbe(fixtureScratch, cargoDir));
let hostPass: ReturnType<typeof runTelar> | undefined;
afterAll(async () => {
  // A filtered run can end at the ready barrier while the two builds are still running.
  try {
    await hostPass;
  } finally {
    rmSync(fixtureScratch, { recursive: true, force: true });
  }
});

const DESIGN = {
  _tag: "Design",
  decisions: [],
  summary: "Concurrent Cargo proof design",
  removes: "Manual seat target setup",
  plan: [{ title: "Build fixture", estLines: 10 }],
  estimatedLines: 10,
  sizeReference: HOST_SIZE_REFERENCE,
  changeKind: "same-shape",
  invariants: ["Each seat owns its own target and intermediates"],
  outOfScope: [],
};

const WORKER_SCRIPT = `
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, readFileSync, realpathSync, unlinkSync, watch, writeFileSync } from "node:fs";
import path from "node:path";

const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const seatFull = process.env.TELAR_SEAT ?? "";
const seatId = seatFull.split("/")[1] ?? seatFull;
const targetDir = process.env.CARGO_TARGET_DIR ?? "";
const buildDir = process.env.CARGO_BUILD_BUILD_DIR ?? "";

const promptText = process.env.TELAR_PROMPT_TEXT ?? "";
const isRevB = promptText.includes("c-000003");
if (isRevB) {
  execFileSync("git", ["fetch", "-q", "origin", "rev-b"], { cwd: process.cwd(), stdio: "pipe" });
  execFileSync("git", ["merge", "--ff-only", "FETCH_HEAD"], { cwd: process.cwd(), stdio: "pipe" });
}
const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: process.cwd(), encoding: "utf8" }).trim();

// One append per seat. Watch the file itself so directory event batching
// cannot hold a worker up after its peer has already arrived.
const rendezvous = async (phase) => {
  const file = path.join(cfg.barrierDir, phase);
  appendFileSync(file, seatId + "\\n");
  const arrivals = watch(file);
  try {
    while (new Set(readFileSync(file, "utf8").trim().split("\\n")).size < 2) {
      await once(arrivals, "change");
    }
  } finally {
    arrivals.close();
  }
};

const metaRaw = execFileSync("cargo", ["metadata", "--offline", "--no-deps", "--format-version", "1"], {
  cwd: process.cwd(),
  encoding: "utf8",
});
const meta = JSON.parse(metaRaw);
const physTarget = realpathSync(meta.target_directory);
const physBuild = realpathSync(meta.build_directory);
const expectedTarget = realpathSync(targetDir);
const expectedBuild = realpathSync(buildDir);
if (physTarget !== expectedTarget || physBuild !== expectedBuild) {
  throw new Error(\`metadata mismatch: target=\${physTarget} vs \${expectedTarget}, build=\${physBuild} vs \${expectedBuild}\`);
}
for (const dir of [physTarget, physBuild]) {
  const probe = path.join(dir, \`.write-probe-\${seatId}\`);
  writeFileSync(probe, "ok", "utf8");
  unlinkSync(probe);
}

await rendezvous("ready");

const commands = [
  "cargo metadata --offline --no-deps --format-version 1",
  "cargo check --offline --locked",
  "cargo test --offline --locked",
  "cargo build --offline --locked",
];
execFileSync("cargo", ["check", "--offline", "--locked"], { cwd: process.cwd(), stdio: "pipe" });
execFileSync("cargo", ["test", "--offline", "--locked"], { cwd: process.cwd(), stdio: "pipe" });
execFileSync("cargo", ["build", "--offline", "--locked"], { cwd: process.cwd(), stdio: "pipe" });

const binPath = path.join(expectedTarget, "debug", "cargo-proof-demo");
const sha256 = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
const hashBefore = sha256(binPath);
const outputBefore = execFileSync(binPath, [], { encoding: "utf8" }).trim();

await rendezvous("built");

const hashAfter = sha256(binPath);
const outputAfter = execFileSync(binPath, [], { encoding: "utf8" }).trim();

const report = {
  seatId,
  revision,
  commands,
  targetDir: expectedTarget,
  buildDir: expectedBuild,
  metadataTargetDir: physTarget,
  metadataBuildDir: physBuild,
  binPath,
  hashBefore,
  hashAfter,
  outputBefore,
  outputAfter,
};
writeFileSync(path.join(cfg.reportDir, \`\${seatId}.json\`), JSON.stringify(report, null, 2), "utf8");
`;

const WorkerReportSchema = Schema.fromJsonString(
  Schema.Struct({
    seatId: Schema.String,
    revision: Schema.String,
    commands: Schema.Array(Schema.String),
    targetDir: Schema.String,
    buildDir: Schema.String,
    metadataTargetDir: Schema.String,
    metadataBuildDir: Schema.String,
    binPath: Schema.String,
    hashBefore: Schema.String,
    hashAfter: Schema.String,
    outputBefore: Schema.String,
    outputAfter: Schema.String,
  }),
);
const decodeWorkerReport = Schema.decodeUnknownSync(WorkerReportSchema);

const CargoMetadataSchema = Schema.fromJsonString(
  Schema.Struct({
    target_directory: Schema.String,
    build_directory: Schema.String,
  }),
);
const decodeCargoMetadata = Schema.decodeUnknownSync(CargoMetadataSchema);

const ResumeEntrySchema = Schema.fromJsonString(
  Schema.Struct({
    targetDir: Schema.String,
    buildDir: Schema.String,
  }),
);
const decodeResumeEntry = Schema.decodeUnknownSync(ResumeEntrySchema);

function assertExactCargoMetadata(
  cwd: string,
  expectedTarget: string,
  expectedBuild: string,
  env: NodeJS.ProcessEnv,
): void {
  const raw = execFileSync(
    "cargo",
    ["metadata", "--offline", "--no-deps", "--format-version", "1"],
    {
      cwd,
      env,
      encoding: "utf8",
    },
  );
  const meta = decodeCargoMetadata(raw);
  expect(realpathSync(meta.target_directory)).toBe(realpathSync(expectedTarget));
  expect(realpathSync(meta.build_directory)).toBe(realpathSync(expectedBuild));
}

describe("cargo seats concurrent", () => {
  it("rejects missing assigned measured storage and overrides escaping the assigned base (including symlinks)", () => {
    expect(() => resolveMeasuredFixtureBase({})).toThrow(/no assigned measured storage/);
    expect(() => resolveMeasuredFixtureBase({ TMPDIR: "" })).toThrow(
      /no assigned measured storage/,
    );
    expect(() => resolveMeasuredFixtureBase({ CARGO_FIXTURE_DIR: "/tmp" })).toThrow(
      /no assigned measured storage/,
    );
    const localBase = path.join(fixtureScratch, "assigned-base-check");
    const outsideDir = path.join(fixtureScratch, "outside-base-check");
    const nestedDir = path.join(localBase, "nested-ok");
    mkdirSync(nestedDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    const escapingLink = path.join(localBase, "symlink-escape");
    symlinkSync(outsideDir, escapingLink);

    expect(() =>
      resolveMeasuredFixtureBase({ TMPDIR: localBase, CARGO_FIXTURE_DIR: "relative/dir" }),
    ).toThrow(/no assigned measured storage/);
    expect(() =>
      resolveMeasuredFixtureBase({ TMPDIR: localBase, CARGO_FIXTURE_DIR: outsideDir }),
    ).toThrow(/escapes assigned measured storage/);
    expect(() =>
      resolveMeasuredFixtureBase({ TMPDIR: localBase, CARGO_FIXTURE_DIR: escapingLink }),
    ).toThrow(/escapes assigned measured storage/);
    expect(resolveMeasuredFixtureBase({ TMPDIR: localBase, CARGO_FIXTURE_DIR: nestedDir })).toEqual(
      {
        assignedBase: realpathSync(localBase),
        fixtureDir: realpathSync(nestedDir),
      },
    );
  });

  const openedWorld = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(fixtureScratch, "world");
    cpSync(inject("checkedRoot"), root, { recursive: true });
    const config = path.join(root, "acme");
    const home = path.join(root, "home");
    const binDir = path.join(root, "bin");
    const barrierDir = path.join(root, "barrier");
    const reportDir = path.join(root, "reports");
    mkdirSync(barrierDir, { recursive: true });
    mkdirSync(reportDir, { recursive: true });

    const rustRepo = initRustFixtureOrigin(path.join(root, "rust-origin"));
    const env = {
      PATH: `${binDir}:${cargoDir}:/usr/bin:/bin`,
      TMPDIR: fixtureScratch,
    };

    const base = acmeConfig(rustRepo.origin);
    const [project] = base.projects;
    const baseCfg = {
      ...base,
      projects: [{ ...project, cargoProofCache: true }],
      initialCases: [
        {
          project: "storefront",
          title: "Concurrent Rust build A",
          doneWhen: "Seat A builds rev-A cleanly",
          subtraction: "None.",
        },
        {
          project: "storefront",
          title: "Concurrent Rust build B",
          doneWhen: "Seat B builds rev-B cleanly",
          subtraction: "None.",
        },
      ],
    };

    const workerScript = path.join(root, "worker.mjs");
    writeFileSync(workerScript, WORKER_SCRIPT, "utf8");
    const workerCfg = path.join(root, "worker-cfg.json");
    writeFileSync(workerCfg, JSON.stringify({ barrierDir, reportDir }), "utf8");

    const resumeLog = path.join(root, "resume.jsonl");
    const resumeBin = path.join(binDir, "cargo-resume");
    writeFileSync(
      resumeBin,
      `#!${process.execPath}
import { execFileSync } from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
const meta = JSON.parse(execFileSync("cargo", ["metadata", "--offline", "--no-deps", "--format-version", "1"], {
  cwd: process.cwd(),
  encoding: "utf8",
}));
appendFileSync(${JSON.stringify(resumeLog)}, JSON.stringify({
  cwd: process.cwd(),
  targetDir: realpathSync(meta.target_directory),
  buildDir: realpathSync(meta.build_directory),
}) + "\\n");
`,
      "utf8",
    );
    chmodSync(resumeBin, 0o755);

    const acpLog = path.join(root, "acp.jsonl");
    const acp = writeEnvAcp(
      binDir,
      acpLog,
      {
        workerScript,
        workerArg: workerCfg,
        resumeCmd: [resumeBin, "--resume", "{session}"],
      },
      "cargo-builder-acp",
    );

    // Seat builder on ACP from the start; architect and lead are manual so setup takes zero ACP spawns
    writeFileSync(
      path.join(config, "telar.config.ts"),
      teamConfigSource({
        ...baseCfg,
        seating: acpSeating(acp, {
          ...MANUAL_ROLES,
          area: { manual: true },
          builder: { mode: "turn", profile: acp.profile("acct-builder") },
        }),
      }),
      "utf8",
    );
    const checked = await runTelar(binPath, ["check"], config, home, env);
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
    const pass0 = await runTelar(binPath, ["host", "--once"], config, home, env);
    expect(pass0.status, pass0.stdout + pass0.stderr).toBe(0);

    return {
      binPath,
      root,
      config,
      home,
      env,
      rustRepo,
      barrierDir,
      reportDir,
      acpLog,
      resumeLog,
    };
  });

  it("opens two opted-in outcomes inside assigned measured storage", async () => {
    const { root } = await openedWorld();
    const canonicalRoot = realpathSync(root);
    expect(canonicalRoot.startsWith(`${assignedBase}/`)).toBe(true);
    expect(canonicalRoot.startsWith(`${fixtureDir}/`)).toBe(true);
  });

  const designedWorld = checkpoint(async () => {
    const ctx = await openedWorld();
    const { binPath, root, config, home, env } = ctx;
    const status0 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], config, home, env),
    );
    const archSeat = seatOf(status0, "architect");
    const designFile = path.join(root, "design.json");
    writeFileSync(designFile, JSON.stringify(DESIGN), "utf8");
    for (const caseId of ["c-000002", "c-000003"]) {
      const d = await runTelar(binPath, ["answer", caseId, designFile], config, home, {
        ...env,
        TELAR_SEAT: `acme/${archSeat}`,
      });
      expect(d.status, d.stdout + d.stderr).toBe(0);
    }
    await runTelar(binPath, ["host", "--once"], config, home, env);
    return ctx;
  });

  it("designs both opted-in outcomes before concurrent building", async () => {
    const { root } = await designedWorld();
    expect(existsSync(path.join(root, "design.json"))).toBe(true);
  });

  const preparedWorld = checkpoint(async () => {
    const ctx = await designedWorld();
    const { binPath, root, config, home, env } = ctx;
    execFileSync("cargo", ["--version"], { env, stdio: "pipe" });
    execFileSync("rustc", ["--version"], { env, stdio: "pipe" });
    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], config, home, env),
    );
    const leadSeat = seatOf(status1, "lead");
    const goFile = path.join(root, "go.json");
    writeFileSync(goFile, JSON.stringify(GO), "utf8");
    for (const caseId of ["c-000002", "c-000003"]) {
      const g = await runTelar(binPath, ["answer", caseId, goFile], config, home, {
        ...env,
        TELAR_SEAT: `acme/${leadSeat}`,
      });
      expect(g.status, g.stdout + g.stderr).toBe(0);
    }
    return ctx;
  });

  it("approves both opted-in outcomes for concurrent building", async () => {
    const { root } = await preparedWorld();
    expect(existsSync(path.join(root, "go.json"))).toBe(true);
  });

  const readySeats = checkpoint(async () => {
    const ctx = await preparedWorld();
    const { binPath, config, home, env, barrierDir } = ctx;
    const ready = path.join(barrierDir, "ready");
    writeFileSync(ready, "");
    const arrivals = watch(ready);
    try {
      // Observe the workers' existing barrier. Both must validate metadata and
      // write to their assigned directories before either can start compiling.
      const pass = runTelar(binPath, ["host", "--once"], config, home, env);
      hostPass = pass;
      const seats = () => readFileSync(ready, "utf8").split("\n").filter(Boolean);
      while (seats().length < 2) {
        const event = await Promise.race([pass, once(arrivals, "change")]);
        if ("status" in event) break;
      }
      return { ctx, pass, ids: seats() };
    } finally {
      arrivals.close();
    }
  });

  it("reaches the writable Cargo metadata barrier in two distinct seats", async () => {
    const { ids } = await readySeats();
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  const concurrentRun = checkpoint(async () => {
    const { ctx, pass, ids } = await readySeats();
    const { home, reportDir, acpLog } = ctx;
    const buildPass = await pass;
    expect(buildPass.status, buildPass.stdout + buildPass.stderr).toBe(0);

    const errFile = path.join(home, ".local", "state", "telar", "acme", "runner-errors.json");
    const errDebug = existsSync(errFile) ? readFileSync(errFile, "utf8") : "<no runner-errors>";
    const reports = readdirSync(reportDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => decodeWorkerReport(readFileSync(path.join(reportDir, f), "utf8")));
    expect(
      reports,
      `runner-errors: ${errDebug}; acp: ${existsSync(acpLog) ? readFileSync(acpLog, "utf8") : "<none>"}`,
    ).toHaveLength(2);
    const reportA = reports.find((r) => r.outputBefore === "rev-A");
    const reportB = reports.find((r) => r.outputBefore === "rev-B");
    if (reportA === undefined || reportB === undefined) {
      throw new Error(`expected rev-A and rev-B reports, got: ${JSON.stringify(reports)}`);
    }
    expect(new Set([reportA.seatId, reportB.seatId])).toEqual(new Set(ids));
    return { ...ctx, seatA: reportA.seatId, seatB: reportB.seatId, reportA, reportB };
  });

  it("runs two concurrent seats on different revisions with isolated metadata, builds, and unchanged binary hashes", async () => {
    const { home, rustRepo, seatA, seatB, reportA, reportB } = await concurrentRun();
    const cacheRoot = realpathSync(
      path.join(home, ".local", "state", "telar", "acme", "roots", "cache"),
    );
    const expectedRA = path.join(cacheRoot, "storefront", `cargo-target-${seatA}`);
    const expectedRB = path.join(cacheRoot, "storefront", `cargo-target-${seatB}`);

    expect(expectedRA.startsWith(`${assignedBase}/`)).toBe(true);
    expect(expectedRB.startsWith(`${assignedBase}/`)).toBe(true);
    expect(expectedRA.startsWith(`${fixtureDir}/`)).toBe(true);
    expect(expectedRB.startsWith(`${fixtureDir}/`)).toBe(true);
    expect(expectedRA).not.toBe(expectedRB);

    expect(reportA.revision).toBe(rustRepo.revA);
    expect(reportB.revision).toBe(rustRepo.revB);
    expect(reportA.metadataTargetDir).toBe(expectedRA);
    expect(reportA.metadataBuildDir).toBe(path.join(expectedRA, "intermediates"));
    expect(reportB.metadataTargetDir).toBe(expectedRB);
    expect(reportB.metadataBuildDir).toBe(path.join(expectedRB, "intermediates"));

    const expectedCommands = [
      "cargo metadata --offline --no-deps --format-version 1",
      "cargo check --offline --locked",
      "cargo test --offline --locked",
      "cargo build --offline --locked",
    ];
    expect(reportA.commands).toEqual(expectedCommands);
    expect(reportB.commands).toEqual(expectedCommands);
    expect(reportA.outputBefore).toBe("rev-A");
    expect(reportA.outputAfter).toBe("rev-A");
    expect(reportB.outputBefore).toBe("rev-B");
    expect(reportB.outputAfter).toBe("rev-B");
    expect(reportA.hashBefore).toBe(reportA.hashAfter);
    expect(reportB.hashBefore).toBe(reportB.hashAfter);
    expect(reportA.hashBefore).not.toBe(reportB.hashBefore);
  });

  it("preserves binary hash on resume, supports isolated checkout and local Apple lint pairs, and catches elsewhere-in-cache override", async () => {
    const { binPath, root, config, home, env, seatA, reportA, resumeLog } = await concurrentRun();

    // 1) Resume keeps exact metadata paths and leaves Seat A's binary hash unchanged
    const attached = await runTelar(binPath, ["attach", seatA], config, home, env);
    expect(attached.status, attached.stdout + attached.stderr).toBe(0);
    const resumeEntry = decodeResumeEntry(readFileSync(resumeLog, "utf8").trim());
    expect(resumeEntry.targetDir).toBe(reportA.targetDir);
    expect(resumeEntry.buildDir).toBe(reportA.buildDir);
    const hashAfterResume = createHash("sha256")
      .update(readFileSync(reportA.binPath))
      .digest("hex");
    expect(hashAfterResume).toBe(reportA.hashBefore);

    // 2) Isolated checkout pair under R/isolated and R/isolated/intermediates
    const isolatedCheckout = path.join(root, "isolated-checkout");
    git(root, "clone", "-q", path.join(root, "rust-origin"), isolatedCheckout);
    const isolatedTarget = path.join(reportA.targetDir, "isolated");
    const isolatedBuild = path.join(reportA.targetDir, "isolated", "intermediates");
    const isolatedEnv = {
      ...process.env,
      ...env,
      CARGO_TARGET_DIR: isolatedTarget,
      CARGO_BUILD_BUILD_DIR: isolatedBuild,
    };
    assertExactCargoMetadata(isolatedCheckout, isolatedTarget, isolatedBuild, isolatedEnv);
    execFileSync("cargo", ["check", "--offline", "--locked"], {
      cwd: isolatedCheckout,
      env: isolatedEnv,
      stdio: "pipe",
    });

    // 3) Local Apple lint pair under R/darwin-check (both target and build set to R/darwin-check)
    const darwinDir = path.join(reportA.targetDir, "darwin-check");
    const darwinEnv = {
      ...process.env,
      ...env,
      CARGO_TARGET_DIR: darwinDir,
      CARGO_BUILD_BUILD_DIR: darwinDir,
    };
    const seatAWorktree = path.join(
      home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "workspaces",
      seatA,
      "storefront",
    );
    assertExactCargoMetadata(seatAWorktree, darwinDir, darwinDir, darwinEnv);
    const installedTargets = execFileSync("rustup", ["target", "list", "--installed"], {
      encoding: "utf8",
    });
    if (installedTargets.includes("aarch64-apple-darwin")) {
      execFileSync(
        "cargo",
        ["check", "--offline", "--locked", "--target", "aarch64-apple-darwin"],
        { cwd: seatAWorktree, env: darwinEnv, stdio: "pipe" },
      );
      expect(existsSync(path.join(darwinDir, "aarch64-apple-darwin"))).toBe(true);
    }

    // 4) Conflicting path elsewhere inside cache (passes containment, fails exact-equality check)
    const elsewhereInCache = path.join(path.dirname(reportA.targetDir), "other-seat-target");
    mkdirSync(elsewhereInCache, { recursive: true });
    const badMeta = decodeCargoMetadata(
      execFileSync("cargo", ["metadata", "--offline", "--no-deps", "--format-version", "1"], {
        cwd: seatAWorktree,
        env: {
          ...process.env,
          ...env,
          CARGO_TARGET_DIR: elsewhereInCache,
          CARGO_BUILD_BUILD_DIR: elsewhereInCache,
        },
        encoding: "utf8",
      }),
    );
    expect(realpathSync(badMeta.target_directory).startsWith(path.dirname(reportA.targetDir))).toBe(
      true,
    );
    expect(realpathSync(badMeta.target_directory)).not.toBe(reportA.targetDir);
    expect(readdirSync(reportA.targetDir)).toContain("CACHEDIR.TAG");
  });
});
