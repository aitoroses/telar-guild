import { GO } from "./lib/delivery-decisions.ts";
import * as Schema from "effect/Schema";
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, inject, it } from "vitest";
import { fakeFiles, fakeRead } from "telar/spec";
import {
  CACHEDIR_TAG_SIGNATURE,
  GUILD_ACP_RUNTIME_ID,
  cargoCacheDirTag,
  guildAcpRuntime,
} from "../modules/world/index.ts";
import { readRecordedAcpEvents, writeEnvAcp } from "./lib/cargo-proof-harness.ts";
import {
  HOST_SIZE_REFERENCE,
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

const scratch = createHostScratch("host-cargo-lifecycle-");

const DESIGN = {
  _tag: "Design",
  decisions: [],
  summary: "Short design for lifecycle proof",
  removes: "Manual seat target setup",
  plan: [{ title: "Step 1", estLines: 20 }],
  estimatedLines: 20,
  sizeReference: HOST_SIZE_REFERENCE,
  changeKind: "new-shape",
  invariants: ["Keep per-seat target isolation"],
  outOfScope: [],
};

const PROOF = {
  _tag: "Written",
  scenarios: [{ kind: "scenario", id: "demo-proof", title: "Demo proof scenario" }],
  checks: [{ title: "Demo check", setup: "true", command: "true", expected: "ok" }],
};

describe("cargo allocation lifecycle", () => {
  const checkedLifecycle = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "lifecycle-roles", [], inject("checkedRoot"));
    const acpLog = path.join(world.root, "lifecycle-acp.jsonl");
    const resumeLog = path.join(world.root, "resume.jsonl");
    const resumeBin = path.join(world.binDir, "fake-resume");
    writeFileSync(
      resumeBin,
      `#!${process.execPath}
import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(resumeLog)}, JSON.stringify({
  argv: process.argv.slice(2),
  cwd: process.cwd(),
  cargoTargetDir: process.env.CARGO_TARGET_DIR ?? null,
  cargoBuildDir: process.env.CARGO_BUILD_BUILD_DIR ?? null,
  customFlag: process.env.CUSTOM_FLAG ?? null,
}) + "\\n");
`,
      "utf8",
    );
    chmodSync(resumeBin, 0o755);

    const archAcp = writeEnvAcp(
      world.binDir,
      acpLog,
      {
        answerCase: "c-000002",
        answer: DESIGN,
        limitedAccount: "acct-limited",
        env: { CUSTOM_FLAG: "keep-arch" },
        resumeCmd: [resumeBin, "--resume", "{session}"],
      },
      "arch-acp",
    );
    const verifierAcp = writeEnvAcp(
      world.binDir,
      acpLog,
      { answerCase: "c-000002", answer: PROOF, env: { CUSTOM_FLAG: "keep-ver" } },
      "ver-acp",
    );
    const genericAcp = writeEnvAcp(
      world.binDir,
      acpLog,
      { env: { CUSTOM_FLAG: "keep-gen" }, resumeCmd: [resumeBin, "--resume", "{session}"] },
      "gen-acp",
    );

    const base = acmeConfig(world.origin);
    const [project] = base.projects;
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...base,
        defaults: { readers: "full", maxReopenRounds: 1 },
        projects: [{ ...project, cargoProofCache: true }],
        initialCases: [
          {
            project: "storefront",
            title: "Exercise proof cache lifecycle",
            doneWhen: "All four proof roles receive isolated Cargo cache env",
            subtraction: "Remove manual seat setup.",
          },
        ],
        seating: acpSeating(world.acp, {
          user: { manual: true },
          area: { manual: true },
          "chief-of-staff": { manual: true },
          lead: { mode: "turn", profile: genericAcp.profile("acct-lead") },
          architect: {
            mode: "turn",
            profiles: [
              archAcp.profile("acct-limited", { SIMULATE_429: "1" }),
              archAcp.profile("acct-arch"),
            ],
          },
          verifier: { mode: "turn", profile: verifierAcp.profile("acct-ver") },
          builder: { mode: "turn", profile: genericAcp.profile("acct-bld") },
          reviewer: { mode: "turn", profile: genericAcp.profile("acct-rev") },
        }),
      }),
      "utf8",
    );

    // Admission (`telar check`) touches zero cache paths
    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, checked.stdout + checked.stderr).toBe(0);
    const cacheRoot = path.join(world.home, ".local", "state", "telar", "acme", "roots", "cache");
    expect(existsSync(cacheRoot)).toBe(false);

    return { binPath, world, acpLog, resumeLog, cacheRoot };
  });

  it("touches zero cache paths during admission", async () => {
    const { cacheRoot } = await checkedLifecycle();
    expect(existsSync(cacheRoot)).toBe(false);
  });

  const architectDone = checkpoint(async () => {
    const ctx = await checkedLifecycle();
    const { binPath, world, acpLog, cacheRoot } = ctx;
    // Pass 1: architect tries acct-limited (429 limited), Pass 1b: fails over to acct-arch and answers Design
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stdout + pass1.stderr).toBe(0);
    const pass1b = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1b.status, pass1b.stdout + pass1b.stderr).toBe(0);
    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const archSeat = seatOf(status1, "architect");
    const archR = path.join(cacheRoot, "storefront", `cargo-target-${archSeat}`);
    expect(readFileSync(path.join(archR, "CACHEDIR.TAG"), "utf8")).toBe(
      cargoCacheDirTag("storefront", archSeat, "root"),
    );

    const archPrompts = readRecordedAcpEvents(acpLog).filter(
      (e) => e.event === "prompt" && e.seat === `acme/${archSeat}`,
    );
    expect(archPrompts.length).toBeGreaterThanOrEqual(2);
    for (const ev of archPrompts) {
      expect(ev.cargoTargetDir).toBe(archR);
      expect(ev.cargoBuildDir).toBe(path.join(archR, "intermediates"));
      expect(ev.customFlag).toBe("keep-arch");
      expect(ev.text).toContain(`CARGO_TARGET_DIR=${archR}`);
      expect(ev.text).toContain(`CARGO_BUILD_BUILD_DIR=${path.join(archR, "intermediates")}`);
    }
    return { ...ctx, archSeat, archR };
  });

  it("allocates identical cache paths across architect account failover", async () => {
    const { archR } = await architectDone();
    expect(existsSync(archR)).toBe(true);
  });

  const leadDone = checkpoint(async () => {
    const ctx = await architectDone();
    const { binPath, world, acpLog, cacheRoot } = ctx;
    // Pass 2: lead is woken on shaped outcome — lead is NOT a proof role and touches no cache
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stdout + pass2.stderr).toBe(0);
    const status2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const leadSeat = seatOf(status2, "lead");
    expect(existsSync(path.join(cacheRoot, "storefront", `cargo-target-${leadSeat}`))).toBe(false);

    const leadPrompts = readRecordedAcpEvents(acpLog).filter(
      (e) => e.event === "prompt" && e.seat === `acme/${leadSeat}`,
    );
    expect(leadPrompts.length).toBeGreaterThanOrEqual(1);
    for (const ev of leadPrompts) {
      expect(ev.cargoTargetDir).toBeNull();
      expect(ev.cargoBuildDir).toBeNull();
      expect(ev.text).not.toContain("Assigned Cargo cache:");
    }
    return { ...ctx, leadSeat };
  });

  it("keeps non-proof lead seat untouched", async () => {
    const { cacheRoot, leadSeat } = await leadDone();
    expect(existsSync(path.join(cacheRoot, "storefront", `cargo-target-${leadSeat}`))).toBe(false);
  });

  const verifierDone = checkpoint(async () => {
    const ctx = await leadDone();
    const { binPath, world, acpLog, cacheRoot, archSeat, leadSeat } = ctx;
    const goFile = path.join(world.root, "go.json");
    writeFileSync(goFile, JSON.stringify(GO), "utf8");
    const answeredGo = await runTelar(
      binPath,
      ["answer", "c-000002", goFile],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${leadSeat}` },
    );
    expect(answeredGo.status, answeredGo.stdout + answeredGo.stderr).toBe(0);

    // Pass 3: verifier wakes and submits proof -> moves to building
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stdout + pass3.stderr).toBe(0);

    const verifierEvents = readRecordedAcpEvents(acpLog).filter(
      (e) => e.event === "prompt" && e.customFlag === "keep-ver",
    );
    expect(verifierEvents.length).toBeGreaterThanOrEqual(1);
    const verifierSeat = verifierEvents[0]?.seat.replace(/^acme\//, "") ?? "";
    expect(verifierSeat).not.toBe(archSeat);
    const verR = path.join(cacheRoot, "storefront", `cargo-target-${verifierSeat}`);
    expect(verifierEvents[0]?.cargoTargetDir).toBe(verR);
    expect(verifierEvents[0]?.cargoBuildDir).toBe(path.join(verR, "intermediates"));
    expect(readFileSync(path.join(verR, "CACHEDIR.TAG"), "utf8")).toContain(CACHEDIR_TAG_SIGNATURE);
    return { ...ctx, verifierSeat, verR };
  });

  it("allocates a distinct cache path on verifier", async () => {
    const { verR } = await verifierDone();
    expect(existsSync(verR)).toBe(true);
  });

  it("allocates a distinct cache path on builder and preserves it across retries", async () => {
    const { binPath, world, acpLog, cacheRoot, archSeat, archR, verifierSeat } =
      await verifierDone();
    // Pass 4: builder wakes in building
    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stdout + pass4.stderr).toBe(0);
    const status4 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const builderSeat = seatOf(status4, "builder");
    expect(builderSeat).not.toBe(archSeat);
    expect(builderSeat).not.toBe(verifierSeat);

    const bldR = path.join(cacheRoot, "storefront", `cargo-target-${builderSeat}`);
    expect(readFileSync(path.join(bldR, "CACHEDIR.TAG"), "utf8")).toContain(CACHEDIR_TAG_SIGNATURE);

    // Pass 5: stored session retry/re-entry keeps exact same R and R/intermediates
    const pass5 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass5.status, pass5.stdout + pass5.stderr).toBe(0);
    const allBuilderEvents = readRecordedAcpEvents(acpLog).filter(
      (e) => e.event === "prompt" && e.seat === `acme/${builderSeat}`,
    );
    expect(allBuilderEvents.length).toBeGreaterThanOrEqual(1);
    for (const ev of allBuilderEvents) {
      expect(ev.cargoTargetDir).toBe(bldR);
      expect(ev.cargoBuildDir).toBe(path.join(bldR, "intermediates"));
    }
    expect(existsSync(archR)).toBe(true);
  });

  it("telar attach resumeCmd merges derived Cargo env without allocating", async () => {
    const { binPath, world, resumeLog, archSeat, archR } = await architectDone();
    const attached = await runTelar(
      binPath,
      ["attach", archSeat],
      world.config,
      world.home,
      world.env,
    );
    expect(attached.status, attached.stdout + attached.stderr).toBe(0);
    const decodeResume = Schema.decodeUnknownSync(
      Schema.fromJsonString(
        Schema.Struct({
          cargoTargetDir: Schema.NullOr(Schema.String),
          cargoBuildDir: Schema.NullOr(Schema.String),
          customFlag: Schema.NullOr(Schema.String),
        }),
      ),
    );
    const resumes = readFileSync(resumeLog, "utf8")
      .trim()
      .split("\n")
      .map((line) => decodeResume(line));
    expect(resumes).toHaveLength(1);
    expect(resumes[0]?.cargoTargetDir).toBe(archR);
    expect(resumes[0]?.cargoBuildDir).toBe(path.join(archR, "intermediates"));
    expect(resumes[0]?.customFlag).toBe("keep-arch");
  });

  it("touches zero cache paths for disabled projects on start and end", async () => {
    const binPath = inject("telarBin");
    const disabledWorld = openingWorld(scratch, "lifecycle-disabled", [], inject("checkedRoot"));
    const disabledLog = path.join(disabledWorld.root, "disabled-acp.jsonl");
    const disabledAcp = writeEnvAcp(disabledWorld.binDir, disabledLog, {}, "disabled-acp");
    writeFileSync(
      path.join(disabledWorld.config, "telar.config.ts"),
      teamConfigSource({
        ...acmeConfig(disabledWorld.origin),
        initialCases: [
          {
            project: "storefront",
            title: "Disabled project stays untouched",
            doneWhen: "No cache directory created",
            subtraction: "None.",
          },
        ],
        seating: acpSeating(disabledWorld.acp, {
          ...MANUAL_ROLES,
          area: { manual: true },
          architect: { mode: "turn", profile: disabledAcp.profile("acct-arch") },
        }),
      }),
      "utf8",
    );
    const dCheck = await runTelar(
      binPath,
      ["check"],
      disabledWorld.config,
      disabledWorld.home,
      disabledWorld.env,
    );
    expect(dCheck.status, dCheck.stderr).toBe(0);
    const dPass = await runTelar(
      binPath,
      ["host", "--once"],
      disabledWorld.config,
      disabledWorld.home,
      disabledWorld.env,
    );
    expect(dPass.status, dPass.stderr).toBe(0);
    const disabledCache = path.join(
      disabledWorld.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "cache",
    );
    expect(existsSync(disabledCache) ? readdirSync(disabledCache) : []).toEqual([]);
    const dEvents = readRecordedAcpEvents(disabledLog).filter((e) => e.event === "prompt");
    expect(dEvents).toHaveLength(1);
    expect(dEvents[0]?.cargoTargetDir).toBeNull();
    expect(dEvents[0]?.cargoBuildDir).toBeNull();
  });

  it("allocates for reviewer and replacement predecessor seats with distinct R per seat, and end leaves cache untouched", () => {
    const cacheRoot = path.join(scratch, "rev-pred-cache");
    const files = fakeFiles({ roots: { workspaces: {}, cache: {} } });
    const rules = {
      projects: {
        storefront: {
          cargoProofCache: true,
          repos: [
            {
              id: "storefront",
              remote: "https://example.com/storefront.git",
              defaultBranch: "main",
            },
          ],
        },
      },
    };
    const outcomeCase = {
      id: "c-000010",
      protocol: "outcome",
      parent: null,
      scope: "storefront",
      state: "building",
      phase: "open",
      data: { project: "storefront", title: "Predecessor and reviewer check" },
    } as const;
    const mkPowers = (
      extraSeats: readonly { id: string; role: string; phase: "active" | "closed" }[],
    ) => ({
      roots: {
        config: path.join(scratch, "cfg"),
        home: path.join(scratch, "home"),
        repos: path.join(scratch, "repos"),
        workspaces: path.join(scratch, "workspaces"),
        cache: cacheRoot,
      },
      read: fakeRead({
        rules,
        cases: [outcomeCase],
        seats: extraSeats.map((s) => ({
          ...s,
          binding: { kind: "case" as const, case: "c-000010" },
          eligibleFor: ["c-000010"],
          labels: {},
        })),
      }),
      files,
      network: () => {
        throw new Error("no network");
      },
      process: (req: { readonly args?: readonly string[] }) => ({
        exitCode: 0,
        stdout:
          req.args?.[0] === "worktree" && req.args[1] === "list"
            ? `worktree ${path.join(scratch, "workspaces", "s-000805", "storefront")}\nbranch refs/heads/seat/acme/s-000805\n\nworktree ${path.join(scratch, "workspaces", "s-000806", "storefront")}\nbranch refs/heads/seat/acme/s-000806\n`
            : "",
        stderr: "",
        startedAt: "2026-12-14T12:00:00.000Z",
        endedAt: "2026-12-14T12:00:00.000Z",
      }),
    });

    const profile = {
      runtime: GUILD_ACP_RUNTIME_ID,
      account: "acct-a",
      cfg: { executable: "demo", env: { CUSTOM_FLAG: "keep" } },
    } as const;

    // Reviewer seat gets its own R
    const revSeat = {
      installation: "acme",
      seat: "s-000805",
      role: "reviewer",
      binding: { kind: "case", case_id: "c-000010" } as const,
    };
    const revSpec = guildAcpRuntime.start(
      { seat: revSeat, profile, workspace: "", prompt: "review", session: "new", debts: [] },
      mkPowers([]),
    );
    const revR = path.join(cacheRoot, "storefront", "cargo-target-s-000805");
    expect(revSpec.env).toEqual({
      CUSTOM_FLAG: "keep",
      CARGO_TARGET_DIR: revR,
      CARGO_BUILD_BUILD_DIR: path.join(revR, "intermediates"),
    });

    // Replacement builder seat (with closed predecessor s-000804) gets its own distinct R (never shares predecessor's R)
    const replacementSeat = {
      installation: "acme",
      seat: "s-000806",
      role: "builder",
      binding: { kind: "case", case_id: "c-000010" } as const,
    };
    const repSpec = guildAcpRuntime.start(
      { seat: replacementSeat, profile, workspace: "", prompt: "build", session: "new", debts: [] },
      mkPowers([{ id: "s-000804", role: "builder", phase: "closed" }]),
    );
    const repR = path.join(cacheRoot, "storefront", "cargo-target-s-000806");
    expect(repSpec.env?.["CARGO_TARGET_DIR"]).toBe(repR);
    expect(repSpec.env?.["CARGO_BUILD_BUILD_DIR"]).toBe(path.join(repR, "intermediates"));
    expect(repR).not.toContain("s-000804");

    // Stored-session re-entry on the same seat keeps exact R and R/intermediates
    const revRetrySpec = guildAcpRuntime.start(
      {
        seat: revSeat,
        profile,
        workspace: "",
        prompt: "re-review",
        session: "sess-rev-1",
        debts: [],
      },
      mkPowers([]),
    );
    expect(revRetrySpec.env).toEqual(revSpec.env);

    // end never deletes or mutates cache tags
    guildAcpRuntime.end?.({ seat: revSeat, profile, workspace: "" }, mkPowers([]));
    expect(files.read("cache", "storefront/cargo-target-s-000805/CACHEDIR.TAG")).toBe(
      cargoCacheDirTag("storefront", "s-000805", "root"),
    );
  });
});
