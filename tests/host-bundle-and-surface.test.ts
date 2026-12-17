import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import { describe, expect, inject, it } from "vitest";
import { call, declare, guild } from "../installation/installation.mjs";
import { admitGuildConfig } from "../modules/config/index.ts";
import { BRIEF_ORIGIN_DENY_REASON, guildInstallation } from "../modules/protocols/index.ts";
import {
  REBUILD_INSTALLATION_CMD,
  renderInstallationModule,
} from "../scripts/build-installation.ts";
import { acpPrompts, readLog, writeFakeAcp } from "./lib/fake-acp.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  INSTALL_DIR,
  KICKOFF,
  REPO_ROOT,
  acmeConfig,
  acpSeating,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  refusalOf,
  runTelar,
  seatOf,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-bundle-and-surface-");

// Render once for the current bundle and the two stale fixture checks.
let rendered: Promise<string> | undefined;
const expectedInstallationModule = (): Promise<string> => (rendered ??= renderInstallationModule());

async function assertInstallationFresh(installDir: string): Promise<void> {
  const actualModule = readFileSync(path.join(installDir, "installation.mjs"), "utf8");
  const expectedModule = await expectedInstallationModule();
  if (actualModule !== expectedModule) {
    throw new Error(
      `installation/installation.mjs is stale; rebuild with: ${REBUILD_INSTALLATION_CMD}`,
    );
  }
  const lockRaw: unknown = JSON.parse(readFileSync(path.join(installDir, "telar.lock"), "utf8"));
  const actualSha = createHash("sha256").update(actualModule, "utf8").digest("hex");
  const expectedLock = JSON.stringify({
    format: "telar.lock/1",
    imports: [{ source: "./installation.mjs", sha256: actualSha }],
  });
  if (JSON.stringify(lockRaw) !== expectedLock) {
    throw new Error(
      `installation/telar.lock does not match installation/installation.mjs; rebuild with: ${REBUILD_INSTALLATION_CMD}`,
    );
  }
}

