import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Result from "effect/Result";
import { afterAll, describe, expect, inject, it } from "vitest";
import { call, declare, guild } from "../installation/installation.mjs";
import { admitGuildConfig } from "../modules/config/index.ts";
import { BRIEF_ORIGIN_DENY_REASON, guildInstallation } from "../modules/protocols/index.ts";
import {
  REBUILD_INSTALLATION_CMD,
  renderInstallationModule,
} from "../scripts/build-installation.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const INSTALL_DIR = path.join(REPO_ROOT, "installation");
// The trail's fsyncs wait behind the CI job's writeback (one host --once took 1.15 s wall
// against 0.45 s CPU). tmpfs has no writeback, as in grants-effects (guild#120).
const SCRATCH = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();
const scratch = mkdtempSync(path.join(SCRATCH, "guild-telar-host-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// One bundle for the whole file: rolldown takes hundreds of ms per render on CI.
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

interface TelarRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

// Each telar call is CPU-bound (user time equals wall time on CI), so the tests that spawn
// telar run concurrently on the runner's cores instead of one after another.
function runTelar(
  binPath: string,
  args: readonly string[],
  cwd: string,
  home: string,
  extraEnv?: Readonly<Record<string, string>>,
): Promise<TelarRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, [...args], {
      cwd,
      env: {
        PATH: "/usr/bin:/bin",
        HOME: home,
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

// A team's own configuration: one area and one project, written as plain JSON values.
const ACME_CONFIG = {
  name: "acme",
  areas: [{ id: "web" }],
  projects: [
    {
      id: "storefront",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "storefront",
          remote: "https://example.com/acme/storefront.git",
          defaultBranch: "main",
          idealPath: "storefront",
        },
      ],
      doneWhen: "the checkout flow passes its tests",
      productionReady: false,
    },
  ],
} as const;

function teamConfigSource(config: object): string {
  return `import { guild } from "../installation/installation.mjs";

export default guild.config(${JSON.stringify(config, null, 2)});
`;
}

const KICKOFF = { area: "web", title: "Getting started", question: "What should we ship first?" };

interface HostView {
  readonly seats: readonly { readonly seat: string; readonly role: string }[];
  readonly unseatedDebts: readonly { readonly case: string; readonly role: string }[];
}

function parseView(stdout: string): HostView {
  const view: unknown = JSON.parse(stdout);
  if (
    typeof view !== "object" ||
    view === null ||
    !("seats" in view) ||
    !Array.isArray(view.seats) ||
    !("unseatedDebts" in view) ||
    !Array.isArray(view.unseatedDebts)
  ) {
    throw new Error(`not a host view: ${stdout}`);
  }
  const seats = view.seats.map((s: unknown) => {
    if (typeof s !== "object" || s === null || !("seat" in s) || !("role" in s)) {
      throw new Error(`not a seat: ${JSON.stringify(s)}`);
    }
    return { seat: String(s.seat), role: String(s.role) };
  });
  const unseatedDebts = view.unseatedDebts.map((d: unknown) => {
    if (typeof d !== "object" || d === null || !("case" in d) || !("role" in d)) {
      throw new Error(`not a debt: ${JSON.stringify(d)}`);
    }
    return { case: String(d.case), role: String(d.role) };
  });
  return { seats, unseatedDebts };
}

// An outside team config next to a copy of the bundle, seated by a bb that only answers spawn.
function openingWorld(tag: string, openings: readonly object[]) {
  const root = path.join(scratch, tag);
  const config = path.join(root, "acme");
  const home = path.join(root, "home");
  mkdirSync(config, { recursive: true });
  mkdirSync(home, { recursive: true });
  cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
  const fakeBb = path.join(root, "fake-bb");
  writeFileSync(
    fakeBb,
    `#!/bin/sh
case "\${2:-}" in
  list) printf '[]\\n' ;;
  spawn) printf '{"id":"thread-1","title":"t","status":"idle","completedTurns":0}\\n' ;;
  *) exit 0 ;;
esac
`,
  );
  chmodSync(fakeBb, 0o755);
  const writeConfig = (cases: readonly object[]): void => {
    writeFileSync(
      path.join(config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }],
        initialCases: cases,
        seating: { runner: "bb", bbBin: fakeBb },
      }),
    );
  };
  writeConfig(openings);
  return { config, home, writeConfig };
}

