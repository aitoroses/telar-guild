import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import { describe, expect, inject, it } from "vitest";
import { call, declare, guild } from "../installation/installation.mjs";
import { admitGuildConfig } from "../modules/config/index.ts";
import { BRIEF_ORIGIN_DENY_REASON, guildInstallation } from "../modules/protocols/index.ts";
import { REBUILD_INSTALLATION_CMD } from "../scripts/build-installation.ts";
import { parseStatusView } from "./lib/trail-seats.ts";
import {
  ACME_CONFIG,
  INSTALL_DIR,
  KICKOFF,
  assertInstallationFresh,
  checkpoint,
  createHostScratch,
  isJsonRecord,
  openingWorld,
  refusalOf,
  runTelar,
  seatOf,
  stuckCases,
  teamConfigSource,
  tellCalls,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-bundle-and-bb-");

describe("guild host: bundle freshness, hooks, openings, and bb lifecycle", () => {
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
        fix: `Set seating.roles["${role}"].runner to an interactive runner (guild/runner/bb/1) or set seating.roles["${role}"].manual = true.`,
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
    runner: "guild/runner/bb/1",
    roles: {
      builder: {
        runner: "guild/runner/bb/1",
        options: { provider: "acp-claude-a", model: "opus" },
      },
      lead: { runner: "guild/runner/bb/1", options: { provider: "acp-claude-b" } },
      reviewer: { runner: "telar.std/runner/claude-code/1", options: { model: "haiku" } },
      "chief-of-staff": { manual: true },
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

  const bbLifecycleSpawned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const seating = {
      runner: "guild/runner/bb/1",
      roles: {
        area: { runner: "guild/runner/bb/1" },
        "chief-of-staff": { runner: "guild/runner/bb/1" },
        user: { manual: true },
      },
    };
    const world = openingWorld(
      scratch,
      "bb-runner-lifecycle",
      [KICKOFF],
      inject("checkedRoot"),
      seating,
    );
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        areas: [{ id: "web" }, { id: "infra" }],
        initialCases: [KICKOFF],
        seating,
      }),
    );

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const logAfter1 = readFileSync(world.logFile, "utf8");
    expect(logAfter1).toContain("PROJECT_CREATE args=project create --name acme --root ");
    expect(logAfter1).toContain("SPAWN env=acme/s-000001");
    expect(logAfter1).toContain("SPAWN env=acme/s-000002");
    expect(logAfter1).toContain("SPAWN env=acme/s-000003");
    expect(logAfter1).toContain("--project proj_fake_1");
    return world;
  });
  it("drives guild/runner/bb/1 via fake bb on PATH: the first pass creates the project and spawns three seats", async () => {
    await bbLifecycleSpawned();
  });

  const bbLifecycleIdle = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = await bbLifecycleSpawned();
    // Each spawned seat reads the area-opened message it was spawned for, as its first turn does.
    const status1 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status1.status, status1.stderr).toBe(0);
    const unreadSeats = parseStatusView(status1).unreadSeats;
    expect(unreadSeats).toHaveLength(3);
    for (const entry of unreadSeats) {
      for (const m of entry.messages) {
        const read = await runTelar(binPath, ["read", m.message], world.config, world.home, {
          ...world.env,
          TELAR_SEAT: `acme/${entry.seat}`,
        });
        expect(read.status, read.stderr).toBe(0);
      }
    }
    writeFileSync(world.stateFile, "idle", "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const pass2b = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2b.status, pass2b.stderr).toBe(0);
    const logAfter2 = readFileSync(world.logFile, "utf8");
    expect(logAfter2.split("\n").filter((l) => l.startsWith("SPAWN"))).toHaveLength(3);
    expect(tellCalls(logAfter2)).toEqual([]);
    const statusIdle = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusIdle.status, statusIdle.stderr).toBe(0);
    const idleView = parseStatusView(statusIdle);
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const cosSeat = seatOf(idleView, "chief-of-staff");
    expect(idleView.seats.find((s) => s.role === "user")).toBeUndefined();
    return { world, cosSeat };
  });
  it("drives guild/runner/bb/1 via fake bb on PATH: standing states do not re-wake", async () => {
    await bbLifecycleIdle();
  });

  it("drives guild/runner/bb/1 via fake bb on PATH: end archives and stops", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat } = await bbLifecycleIdle();
    const closePath = path.join(world.root, "close-area.json");
    writeFileSync(closePath, '{"_tag":"CloseArea","reason":"Finished."}\n');
    const closed = await runTelar(
      binPath,
      ["answer", "c-000001", closePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(closed.status, closed.stderr).toBe(0);

    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const logAfter3 = readFileSync(world.logFile, "utf8");
    expect(logAfter3).toContain("ARCHIVE id=thread-1");
    expect(logAfter3).toContain("STOP id=thread-1");
  });

  it("telar retire stays refused until the runner's bb project cleanup can run", async () => {
    const binPath = inject("telarBin");
    const { world } = await bbLifecycleIdle();
    const retire = () => runTelar(binPath, ["retire", "acme"], world.config, world.home, world.env);

    for (const listing of ["fail", "not json"]) {
      writeFileSync(world.listFile, listing, "utf8");
      const refused = await retire();
      expect(refused.status, refused.stdout).not.toBe(0);
      expect(refused.stdout + refused.stderr).toContain("project cleanup did not run");
      expect(readFileSync(world.logFile, "utf8")).not.toContain("PROJECT_DELETE");
    }

    writeFileSync(world.listFile, "[]", "utf8");
    const retired = await retire();
    expect(retired.status, retired.stdout + retired.stderr).toBe(0);
    expect(retired.stdout).toContain("RETIRED acme");
    expect(readFileSync(world.logFile, "utf8")).toContain(
      "PROJECT_DELETE args=project delete proj_fake_1",
    );
  });

  it("aborts a hung telar show inside the 2 s budget and wakes the seat with the base prompt", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "slow-telar-show", [KICKOFF], inject("checkedRoot"));
    const promptFile = path.join(world.root, "spawn-prompt.txt");
    const showLogFile = path.join(world.root, "telar-show.log");
    const hangFifo = path.join(world.root, "hang.fifo");
    const fakeBbPath = path.join(world.binDir, "bb");
    writeFileSync(
      fakeBbPath,
      readFileSync(fakeBbPath, "utf8").replace(
        "cat >/dev/null",
        `cat > ${JSON.stringify(promptFile)}`,
      ),
    );
    const slowTelarPath = path.join(world.binDir, "telar");
    writeFileSync(
      slowTelarPath,
      `#!/bin/sh
set -eu
printf 'SHOW env=%s args=%s\\n' "\${TELAR_SEAT:-}" "$*" >> ${JSON.stringify(showLogFile)}
[ -p ${JSON.stringify(hangFifo)} ] || mkfifo ${JSON.stringify(hangFifo)}
exec < ${JSON.stringify(hangFifo)}
printf 'SLOW_TELAR_SHOW_MARKER\\n'
`,
    );
    chmodSync(slowTelarPath, 0o755);

    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);

    expect(pass.status, `${pass.stdout}\n${pass.stderr}`).toBe(0);
    const showLog = readFileSync(showLogFile, "utf8");
    expect(showLog).toContain("args=show --color never --no-pager");
    expect(showLog).toContain("env=acme/s-");

    const bbLog = readFileSync(world.logFile, "utf8");
    expect(bbLog).toContain("SPAWN env=acme/");
    const spawnPrompt = readFileSync(promptFile, "utf8");
    expect(spawnPrompt).toContain("you have work.");
    expect(spawnPrompt).not.toContain("SLOW_TELAR_SHOW_MARKER");
    expect(spawnPrompt).not.toContain("you          chief-of-staff");
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);

    const status = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status.status, status.stderr).toBe(0);
    const view: unknown = JSON.parse(status.stdout);
    expect(view).toMatchObject({ format: "telar.status/2", stuck: [] });
    const cosSeat = seatOf(parseStatusView(status), "chief-of-staff");
    expect(bbLog).toContain(`SPAWN env=acme/${cosSeat}`);
  });

  it("starts a fresh host on an area whose id is 201 characters and tells its chief of staff", async () => {
    const binPath = inject("telarBin");
    const longArea = "a".repeat(201);
    const world = openingWorld(scratch, "long-area-id", [], inject("checkedRoot"));
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        areas: [{ id: longArea }],
        projects: [{ ...ACME_CONFIG.projects[0], area: longArea }],
        initialCases: [],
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