describe("guild host: bundle freshness, hooks, openings, and the retired bb runner", () => {
  it("keeps delivery budgets per project and only installs admission for enforcement", () => {
    const base = { maxElapsedMinutes: 30, maxCostUsd: 5, maxReopenRounds: 1 };
    const configure = (mode: "observe" | "enforce") =>
      guild.config({
        ...ACME_CONFIG,
        projects: [{ ...ACME_CONFIG.projects[0], delivery: { mode, base } }],
      });
    const observe = configure("observe");
    expect(observe.turnHoldsSql).toBeUndefined();
    const active = configure("enforce");
    expect(active.turnHoldsSql).toContain("recheckAtMs");
    expect(
      call({
        type: "call",
        id: "acme",
        point: "install:admit",
        args: { config: { ...active, turnHoldsSql: "SELECT 1" } },
      }),
    ).not.toMatchObject({ type: "answer", value: [] });
    const serialized: unknown = JSON.parse(JSON.stringify(active));
    expect(JSON.stringify(active.spec)).toContain("maxElapsedMinutes");
    expect(
      call({
        type: "call",
        id: "acme",
        point: "install:admit",
        args: { config: serialized },
      }),
    ).toMatchObject({ type: "answer", value: [] });
  });
  it("admits serialized improvement settings and points to invalid rotation modes", () => {
    const input = {
      name: "sample",
      improvements: { approval: "tiered" },
      retro: { everyOutcomes: 5, cadence: "weekly" },
      garden: { rotation: { every: "monthly", modes: ["shape", "formal"] } },
      defaults: { garden: true },
    } as const;
    const admit = (config: unknown) =>
      call({ type: "call", id: input.name, point: "install:admit", args: { config } });
    const config: unknown = JSON.parse(JSON.stringify(guild.config(input)));
    expect(config).toMatchObject(input);
    expect(admit(config)).toMatchObject({ type: "answer", value: [] });
    const invalid = {
      ...input,
      garden: { rotation: { every: "monthly", modes: ["shape", "challenge"] } },
    };
    expect(admit(invalid)).toMatchObject({
      type: "answer",
      value: [
        {
          path: "garden.rotation.modes[1]",
          fix: "Choose one or more distinct modes from shape, formal, verify and no-prose. Challenge requires a manual prompt.",
        },
      ],
    });
  });

  it("matches the generator output, compiled guildInstallation spec, and telar.lock", async () => {
    await assertInstallationFresh(INSTALL_DIR);

    const admitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [{ id: "guild" }],
      projects: [],
    });
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;

    const compiled = guildInstallation(admitted.success);
    expect(guild.config({ name: "guild" }).spec).toEqual(compiled);

    const requiredFills: unknown = expect.arrayContaining([
      "input:guild.config-check",
      "hook:guild.profiles",
      "hook:guild.send",
      "runner:wake",
      "runner:poll",
      "runner:end",
      "runtime:start",
      "runtime:outcome",
      "runtime:transcript-path",
      "runtime:resume-cmd",
      "runtime:end",
      "surface:inbox",
      "surface:attach",
      "evaluator:guild/evaluator/majority/1",
      "evaluator:guild/evaluator/score/1",
      "evaluator:guild/evaluator/delegation-target/1",
      "evaluator:guild/evaluator/prior-resolutions/1",
      "evaluator:guild/evaluator/prior-resolutions-fixed/1",
      "evaluator:guild/evaluator/unresolved-exhausted/1",
      "upcaster:guild/upcaster/outcome/1",
      "upcaster:guild/upcaster/conversation/1",
      "upcaster:guild/upcaster/escalation/1",
      "upcaster:guild/upcaster/consult/1",
      "upcaster:guild/upcaster/reading/1",
      "upcaster:guild/upcaster/delegation/1",
      "observer:observe",
      "action:run",
    ]);
    expect(declare).toMatchObject({
      type: "declare",
      v: 1,
      name: "guild",
      capabilities: ["process", "network", "read", "files"],
      fills: requiredFills,
    });
  });

  it("fails the stale-bundle check and prints the rebuild command when installation.mjs or telar.lock drifts", async () => {
    const staleDir = path.join(scratch, "stale-bundle");
    cpSync(INSTALL_DIR, staleDir, { recursive: true });
    writeFileSync(
      path.join(staleDir, "installation.mjs"),
      `${readFileSync(path.join(staleDir, "installation.mjs"), "utf8")}\n`,
    );
    await expect(assertInstallationFresh(staleDir)).rejects.toThrow(REBUILD_INSTALLATION_CMD);

    const staleLockDir = path.join(scratch, "stale-lock");
    cpSync(INSTALL_DIR, staleLockDir, { recursive: true });
    writeFileSync(
      path.join(staleLockDir, "telar.lock"),
      `${JSON.stringify(
        {
          format: "telar.lock/1",
          imports: [{ source: "./installation.mjs", sha256: "0".repeat(64) }],
        },
        null,
        2,
      )}\n`,
    );
    await expect(assertInstallationFresh(staleLockDir)).rejects.toThrow(REBUILD_INSTALLATION_CMD);
  });

  it("fills hook:guild.send and evaluates guild/evaluator/majority/1 and guild/evaluator/score/1", () => {
    const baseHookArgs = {
      case: { id: "c-000001", protocol: "conversation" },
      toRole: "user",
      seat: { id: "s-000001", role: "user", labels: {} },
      rendered: "Brief text",
    };
    const denied = call({
      type: "call",
      id: "h1",
      point: "hook:guild.send",
      args: {
        ...baseHookArgs,
        subject: { _tag: "Message", message: "f-000001", messageKind: "ask-brief" },
      },
    });
    expect(denied).toEqual({
      type: "answer",
      id: "h1",
      value: { allow: false, reason: BRIEF_ORIGIN_DENY_REASON },
    });

    const allowed = call({
      type: "call",
      id: "h2",
      point: "hook:guild.send",
      args: {
        ...baseHookArgs,
        subject: {
          _tag: "Message",
          message: "f-000002",
          messageKind: "ask-brief",
          origin: { _tag: "Step", step: "brief-clear" },
        },
      },
    });
    expect(allowed).toEqual({ type: "answer", id: "h2", value: { allow: true } });

    const maj = call({
      type: "call",
      id: "m1",
      point: "evaluator:guild/evaluator/majority/1",
      args: {
        answers: [
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-1",
            rung: 0,
            cost: 0.1,
            option: "yes",
            probability: 0.9,
          },
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-2",
            rung: 1,
            cost: 0.1,
            option: "yes",
            probability: 0.85,
          },
        ],
        params: { quorum: 2, thresholds: [0.8, 0.8] },
        rung: 1,
        rungCount: 3,
        expect: { kind: "settle", outcome: "yes" },
      },
    });
    expect(maj).toEqual({ type: "answer", id: "m1", value: { holds: true } });

    const score = call({
      type: "call",
      id: "s1",
      point: "evaluator:guild/evaluator/score/1",
      args: {
        answers: [
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-1",
            rung: 0,
            cost: 0.1,
            score: 7,
          },
          {
            question: "q",
            questionVersion: "v1",
            inputHash: "h",
            seat: "s-2",
            rung: 1,
            cost: 0.1,
            score: 8,
          },
        ],
        params: { spread: 1 },
        rung: 1,
        rungCount: 3,
        expect: { kind: "settle", outcome: "agreed" },
      },
    });
    expect(score).toEqual({ type: "answer", id: "s1", value: { holds: true } });

    const cfg = guild.config({ name: "guild" });
    expect(cfg.name).toBe("guild");
    expect(cfg.seating?.roles?.["user"]).toEqual({ manual: true });

    expect(
      call({ type: "call", id: "ia1", point: "install:admit", args: { config: cfg } }),
    ).toEqual({ type: "answer", id: "ia1", value: [] });

    const badAdmit = call({
      type: "call",
      id: "ia2",
      point: "install:admit",
      args: {
        config: { name: "" },
      },
    });
    expect(badAdmit).toMatchObject({
      type: "answer",
      id: "ia2",
      value: [expect.objectContaining({ path: "name" })],
    });

    const unknownKeysAdmit = call({
      type: "call",
      id: "ia5",
      point: "install:admit",
      args: { config: { name: "guild", foo: 1, checks: { bar: 1 }, grants: { foo: 1 } } },
    });
    expect(unknownKeysAdmit).toEqual({
      type: "answer",
      id: "ia5",
      value: ["foo", "grants.foo", "checks.bar"].map((keyPath) => ({
        path: keyPath,
        message: "Expected no excess property",
        fix: `Remove unsupported field "${keyPath.split(".").at(-1) ?? ""}"`,
      })),
    });

    for (const forgedInput of [{}, { name: "guild" }]) {
      const forged = call({
        type: "call",
        id: "ia6",
        point: "install:admit",
        args: { config: { name: "guild", foo: 1, input: forgedInput } },
      });
      expect(forged).toEqual({
        type: "answer",
        id: "ia6",
        value: ["foo", "input"].map((keyPath) => ({
          path: keyPath,
          message: "Expected no excess property",
          fix: `Remove unsupported field "${keyPath}"`,
        })),
      });
    }

    const pushGrantAdmit = call({
      type: "call",
      id: "ia3",
      point: "install:admit",
      args: { config: { name: "guild", grants: { builderPushBranches: ["feat/slice"] } } },
    });
    expect(pushGrantAdmit).toEqual({
      type: "answer",
      id: "ia3",
      value: [
        {
          path: "grants.builderPushBranches",
          message: "Expected no excess property",
          fix: 'Remove unsupported field "builderPushBranches"',
        },
      ],
    });

    const headlessInteractiveAdmit = call({
      type: "call",
      id: "ia7",
      point: "install:admit",
      args: {
        config: {
          name: "guild",
          seating: { runner: "telar.std/runner/claude-code/1" },
        },
      },
    });
    expect(headlessInteractiveAdmit).toEqual({
      type: "answer",
      id: "ia7",
      value: ["chief-of-staff", "area", "area-architect", "topic"].map((role) => ({
        path: "seating.runner",
        message: `HEADLESS_INTERACTIVE_ROLE: role "${role}" interacts with people and cannot use headless runner "telar.std/runner/claude-code/1"`,
        fix: `Seat seating.roles["${role}"] on guild/runtime/acp/1 profiles (chief-of-staff in live mode) or set seating.roles["${role}"].manual = true.`,
      })),
    });

    const retired = "guild/runner/bb/1";
    const retiredAdmit = call({
      type: "call",
      id: "ia8",
      point: "install:admit",
      args: {
        config: {
          name: "guild",
          seating: { runner: retired, roles: { lead: { runner: retired } } },
        },
      },
    });
    expect(retiredAdmit).toEqual({
      type: "answer",
      id: "ia8",
      value: ["seating.runner", "seating.roles.lead.runner"].map((at) => ({
        path: at,
        message: `RETIRED_RUNNER: runner "${retired}" was removed`,
        fix: 'Seat the role on guild/runtime/acp/1 profiles, or set manual: true. bb stays available as surfaces["guild/surface/bb/1"].',
      })),
    });

    const specReply = call({
      type: "call",
      id: "is1",
      point: "install:spec",
      args: { config: cfg },
    });
    expect(specReply).toEqual({ type: "answer", id: "is1", value: cfg.spec });

    const packReply = call({
      type: "call",
      id: "ip1",
      point: "install:pack",
      args: { config: cfg },
    });
    if (packReply.type !== "answer") throw new Error(packReply.message);
    expect(Array.isArray(packReply.value) && packReply.value.length).toBe(2);

    // telar sends the evaluated configuration as JSON.
    const teamCfg: unknown = JSON.parse(JSON.stringify(guild.config(ACME_CONFIG)));
    const teamPack = call({
      type: "call",
      id: "ip2",
      point: "install:pack",
      args: { config: teamCfg },
    });
    if (teamPack.type !== "answer") throw new Error(teamPack.message);
    expect(Array.isArray(teamPack.value) && teamPack.value.length).toBe(2);
    const packed = JSON.stringify(teamPack.value);
    expect(packed).toContain('"area":"web"');
    expect(packed).toContain('"id":"guild/pack-outcome-storefront"');
    expect(packed).toContain('"project":"storefront"');
  });

  it("passes telar check on installation/ and on a separate config dir importing it", async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "telar-check");
    const installCopy = path.join(root, "installation");
    const teamConfig = path.join(root, "team-config");
    const home = path.join(root, "home");
    mkdirSync(home, { recursive: true });
    mkdirSync(teamConfig, { recursive: true });
    cpSync(INSTALL_DIR, installCopy, { recursive: true });
    rmSync(path.join(installCopy, "telar.lock"));

    writeFileSync(
      path.join(teamConfig, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "team-s4",
  seating: {
    roles: {
      builder: {
        mode: "turn",
        profile: {
          runtime: "guild/runtime/acp/1",
          account: "acct-a",
          cfg: { executable: "claude-agent-acp", model: "opus" },
        },
      },
      lead: {
        mode: "turn",
        profile: { runtime: "guild/runtime/acp/1", account: "acct-b", cfg: { executable: "claude-agent-acp" } },
      },
      reviewer: { runner: "telar.std/runner/claude-code/1", options: { model: "haiku" } },
      "chief-of-staff": { manual: true },
      architect: { manual: true },
      verifier: { manual: true },
    },
  },
});
`,
    );
    const unknownKindConfig = path.join(root, "unknown-kind-config");
    mkdirSync(unknownKindConfig, { recursive: true });
    writeFileSync(
      path.join(unknownKindConfig, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        projects: [{ ...ACME_CONFIG.projects[0], kinds: ["spaceship"] }],
      }),
    );
    // Built in a variable, so the type check passes and admission is what refuses the keys.
    const unknownKeysConfig = path.join(root, "unknown-keys-config");
    mkdirSync(unknownKeysConfig, { recursive: true });
    writeFileSync(
      path.join(unknownKeysConfig, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

const config = {
  name: "guild",
  foo: 1,
  grants: { extraProcess: [], foo: 1, builderPushBranches: ["feat/slice"] },
  checks: { command: ["true"], bar: 1 },
};

export default guild.config(config);
`,
    );
    // The checks read separate config dirs, so they run at once; each pins its imports first.
    const updateThenCheck = async (dir: string) => {
      const updated = await runTelar(binPath, ["update"], dir, home);
      expect(updated.status, updated.stderr).toBe(0);
      return runTelar(binPath, ["check"], dir, home);
    };
    const [selfCheck, teamCheck, unknownKindCheck, unknownKeysCheck] = await Promise.all([
      updateThenCheck(installCopy),
      updateThenCheck(teamConfig),
      updateThenCheck(unknownKindConfig),
      updateThenCheck(unknownKeysConfig),
    ]);
    expect(unknownKeysCheck.status).not.toBe(0);
    for (const keyPath of ["foo", "grants.foo", "grants.builderPushBranches", "checks.bar"]) {
      expect(unknownKeysCheck.stdout).toContain(`${keyPath}: Expected no excess property`);
    }
    expect(unknownKindCheck.status).not.toBe(0);
    expect(refusalOf(unknownKindCheck)?.code).toBe("CHECK_FAILED");
    expect(refusalOf(unknownKindCheck)?.message).toContain(
      'projects[0].kinds[0]: Unknown project kind "spaceship" (Use one of the declared project kinds: cli, docs, library, monorepo, service)',
    );

    expect(selfCheck.status, selfCheck.stderr).toBe(0);
    expect(selfCheck.stdout).toContain("CHECKED guild (2 scenarios, replay ok,");
    expect(existsSync(path.join(installCopy, "telar.lock"))).toBe(true);
    expect(teamCheck.status, teamCheck.stderr).toBe(0);
    expect(teamCheck.stdout).toContain("CHECKED team-s4 (2 scenarios, replay ok,");
    expect(existsSync(path.join(teamConfig, "telar.lock"))).toBe(true);
  });

  it("refuses guild/runner/bb/1 with RETIRED_RUNNER at the default and the role level", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "retired-runner", [KICKOFF], inject("checkedRoot"));
    // Built in a variable and cast, so the type check passes and admission is what refuses it.
    const check = async (seating: object) => {
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        `import { guild } from "../installation/installation.mjs";

const config = ${JSON.stringify({ ...ACME_CONFIG, seating }, null, 2)};

export default guild.config(config as never);
`,
      );
      return runTelar(binPath, ["check"], world.config, world.home, world.env);
    };
    for (const [seating, at] of [
      [{ runner: "guild/runner/bb/1" }, "seating.runner"],
      [{ roles: { lead: { runner: "guild/runner/bb/1" } } }, "seating.roles.lead.runner"],
    ] as const) {
      const checked = await check(seating);
      expect(checked.status, checked.stdout).not.toBe(0);
      expect(checked.stdout).toContain(
        `${at}: RETIRED_RUNNER: runner "guild/runner/bb/1" was removed`,
      );
    }
  });

  it("names no bb runner in any process grant, the declarations, the bundle or the source", () => {
    const origin = path.join(scratch, "no-bb-origin");
    const seated = guild.config({
      ...acmeConfig(origin),
      seating: acpSeating(writeFakeAcp(scratch, path.join(scratch, "no-bb.jsonl"))),
    });
    for (const spec of [guild.config(ACME_CONFIG).spec, seated.spec]) {
      const grants = spec?.roster.grants ?? {};
      const executables = ["guild", "telar.std"].flatMap((grantee) =>
        (grants[grantee]?.process ?? []).map((grant) => grant.executable),
      );
      expect(executables).not.toContain("bb");
      expect(JSON.stringify(grants)).not.toMatch(/"bb"|telar show|python3/);
    }
    expect(seated.spec?.roster.grants?.["guild"]?.process).toEqual(
      expect.arrayContaining([expect.objectContaining({ executable: "git" })]),
    );

    const declarations = readFileSync(path.join(INSTALL_DIR, "installation.d.mts"), "utf8");
    expect(declarations).not.toMatch(/guild\/runner\/bb|BbOptions|bbRunner/);

    const bundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
    const retiredIdUses = bundle.split("guild/runner/bb/1").length - 1;
    const refusalUses =
      bundle.match(
        /RETIRED_RUNNER: runner "guild\/runner\/bb\/1"|===\s*[`"']guild\/runner\/bb\/1[`"']/g,
      ) ?? [];
    expect(retiredIdUses).toBeGreaterThan(0);
    expect(refusalUses).toHaveLength(retiredIdUses);
    const q = "[`\"']";
    for (const subprocess of [
      `${q}bb${q}`,
      `${q}thread${q},\\s*${q}[a-z-]+${q}`,
      `${q}project${q},\\s*${q}(create|delete)${q}`,
      `${q}--provider${q}`,
      "bb thread spawn",
      "python3",
    ]) {
      expect(bundle).not.toMatch(new RegExp(subprocess));
    }

    expect(existsSync(path.join(REPO_ROOT, "modules", "world", "runners"))).toBe(false);
  });

  it("runs an ACP turn and records it with only the fake agent on PATH", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "acp-only-path", [KICKOFF], inject("checkedRoot"));
    const env = { PATH: world.binDir };
    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, env);
    expect(pass.status, pass.stdout + pass.stderr).toBe(0);
    const status = await runTelar(binPath, ["status", "--json"], world.config, world.home, env);
    const cosSeat = seatOf(parseStatusView(status), "chief-of-staff");
    expect(acpPrompts(readLog(world.acp.log)).map((p) => p.seat)).toEqual([`acme/${cosSeat}`]);
    const shown = await runTelar(
      binPath,
      ["case", "c-000001", "--json"],
      world.config,
      world.home,
      env,
    );
    expect(shown.status, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({ cost: { known: true } });
  });

  it("takes a checked outside config to a seat view and an answer", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "opening-walk", [KICKOFF], inject("checkedRoot"));
    const unrelated = path.join(world.root, "unrelated-repo");
    mkdirSync(unrelated, { recursive: true });
    writeFileSync(
      path.join(unrelated, "telar.config.ts"),
      'import { broken } from "./does-not-exist.mjs";\nexport default broken;\n',
    );
    const hosted = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(hosted.status, hosted.stderr).toBe(0);
    const status = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status.status, status.stderr).toBe(0);
    const view = parseStatusView(status);
    expect(view.seats).toEqual([{ seat: "s-000001", role: "chief-of-staff" }]);
    expect(existsSync(path.join(world.home, ".config", "telar", "acme", "host.json"))).toBe(true);
    expect(
      existsSync(path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite")),
    ).toBe(true);

    // The seat verbs load the installation from host.json, not from the cwd's broken config.
    const seat = { TELAR_SEAT: `acme/${view.seats[0]?.seat ?? ""}` };
    const shown = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      unrelated,
      world.home,
      seat,
    );
    expect(shown.status, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({
      format: "telar.show/2",
      seat: { id: "s-000001", role: "chief-of-staff" },
      cases: [
        { case: "c-000001", protocol: "area" },
        { case: "c-000002", protocol: "conversation" },
      ],
    });
    const notePath = path.join(world.root, "note.json");
    writeFileSync(notePath, '{"_tag":"Note","understood":"Verified from unrelated cwd."}\n');
    const answered = await runTelar(
      binPath,
      ["answer", "c-000002", notePath],
      unrelated,
      world.home,
      seat,
    );
    expect(answered.status, answered.stderr).toBe(0);
    expect(answered.stdout).toContain("ANSWER_RECORDED c-000002 s-000001");
  });

  it("opens each opening once, and one added later alone on the next run", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "opening-once", [KICKOFF], inject("checkedRoot"));
    const userCases = async (): Promise<readonly string[]> => {
      const hosted = await runTelar(
        binPath,
        ["host", "--once"],
        world.config,
        world.home,
        world.env,
      );
      expect(hosted.status, hosted.stderr).toBe(0);
      const shown = await runTelar(
        binPath,
        ["show", "--json", "--full"],
        world.config,
        world.home,
        {
          ...world.env,
          TELAR_SEAT: "acme/s-000001",
        },
      );
      expect(shown.status, shown.stderr).toBe(0);
      const parsed: unknown = JSON.parse(shown.stdout);
      const cases: unknown = isJsonRecord(parsed) ? parsed["cases"] : undefined;
      if (!Array.isArray(cases)) throw new Error(`missing cases: ${shown.stdout}`);
      return cases.map((entry: unknown) => {
        if (typeof entry !== "object" || entry === null || !("case" in entry)) {
          throw new Error(`not a case entry: ${JSON.stringify(entry)}`);
        }
        return String(entry.case);
      });
    };

    expect(await userCases()).toEqual(["c-000001", "c-000002"]);
    // Reopening KICKOFF would show c-000004; adding ROADMAP opens c-000003 alone.
    world.writeConfig([KICKOFF, { area: "web", title: "Roadmap", question: "What comes next?" }]);
    expect(await userCases()).toEqual(["c-000001", "c-000002", "c-000003"]);
  });

  it("starts a fresh host on an area whose id is 201 characters and tells its chief of staff", async () => {
    const binPath = inject("telarBin");
    const longArea = "a".repeat(201);
    const world = openingWorld(scratch, "long-area-id", [], inject("checkedRoot"));
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...acmeConfig(world.origin),
        areas: [{ id: longArea }],
        projects: [{ ...acmeConfig(world.origin).projects[0], area: longArea }],
        initialCases: [],
        seating: acpSeating(world.acp),
      }),
    );
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const view1 = parseStatusView(status1);
    const cosSeat = seatOf(view1, "chief-of-staff");
    expect(view1.unreadSeats).toMatchObject([{ seat: cosSeat, messages: [{ case: "c-000001" }] }]);
  });
});