describe("guild installation for telar host", () => {
  it("matches the generator output, compiled guildInstallation spec, and telar.lock", async () => {
    await assertInstallationFresh(INSTALL_DIR);

    const admitted = admitGuildConfig({
      format: "telar-guild.config/1",
      seating: {},
      accounts: [],
      areas: [],
      projects: [],
    });
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;

    const compiled = guildInstallation(admitted.success);
    expect(guild.config({ name: "guild" }).spec).toEqual(compiled);

    expect(declare).toMatchObject({
      type: "declare",
      v: 1,
      name: "guild",
      fills: [
        "input:guild.config-check",
        "check:guild.majority",
        "check:guild.score",
        "hook:guild.send",
      ],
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

  it("fills hook:guild.send, check:guild.majority, and check:guild.score", () => {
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
      point: "check:guild.majority",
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
      point: "check:guild.score",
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
    expect(cfg.seating?.roles?.["chief-of-staff"]).toEqual({ binding: "all" });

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

    const mainGrantCfg = guild.config({
      name: "guild",
      grants: { builderPushBranches: ["main"] },
    });
    const mainGrantAdmit = call({
      type: "call",
      id: "ia3",
      point: "install:admit",
      args: { config: mainGrantCfg },
    });
    if (mainGrantAdmit.type !== "answer") throw new Error(mainGrantAdmit.message);
    const mainProblems = mainGrantAdmit.value;
    expect(Array.isArray(mainProblems)).toBe(true);
    if (Array.isArray(mainProblems)) {
      expect(mainProblems).toHaveLength(1);
      const first: unknown = mainProblems[0];
      expect(first).toEqual({
        path: "grants.builderPushBranches[0]",
        message: 'push grant refused for protected default branch "main"',
        fix: 'Remove "main" from grants.builderPushBranches; builders push to feature branches and merges land via telar.github-merge.',
      });
    }
    expect(mainGrantCfg.spec).toMatchObject({
      roster: { grants: { builder: { git: { pushBranches: [] } } } },
    });

    const featureGrantCfg = guild.config({
      name: "guild",
      grants: { builderPushBranches: ["feat/slice"] },
    });
    expect(
      call({ type: "call", id: "ia4", point: "install:admit", args: { config: featureGrantCfg } }),
    ).toEqual({ type: "answer", id: "ia4", value: [] });
    expect(featureGrantCfg.spec).toMatchObject({
      roster: { grants: { builder: { git: { pushBranches: ["feat/slice"] } } } },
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

  it.concurrent("passes telar check on installation/ and on a separate config dir importing it", async () => {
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
    runner: "bb",
    roles: {
      builder: { provider: "acp-claude-seedtag", model: "opus" },
      lead: { provider: "acp-claude-personal2" },
      "chief-of-staff": { manual: true },
    },
  },
});
`,
    );
    const badGrantConfig = path.join(root, "bad-grant-config");
    mkdirSync(badGrantConfig, { recursive: true });
    writeFileSync(
      path.join(badGrantConfig, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "team-bad-grant",
  grants: {
    builderPushBranches: ["main"],
  },
});
`,
    );
    const acmeConfig = path.join(root, "acme-config");
    mkdirSync(acmeConfig, { recursive: true });
    writeFileSync(path.join(acmeConfig, "telar.config.ts"), teamConfigSource(ACME_CONFIG));
    const unknownKindConfig = path.join(root, "unknown-kind-config");
    mkdirSync(unknownKindConfig, { recursive: true });
    writeFileSync(
      path.join(unknownKindConfig, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        projects: [{ ...ACME_CONFIG.projects[0], kinds: ["spaceship"] }],
      }),
    );
    // The checks read separate config dirs, so they run at once.
    const [selfCheck, teamCheck, badGrantCheck, acmeCheck, unknownKindCheck] = await Promise.all([
      runTelar(binPath, ["check"], installCopy, home),
      runTelar(binPath, ["check"], teamConfig, home),
      runTelar(binPath, ["check"], badGrantConfig, home),
      runTelar(binPath, ["check"], acmeConfig, home),
      runTelar(binPath, ["check"], unknownKindConfig, home),
    ]);
    expect(acmeCheck.status, acmeCheck.stderr).toBe(0);
    expect(acmeCheck.stdout).toContain("CHECKED acme (2 scenarios, replay ok,");
    expect(unknownKindCheck.status).not.toBe(0);
    const unknownKindRefusal: unknown = JSON.parse(unknownKindCheck.stderr);
    expect(unknownKindRefusal).toMatchObject({ code: "CHECK_FAILED" });
    const unknownKindMessage =
      typeof unknownKindRefusal === "object" &&
      unknownKindRefusal !== null &&
      "message" in unknownKindRefusal
        ? unknownKindRefusal.message
        : undefined;
    expect(unknownKindMessage).toContain(
      'projects[0].kinds[0]: Unknown project kind "spaceship" (Use one of the declared project kinds: cli, docs, library, monorepo, service)',
    );
    expect(selfCheck.status, selfCheck.stderr).toBe(0);
    expect(selfCheck.stdout).toContain("CHECKED guild (2 scenarios, replay ok,");
    expect(existsSync(path.join(installCopy, "telar.lock"))).toBe(true);
    expect(teamCheck.status, teamCheck.stderr).toBe(0);
    expect(teamCheck.stdout).toContain("CHECKED team-s4 (2 scenarios, replay ok,");
    expect(existsSync(path.join(teamConfig, "telar.lock"))).toBe(true);
    expect(badGrantCheck.status).not.toBe(0);
    const refusal: unknown = JSON.parse(badGrantCheck.stderr);
    expect(refusal).toMatchObject({ code: "CHECK_FAILED" });
    if (typeof refusal === "object" && refusal !== null && "message" in refusal) {
      expect(typeof refusal.message).toBe("string");
      if (typeof refusal.message === "string") {
        expect(refusal.message).toContain("grants.builderPushBranches[0]");
        expect(refusal.message).toContain('"main"');
        expect(refusal.message).toContain("telar.github-merge");
      }
    }
  });

  it.concurrent("runs telar host --once from an empty home on installation/ with no telar apply", async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "empty-home");
    const installCopy = path.join(root, "guild");
    const home = path.join(root, "home");
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installCopy, { recursive: true });

    const hosted = await runTelar(binPath, ["host", "--once"], installCopy, home);
    expect(hosted.status, hosted.stderr).toBe(0);
    const view: unknown = JSON.parse(hosted.stdout);
    expect(view).toMatchObject({
      format: "telar.show/1",
      view: "host",
      unseatedDebts: [],
      stuckSeats: [],
      endedSeats: [],
    });
    expect(existsSync(path.join(installCopy, "telar.lock"))).toBe(true);
    expect(existsSync(path.join(home, ".config", "telar", "guild", "host.json"))).toBe(true);
    expect(existsSync(path.join(home, ".local", "share", "telar", "guild", "trail.sqlite"))).toBe(
      true,
    );
  });

  it.concurrent("reaches a seat view from one conversation with the README's commands", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("opening-walk", [KICKOFF]);
    const checked = await runTelar(binPath, ["check"], world.config, world.home);
    expect(checked.status, checked.stderr).toBe(0);

    const hosted = await runTelar(binPath, ["host", "--once"], world.config, world.home);
    expect(hosted.status, hosted.stderr).toBe(0);
    const view = parseView(hosted.stdout);
    expect(view.seats).toEqual([{ seat: "s-000001", role: "chief-of-staff" }]);

    const shown = await runTelar(binPath, ["show"], world.config, world.home, {
      TELAR_SEAT: `acme/${view.seats[0]?.seat ?? ""}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({
      view: "seat",
      seat: { id: "s-000001", role: "chief-of-staff" },
      brief: { guide: { cases: [{ case: "c-000001", protocol: "conversation" }] } },
    });
  });

  it.concurrent("opens each opening once, and a later one alone on the next run", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("opening-once", [KICKOFF]);
    const checked = await runTelar(binPath, ["check"], world.config, world.home);
    expect(checked.status, checked.stderr).toBe(0);
    const userCases = async (): Promise<readonly string[]> => {
      const hosted = await runTelar(binPath, ["host", "--once"], world.config, world.home);
      expect(hosted.status, hosted.stderr).toBe(0);
      return parseView(hosted.stdout).unseatedDebts.map((debt) => debt.case);
    };

    expect(await userCases()).toEqual(["c-000001"]);
    expect(await userCases()).toEqual(["c-000001"]);
    world.writeConfig([KICKOFF, { area: "web", title: "Roadmap", question: "What comes next?" }]);
    expect(await userCases()).toEqual(["c-000001", "c-000002"]);
  });

  it.concurrent("runs seat show and answer from an unrelated cwd via host.json configDir", async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "seat-unrelated-cwd");
    const installCopy = path.join(root, "guild");
    const home = path.join(root, "home");
    const unrelated = path.join(root, "unrelated-repo");
    mkdirSync(home, { recursive: true });
    mkdirSync(unrelated, { recursive: true });
    cpSync(INSTALL_DIR, installCopy, { recursive: true });

    const fakeBb = path.join(root, "fake-bb");
    writeFileSync(
      fakeBb,
      `#!/bin/sh
set -eu
case "\${2:-}" in
  list) printf '[]\\n' ;;
  spawn) printf '{"id":"thread-1","title":"telar guild s-000001 · chief-of-staff","status":"idle","completedTurns":0}\\n' ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(fakeBb, 0o755);

    writeFileSync(
      path.join(installCopy, "telar.config.ts"),
      `import { guild } from "./installation.mjs";

export default guild.config({
  name: "guild",
  areas: [{ id: "default" }],
  initialCases: [{ area: "default", title: "Host check", question: "Verified" }],
  seating: {
    runner: "bb",
    bbBin: ${JSON.stringify(fakeBb)},
  },
});
`,
    );
    writeFileSync(
      path.join(unrelated, "telar.config.ts"),
      'import { broken } from "./does-not-exist.mjs";\nexport default broken;\n',
    );

    const hosted = await runTelar(binPath, ["host", "--once"], installCopy, home);
    expect(hosted.status, hosted.stderr).toBe(0);
    expect(parseView(hosted.stdout).seats).toEqual([{ seat: "s-000001", role: "chief-of-staff" }]);

    const shown = await runTelar(binPath, ["show"], unrelated, home, {
      TELAR_SEAT: "guild/s-000001",
    });
    expect(shown.status, shown.stderr).toBe(0);
    const seatView: unknown = JSON.parse(shown.stdout);
    expect(seatView).toMatchObject({
      format: "telar.show/1",
      view: "seat",
      seat: { id: "s-000001", role: "chief-of-staff" },
    });

    const notePath = path.join(root, "note.json");
    writeFileSync(notePath, '{"_tag":"Note","understood":"Verified from unrelated cwd."}\n');
    const answered = await runTelar(binPath, ["answer", "c-000001", notePath], unrelated, home, {
      TELAR_SEAT: "guild/s-000001",
    });
    expect(answered.status, answered.stderr).toBe(0);
    expect(answered.stdout).toContain("ANSWER_RECORDED c-000001 s-000001");
  });
});
