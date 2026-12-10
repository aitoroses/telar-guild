import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as Result from "effect/Result";
import {
  RunnerError,
  answer,
  bound,
  cause,
  compile,
  contract,
  fakeFiles,
  fakeRead,
  fields,
  fromAnswer,
  installation,
  openChild,
  protocol,
  role as specRole,
  step,
  t,
} from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  choiceKind,
  engineeringText,
  judgmentProtocol,
  ladder,
  stdBrief,
  typedRef,
  withRungLabels,
} from "telar/std";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { call, declare, guild } from "../installation/installation.mjs";
import { admitGuildConfig } from "../modules/config/index.ts";
import { BRIEF_ORIGIN_DENY_REASON, guildInstallation } from "../modules/protocols/index.ts";
import { RECORDED_2026_12_09_PRS } from "../modules/scenarios/index.ts";
import { bbRunner } from "../modules/world/index.ts";
import {
  REBUILD_INSTALLATION_CMD,
  renderInstallationModule,
} from "../scripts/build-installation.ts";
import {
  parseStatusView,
  readTrailSeats,
  seatOfRole,
  type HostStatusView,
} from "./lib/trail-seats.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

// A test split at its checkpoints reaches each earlier part through checkpoint(). A full run times
// each part in its own test, and a later test run alone (vitest -t) runs the earlier parts first.
function checkpoint<T>(run: () => Promise<T>): () => Promise<T> {
  let ran: Promise<T> | undefined;
  return () => (ran ??= run());
}

const INSTALL_DIR = path.join(REPO_ROOT, "installation");
const HOST_SIZE_REFERENCE = {
  pr: { kind: "pull-request", id: "488", title: "Merged PR 488 of the same kind" },
  prodLines: 112,
  sameKind: "Same kind of change within existing module boundaries",
} as const;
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
  readonly home: string;
  readonly env?: Readonly<Record<string, string>>;
}

// Each telar call is CPU-bound (user time equals wall time on CI). The tests that spawn telar run
// one after another: CI's runner has two cores and rules.test.ts holds one, so concurrent tests
// would each wait on the others' calls inside their own timeout.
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
    child.on("close", (status) =>
      resolve({
        status,
        stdout,
        stderr,
        home,
        ...(extraEnv !== undefined ? { env: extraEnv } : {}),
      }),
    );
  });
}

/**
 * The refusal a telar run printed on stdout: `error: <message> (<CODE>)`, where the message may
 * span lines and the code ends its last line, before the `  try: <fix>` line.
 */
function refusalOf(run: TelarRun): { readonly message: string; readonly code: string } | undefined {
  const lines = run.stdout.split("\n");
  const start = lines.findIndex((line) => line.startsWith("error: "));
  if (start < 0) return undefined;
  const tryAt = lines.findIndex((line, i) => i > start && line.startsWith("  try: "));
  const block = lines
    .slice(start, tryAt < 0 ? undefined : tryAt)
    .join("\n")
    .trimEnd();
  const match = /^error: ([\s\S]*) \(([A-Z_]+)\)$/.exec(block);
  return match === null ? undefined : { message: match[1] ?? "", code: match[2] ?? "" };
}

function runGuideVerify(binPath: string, extraArgs: readonly string[]): Promise<TelarRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "bash",
      [
        path.join(REPO_ROOT, "scripts", "verify-guide.sh"),
        "--telar",
        binPath,
        "--installation",
        path.join(INSTALL_DIR, "installation.mjs"),
        ...extraArgs,
      ],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, TMPDIR: SCRATCH },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr, home: "" }));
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
          ci: { _tag: "NotApplicable", reason: "test fixture" },
        },
      ],
      doneWhen: "the checkout flow passes its tests",
      productionReady: false,
    },
  ],
} as const;

// One account that keeps its prompt cache for a minute, preferred by `role`. The fake bb logs
// its turns days before the host's clock, so the role's next wake after a turn compacts its thread.
const idleCompactionRouting = (role: string) => ({
  accounts: [{ id: "claude-1", provider: "acp-claude", cap: 0.9, cacheTtlMs: 60_000 }],
  routing: [{ match: { role }, prefer: { account: "claude-1" } }],
});

function teamConfigSource(config: object): string {
  return `import { guild } from "../installation/installation.mjs";

export default guild.config(${JSON.stringify(config, null, 2)});
`;
}

const KICKOFF = { area: "web", title: "Getting started", question: "What should we ship first?" };

function isJsonRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function stuckCases(
  binPath: string,
  configDir: string,
  home: string,
  env?: Readonly<Record<string, string>>,
): Promise<readonly unknown[]> {
  const res = await runTelar(binPath, ["cases", "--stuck", "--json"], configDir, home, env);
  expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
  const parsed: unknown = JSON.parse(res.stdout);
  if (isJsonRecord(parsed) && Array.isArray(parsed["rows"])) {
    return Array.from<unknown>(parsed["rows"]);
  }
  if (Array.isArray(parsed)) return Array.from<unknown>(parsed);
  throw new Error(`unexpected telar cases --stuck --json output: ${res.stdout}`);
}

function seatOf(view: HostStatusView, role: string): string {
  return seatOfRole(view.seats, role);
}

interface TellCall {
  readonly header: string;
  readonly prompt: string;
}

function tellCalls(logSlice: string): readonly TellCall[] {
  const calls: { readonly header: string; readonly lines: string[] }[] = [];
  let current: { readonly header: string; readonly lines: string[] } | undefined;
  for (const line of logSlice.split("\n")) {
    if (line.startsWith("TELL ")) {
      current = { header: line, lines: [] };
      calls.push(current);
    } else if (current !== undefined && line.startsWith("  ")) {
      current.lines.push(line.slice(2));
    } else {
      current = undefined;
    }
  }
  return calls.map(({ header, lines }) => ({ header, prompt: lines.join("\n") }));
}

// An outside team config next to a copy of the bundle, seated by a bb that only answers spawn.
// `from` is a world already checked: telar.lock pins only the imports, so a copy stays checked
// whatever openings its config lists.
function openingWorld(tag: string, openings: readonly object[], from?: string, seating?: object) {
  const root = path.join(scratch, tag);
  const config = path.join(root, "acme");
  const home = path.join(root, "home");
  const binDir = path.join(root, "bin");
  const logFile = path.join(root, "bb.log");
  const stateFile = path.join(root, "bb-state.txt");
  // What `bb thread list` prints: one other unarchived thread while absent, exit 1 on "fail",
  // else the file's contents.
  const listFile = path.join(root, "bb-list.txt");
  if (from === undefined) {
    mkdirSync(config, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
  } else {
    cpSync(from, root, { recursive: true });
  }
  mkdirSync(binDir, { recursive: true });
  writeFileSync(stateFile, "active", "utf8");
  const fakeBb = path.join(binDir, "bb");
  writeFileSync(
    fakeBb,
    `#!/bin/sh
set -eu
LOG=${JSON.stringify(logFile)}
STATE=${JSON.stringify(stateFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf 'SPAWN env=%s args=%s\\n' "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread tell")
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme s-000001","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    if [ -f ${JSON.stringify(listFile)} ]; then
      out="$(cat ${JSON.stringify(listFile)})"
      [ "$out" = fail ] && exit 1
      printf '%s\\n' "$out"
    else
      printf '[{"id":"thread-other"}]\\n'
    fi
    ;;
  "project delete")
    printf 'PROJECT_DELETE args=%s\\n' "$*" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
  );
  chmodSync(fakeBb, 0o755);
  const env = { PATH: `${binDir}:/usr/bin:/bin` };
  const writeConfig = (cases: readonly object[]): void => {
    writeFileSync(
      path.join(config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: cases,
        ...(seating !== undefined ? { seating } : {}),
      }),
    );
  };
  writeConfig(openings);
  return { root, config, home, binDir, logFile, stateFile, listFile, env, writeConfig };
}

describe("guild installation for telar host", () => {
  // Every telar call evaluates guild's bundle and admits its spec, and a host pass does both
  // once per phase, so the outside-config tests share one check instead of each running one.
  let checkedRoot = "";
  beforeAll(async () => {
    const world = openingWorld("checked", [KICKOFF]);
    const updated = await runTelar(inject("telarBin"), ["update"], world.config, world.home);
    expect(updated.status, updated.stderr).toBe(0);
    const checked = await runTelar(inject("telarBin"), ["check"], world.config, world.home);
    expect(checked.status, checked.stderr).toBe(0);
    expect(checked.stdout).toContain("CHECKED acme (2 scenarios, replay ok,");
    checkedRoot = world.root;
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

    expect(declare).toMatchObject({
      type: "declare",
      v: 1,
      name: "guild",
      capabilities: ["process", "network", "read", "files"],
      fills: [
        "input:guild.config-check",
        "hook:guild.send",
        "runner:wake",
        "runner:poll",
        "runner:end",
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
    const world = openingWorld("opening-walk", [KICKOFF], checkedRoot);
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
    expect(view.seats).toEqual([
      { seat: "s-000001", role: "chief-of-staff" },
      { seat: "s-000002", role: "user" },
    ]);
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
    const world = openingWorld("opening-once", [KICKOFF], checkedRoot);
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
          TELAR_SEAT: "acme/s-000002",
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
    const world = openingWorld("bb-runner-lifecycle", [KICKOFF], checkedRoot, seating);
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
    expect(logAfter1).toContain("SPAWN env=acme/s-000004");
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
    const userSeat = seatOf(idleView, "user");
    return { world, userSeat };
  });
  it("drives guild/runner/bb/1 via fake bb on PATH: standing states do not re-wake", async () => {
    await bbLifecycleIdle();
  });

  it("drives guild/runner/bb/1 via fake bb on PATH: end archives and stops", async () => {
    const binPath = inject("telarBin");
    const { world, userSeat } = await bbLifecycleIdle();
    const closePath = path.join(world.root, "close-area.json");
    writeFileSync(closePath, '{"_tag":"CloseArea","reason":"Finished."}\n');
    const closed = await runTelar(
      binPath,
      ["answer", "c-000001", closePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${userSeat}` },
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

  it("aborts a 10 s slow telar show inside the 2 s budget and wakes the seat with the base prompt", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("slow-telar-show", [KICKOFF], checkedRoot);
    const promptFile = path.join(world.root, "spawn-prompt.txt");
    const showLogFile = path.join(world.root, "telar-show.log");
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
exec ${JSON.stringify(process.execPath)} -e "setTimeout(() => { process.stdout.write('SLOW_TELAR_SHOW_MARKER\\\\n'); }, 10_000);"
`,
    );
    chmodSync(slowTelarPath, 0o755);

    const startedAt = Date.now();
    const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    const elapsedMs = Date.now() - startedAt;

    expect(pass.status, `${pass.stdout}\n${pass.stderr}`).toBe(0);
    expect(elapsedMs).toBeGreaterThanOrEqual(1_800);
    expect(elapsedMs).toBeLessThan(6_000);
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
    const world = openingWorld("long-area-id", [], checkedRoot);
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

  const defaultSeatingDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Ship checkout",
      doneWhen: "Checkout tests pass",
      subtraction: "Remove legacy cart helper.",
    };
    const world = openingWorld("default-seating-escalation", [outcome], checkedRoot);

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
    expect(view1.unseatedDebts).toEqual([]);
    const cosSeat = seatOf(view1, "chief-of-staff");
    const archSeat = seatOf(view1, "architect");
    const userSeat = seatOf(view1, "user");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    expect(logAfter1).toContain(`SPAWN env=acme/${cosSeat}`);
    expect(logAfter1).not.toContain(`env=acme/${userSeat}`);

    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Implement checkout flow",
        removes: "Legacy cart helper",
        plan: [{ title: "Add checkout handler", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);
    return { world, cosSeat, userSeat };
  });
  it("spawns the chief of staff but not the user and records the architect's design under guild's default seating", async () => {
    await defaultSeatingDesigned();
  });

  it("binds and wakes chief-of-staff on an escalation under guild's default seating", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, userSeat } = await defaultSeatingDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const view2 = parseStatusView(status2);
    expect(view2.unseatedDebts).toEqual([]);
    const leadSeat = seatOf(view2, "lead");

    const escalatePath = path.join(world.root, "escalate.json");
    writeFileSync(
      escalatePath,
      JSON.stringify({
        _tag: "LeadEscalation",
        title: "Drop legacy cart?",
        doneWhen: "Chief of staff answers",
        area: "web",
        question: "Should we drop the legacy cart before checkout ships?",
      }),
    );
    const escalated = await runTelar(
      binPath,
      ["answer", "c-000002", escalatePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${leadSeat}` },
    );
    expect(escalated.status, escalated.stderr).toBe(0);

    const logBefore3 = readFileSync(world.logFile, "utf8");
    writeFileSync(world.stateFile, "idle", "utf8");
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const view3 = parseStatusView(status3);
    expect(view3.unseatedDebts).toEqual([]);
    expect(view3.seats.filter((s) => s.role === "chief-of-staff")).toEqual([
      { seat: cosSeat, role: "chief-of-staff" },
    ]);

    const logAfter3 = readFileSync(world.logFile, "utf8");
    const pass3Log = logAfter3.slice(logBefore3.length);
    const cosTells = tellCalls(pass3Log).filter(
      (c) => c.header === `TELL env=acme/${cosSeat} id=thread-1`,
    );
    expect(cosTells, pass3Log).toHaveLength(1);
    expect(cosTells[0]?.prompt).toContain(
      "- chief-of-staff owes `talking-answer` on case c-000003",
    );
    expect(logAfter3).not.toContain(`env=acme/${userSeat}`);

    const shown = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${cosSeat}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    expect(JSON.parse(shown.stdout)).toMatchObject({
      format: "telar.show/2",
      seat: { id: cosSeat, role: "chief-of-staff" },
      debts: [{ case: "c-000003", protocol: "escalation" }],
    });

    const replyPath = path.join(world.root, "reply.json");
    writeFileSync(
      replyPath,
      JSON.stringify({
        _tag: "Reply",
        summary: "Drop legacy cart",
        understood: "Drop the legacy cart as part of this outcome.",
      }),
    );
    const replied = await runTelar(
      binPath,
      ["answer", "c-000003", replyPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(replied.status, replied.stderr).toBe(0);
    expect(replied.stdout).toContain(`ANSWER_RECORDED c-000003 ${cosSeat}`);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const provingDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Ship checkout",
      doneWhen: "Checkout tests pass",
      subtraction: "Remove legacy cart helper.",
    };
    const originDir = path.join(scratch, "proving-lead-quiet-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: originDir, env: gitEnv });
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
      cwd: originDir,
      env: gitEnv,
    });
    const world = openingWorld("proving-lead-quiet", [outcome], checkedRoot);
    const project = ACME_CONFIG.projects[0];
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        projects: [
          {
            ...project,
            repos: [{ ...project.repos[0], remote: originDir }],
            overrides: { readers: "full" },
          },
        ],
        initialCases: [outcome],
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
    const archSeat = seatOf(parseStatusView(status1), "architect");

    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add a typed checkout boundary",
        removes: "Legacy cart helper",
        plan: [{ title: "Add checkout boundary", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "new-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);
    return world;
  });
  it("records the architect's new-shape design on an outcome with full readers", async () => {
    await provingDesigned();
  });

  const provingAfterGo = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = await provingDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const leadSeat = seatOf(parseStatusView(status2), "lead");

    const goPath = path.join(world.root, "go.json");
    writeFileSync(goPath, '{"_tag":"Go","decisions":[]}\n');
    const went = await runTelar(binPath, ["answer", "c-000002", goPath], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(went.status, went.stderr).toBe(0);
    const shown = await runTelar(binPath, ["show", "--json", "--full"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    const provingCase: unknown = expect.arrayContaining([
      expect.objectContaining({ case: "c-000002", state: "proving" }),
    ]);
    expect(JSON.parse(shown.stdout)).toMatchObject({ cases: provingCase });
    return { world, leadSeat };
  });
  it("moves a new-shape outcome to proving on the lead's Go", async () => {
    await provingAfterGo();
  });

  it("sends the lead no TELL while an outcome is in proving", async () => {
    const binPath = inject("telarBin");
    const { world, leadSeat } = await provingAfterGo();
    writeFileSync(world.stateFile, "idle", "utf8");
    const logBefore = readFileSync(world.logFile, "utf8");
    for (const _ of [1, 2]) {
      const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(pass.status, pass.stderr).toBe(0);
    }
    const passLog = readFileSync(world.logFile, "utf8").slice(logBefore.length);
    const leadTells = tellCalls(passLog).filter((c) =>
      c.header.startsWith(`TELL env=acme/${leadSeat} `),
    );
    expect(leadTells, passLog).toEqual([]);
  });

  const guideInit = checkpoint(async () => {
    const work = path.join(scratch, "guide-phases");
    const ok = await runGuideVerify(inject("telarBin"), ["--phase", "init", "--work", work]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(`verify-guide: steps 1-3 verified in ${work}\n`);
    return work;
  });
  it("verifies steps 1-3 of configure-your-team.md under env -i", async () => {
    await guideInit();
  });

  const guideHost = checkpoint(async () => {
    const work = await guideInit();
    const ok = await runGuideVerify(inject("telarBin"), ["--phase", "host", "--work", work]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(`verify-guide: step 4 verified in ${work}\n`);
    return work;
  });
  it("verifies step 4 of configure-your-team.md under env -i", async () => {
    await guideHost();
  });

  it("verifies README and configure-your-team.md under env -i", async () => {
    const work = await guideHost();
    const ok = await runGuideVerify(inject("telarBin"), ["--phase", "outputs", "--work", work]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toContain("configure-your-team.md verified under env -i");
  });

  const upgradeSetup = checkpoint(async () => {
    const upgradeFrom = path.join(INSTALL_DIR, "installation.mjs");
    const work = path.join(scratch, "upgrade-phases");
    const ok = await runGuideVerify(inject("telarBin"), [
      "--upgrade-from",
      upgradeFrom,
      "--phase",
      "upgrade-setup",
      "--work",
      work,
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(
      `verify-guide: step 7 upgrade setup from ${upgradeFrom} saved in ${work}\n`,
    );
    return { upgradeFrom, work };
  });
  it("saves the pre-upgrade home under env -i with --phase upgrade-setup", async () => {
    await upgradeSetup();
  });

  const upgradeAdopt = checkpoint(async () => {
    const { upgradeFrom, work } = await upgradeSetup();
    const ok = await runGuideVerify(inject("telarBin"), [
      "--upgrade-from",
      upgradeFrom,
      "--phase",
      "upgrade-adopt",
      "--work",
      work,
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(
      `verify-guide: step 7 upgrade adopt from ${upgradeFrom} saved in ${work}\n`,
    );
    return { upgradeFrom, work };
  });
  it("verifies auto-adopt after a config change under env -i with --phase upgrade-adopt", async () => {
    await upgradeAdopt();
  });

  it("verifies post-upgrade cases, child adoption, and replay under env -i with --phase upgrade-verify", async () => {
    const { upgradeFrom, work } = await upgradeAdopt();
    const ok = await runGuideVerify(inject("telarBin"), [
      "--upgrade-from",
      upgradeFrom,
      "--phase",
      "upgrade-verify",
      "--work",
      work,
    ]);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stdout).toBe(
      `verify-guide: step 7 upgrade from ${upgradeFrom} verified under env -i\n`,
    );
  });

  it("refuses verify-guide.sh --phase upgrade-setup without --upgrade-from and --work", async () => {
    const refused = await runGuideVerify(inject("telarBin"), ["--phase", "upgrade-setup"]);
    expect(refused.status).toBe(2);
    expect(refused.stderr).toBe(
      "verify-guide: --phase upgrade-setup requires --upgrade-from and --work\n",
    );
  });

  it("fails verify-guide.sh when README or configure-your-team.md drifts", async () => {
    const binPath = inject("telarBin");
    const driftDir = path.join(scratch, "guide-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );
    const readmeSource = readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");

    const staleReadme = path.join(driftDir, "README.md");
    writeFileSync(staleReadme, readmeSource.replace(/@v\d+\.\d+\.\d+/, "@v0.0.0"));
    const readmeDrift = await runGuideVerify(binPath, ["--readme", staleReadme]);
    expect(readmeDrift.status).not.toBe(0);
    expect(readmeDrift.stderr).toContain("release-please block must contain");

    const staleGuideImport = path.join(driftDir, "stale-import.md");
    writeFileSync(staleGuideImport, guideSource.replace(/@v\d+\.\d+\.\d+/, "@v0.0.0"));
    const guideImportDrift = await runGuideVerify(binPath, ["--guide", staleGuideImport]);
    expect(guideImportDrift.status).not.toBe(0);
    expect(guideImportDrift.stderr).toContain("release-please block must contain");

    const unseatedCosGuide = path.join(driftDir, "unseated-cos.md");
    writeFileSync(
      unseatedCosGuide,
      guideSource.replace('      "chief-of-staff": { manual: true },\n', ""),
    );
    const hostDrift = await runGuideVerify(binPath, ["--guide", unseatedCosGuide]);
    expect(hostDrift.status).not.toBe(0);
    expect(hostDrift.stderr).toContain("RUNNER_NOT_FOUND");
  });

  it("fails verify-guide.sh when status output drifts from configure-your-team.md", async () => {
    const binPath = inject("telarBin");
    const driftDir = path.join(scratch, "guide-output-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );

    const staleStatusGuide = path.join(driftDir, "stale-status.md");
    writeFileSync(
      staleStatusGuide,
      guideSource.replace('"roles": ["chief-of-staff"]', '"roles": ["topic"]'),
    );
    const statusDrift = await runGuideVerify(binPath, [
      "--phase",
      "outputs",
      "--work",
      await guideHost(),
      "--guide",
      staleStatusGuide,
    ]);
    expect(statusDrift.status).not.toBe(0);
    expect(statusDrift.stderr).toContain("step 5 telar status output drifted");
  });

  it("fails verify-guide.sh when replay output drifts from configure-your-team.md", async () => {
    const binPath = inject("telarBin");
    const driftDir = path.join(scratch, "guide-output-drift");
    mkdirSync(driftDir, { recursive: true });
    const guideSource = readFileSync(
      path.join(REPO_ROOT, "docs", "how-to", "configure-your-team.md"),
      "utf8",
    );

    const staleReplayGuide = path.join(driftDir, "stale-replay.md");
    writeFileSync(
      staleReplayGuide,
      guideSource.replace("1 cases, 11 entries", "2 cases, 11 entries"),
    );
    const replayDrift = await runGuideVerify(binPath, [
      "--phase",
      "outputs",
      "--work",
      await guideHost(),
      "--guide",
      staleReplayGuide,
    ]);
    expect(replayDrift.status).not.toBe(0);
    expect(replayDrift.stderr).toContain("step 5 telar replay output drifted");
  });

  it("prepares per-seat git worktrees and roots/home via real telar host and keeps the worktree when its thread is lost", async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "worktree-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld("host-seat-worktrees", [], checkedRoot);
    const outcome = {
      project: "storefront",
      title: "Ship worktree proof",
      doneWhen: "Seat runs in its own worktree",
      subtraction: "Remove shared clone usage.",
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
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
    const archSeat = seatOf(view1, "architect");
    const cosSeat = seatOf(view1, "chief-of-staff");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const archWorktree = path.join(stateRoots, "workspaces", archSeat, "storefront");
    const homeRoot = path.join(stateRoots, "home");

    const spawnLog = readFileSync(world.logFile, "utf8");
    expect(spawnLog).toContain(`SPAWN env=acme/${archSeat}`);
    expect(spawnLog).toContain(`--environment ${archWorktree}`);
    expect(spawnLog).toContain(`SPAWN env=acme/${cosSeat}`);
    expect(spawnLog).toContain(`--environment ${homeRoot}`);
    expect(existsSync(archWorktree)).toBe(true);
    expect(git(archWorktree, "rev-parse", "--abbrev-ref", "HEAD")).toBe(`seat/acme/${archSeat}`);

    writeFileSync(
      path.join(world.binDir, "bb"),
      readFileSync(path.join(world.binDir, "bb"), "utf8").replace(
        '"archivedAt":null',
        '"archivedAt":1796042075000',
      ),
    );
    // A thread lost under the architect, who still owes the design, is not an end: the worktree
    // survives for the next thread.
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    expect(pass2.stderr).toContain(`seat ${archSeat}: its thread ended under it; waking a new one`);
    expect(existsSync(archWorktree)).toBe(true);
    expect(existsSync(homeRoot)).toBe(true);
  });

  const droppedProjectDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "dropped-project-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld("host-seat-end-dropped-project", [], checkedRoot);
    const seating = {
      runner: "guild/runner/bb/1",
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        architect: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        user: { manual: true },
      },
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Ship worktree proof",
            doneWhen: "Seat closes after project drop",
            subtraction: "Remove stale config.",
          },
        ],
        seating,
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
    const archSeat = seatOf(view1, "architect");

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Short design",
      removes: "Legacy helper",
      plan: [{ title: "Step 1", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, seating, answerJson };
  });
  it("records the architect's design on a project outcome before its project is dropped", async () => {
    await droppedProjectDesigned();
  });

  const droppedProjectWent = checkpoint(async () => {
    const binPath = inject("telarBin");
    const designed = await droppedProjectDesigned();
    const { world, answerJson } = designed;
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const leadSeat = seatOf(parseStatusView(status2), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    return designed;
  });
  it("records the lead's Go on a project outcome before its project is dropped", async () => {
    await droppedProjectWent();
  });

  const droppedProject = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, seating, answerJson } = await droppedProjectWent();
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const builderSeat = seatOf(parseStatusView(status3), "builder");
    await answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: "abc1234",
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    return { world, seating, answerJson };
  });
  it("walks a project outcome to Built before its project is dropped", async () => {
    await droppedProject();
  });

  const droppedProjectReviewed = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, seating, answerJson } = await droppedProject();
    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    const status4 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status4.status, status4.stderr).toBe(0);
    const reviewerSeat = seatOf(parseStatusView(status4), "reviewer");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const reviewerWorktree = path.join(stateRoots, "workspaces", reviewerSeat, "storefront");
    expect(existsSync(reviewerWorktree)).toBe(true);

    await answerJson("c-000003", reviewerSeat, "ready", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });
    return { world, seating, reviewerSeat, reviewerWorktree };
  });
  it("seats the reviewer in its project worktree and records its Ready", async () => {
    await droppedProjectReviewed();
  });

  const droppedProjectAdopted = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, seating, reviewerSeat, reviewerWorktree } = await droppedProjectReviewed();
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }],
        projects: [],
        initialCases: [],
        seating,
      }),
    );
    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, checked.stderr).toBe(0);
    expect(checked.stdout).toMatch(/^rules [0-9a-f]+ -> [0-9a-f]+$/m);
    expect(checked.stdout).toContain("open cases:");
    return { world, reviewerSeat, reviewerWorktree };
  });
  it("adopts rules that drop a project with open cases through telar check", async () => {
    await droppedProjectAdopted();
  });

  it("closes a project seat on end after adopting rules that drop its project", async () => {
    const binPath = inject("telarBin");
    const { world, reviewerSeat, reviewerWorktree } = await droppedProjectAdopted();
    const pass5 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass5.status, pass5.stderr).toBe(0);
    const pass6 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass6.status, pass6.stderr).toBe(0);

    const statusFinal = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusFinal.status, statusFinal.stderr).toBe(0);
    const finalJson: unknown = JSON.parse(statusFinal.stdout);
    expect(finalJson).toMatchObject({
      format: "telar.status/2",
      instances: [{ host: "paused" }],
      stuck: [],
    });
    const finalInst: unknown =
      isJsonRecord(finalJson) && Array.isArray(finalJson["instances"])
        ? finalJson["instances"][0]
        : undefined;
    expect(isJsonRecord(finalInst) && typeof finalInst["lastPassAt"] === "number").toBe(true);
    const viewFinal = parseStatusView(statusFinal);
    expect(viewFinal.endedSeats).toEqual([]);
    expect(viewFinal.seats.some((s) => s.seat === reviewerSeat)).toBe(false);
    expect(viewFinal.closedSeats).toContainEqual({ seat: reviewerSeat, role: "reviewer" });
    const archives = readFileSync(world.logFile, "utf8")
      .split("\n")
      .filter((line) => line.startsWith("ARCHIVE "));
    expect(archives).toEqual(["ARCHIVE id=thread-1"]);
    expect(existsSync(reviewerWorktree)).toBe(true);
  });

  const persistentStart = checkpoint(async () => {
    const binPath = inject("telarBin");
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    const makeOrigin = (name: string): string => {
      const dir = path.join(scratch, `persistent-arch-origin-${name}`);
      mkdirSync(dir, { recursive: true });
      git(dir, "init", "-q", "-b", "main");
      git(dir, "commit", "-q", "--allow-empty", "-m", "initial");
      return dir;
    };
    const storefrontOrigin = makeOrigin("storefront");
    const billingOrigin = makeOrigin("billing");

    const world = openingWorld("persistent-project-architect", [], checkedRoot);
    const seqFile = path.join(world.root, "thread-seq.txt");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    tid="thread-$n"
    printf 'SPAWN id=%s env=%s args=%s\\n' "$tid" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$tid"
    ;;
  "thread tell")
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    const writeTwoProjectConfig = (cases: readonly object[]): void => {
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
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
                  remote: storefrontOrigin,
                  defaultBranch: "main",
                  idealPath: "storefront",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "storefront tests pass",
              productionReady: false,
            },
            {
              id: "billing",
              area: "web",
              kinds: ["service"],
              repos: [
                {
                  id: "billing",
                  remote: billingOrigin,
                  defaultBranch: "main",
                  idealPath: "billing",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "billing tests pass",
              productionReady: false,
            },
          ],
          initialCases: cases,
          seating: {
            runner: "guild/runner/bb/1",
            roles: {
              area: { manual: true },
              builder: { manual: true },
              reviewer: { manual: true },
              user: { manual: true },
            },
          },
        }),
      );
    };

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

    const outcome1 = {
      project: "storefront",
      title: "First storefront outcome",
      doneWhen: "First outcome ships",
      subtraction: "Remove first legacy helper.",
    };
    const outcome2 = {
      project: "storefront",
      title: "Second storefront outcome",
      doneWhen: "Second outcome ships",
      subtraction: "Remove second legacy helper.",
    };
    const outcome3 = {
      project: "billing",
      title: "First billing outcome",
      doneWhen: "Billing outcome ships",
      subtraction: "Remove legacy invoice helper.",
    };

    writeTwoProjectConfig([outcome1]);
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
    const storefrontArch = seatOf(view1, "architect");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawnLines1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    const cosSpawn = spawnLines1.find((l) => l.includes(`env=acme/${cosSeat} `));
    const sfArchSpawn = spawnLines1.find((l) => l.includes(`env=acme/${storefrontArch} `));
    expect(cosSpawn, logAfter1).toBeDefined();
    expect(sfArchSpawn, logAfter1).toBeDefined();
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    const sfArchThread = /id=(thread-\d+)/.exec(sfArchSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();
    expect(sfArchThread).toBeDefined();

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const sfWorktree = path.join(stateRoots, "workspaces", storefrontArch, "storefront");
    expect(sfArchSpawn).toContain("--title architect · storefront --parent-notifications");
    expect(sfArchSpawn).toContain(`--environment ${sfWorktree}`);
    expect(sfArchSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(existsSync(sfWorktree)).toBe(true);
    return {
      world,
      answerJson,
      writeTwoProjectConfig,
      outcome1,
      outcome2,
      outcome3,
      stateRoots,
      cosThread,
      storefrontArch,
      sfArchThread,
      sfWorktree,
    };
  });
  it("spawns the chief of staff and one storefront architect worktree for a first project outcome", async () => {
    await persistentStart();
  });

  const persistentBuilt = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, stateRoots, storefrontArch } = await persistentStart();
    const designPayload = {
      _tag: "Design",
      decisions: [],
      summary: "Implement requested change",
      removes: "Legacy helper",
      plan: [{ title: "Add handler", estLines: 15 }],
      estimatedLines: 15,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    };
    const designPath = path.join(world.root, "design.json");
    writeFileSync(designPath, JSON.stringify(designPayload));
    await answerJson("c-000002", storefrontArch, "design-o1", designPayload);

    const passLead = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passLead.status, passLead.stderr).toBe(0);
    const statusLead = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusLead.status, statusLead.stderr).toBe(0);
    const storefrontLead = seatOf(parseStatusView(statusLead), "lead");
    const logAfterLead = readFileSync(world.logFile, "utf8");
    const sfLeadSpawn = logAfterLead
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${storefrontLead} `));
    expect(sfLeadSpawn, logAfterLead).toBeDefined();
    const sfLeadThread = /id=(thread-\d+)/.exec(sfLeadSpawn ?? "")?.[1];
    expect(sfLeadThread).toBeDefined();
    const sfLeadWorktree = path.join(stateRoots, "workspaces", storefrontLead, "storefront");
    expect(existsSync(sfLeadWorktree)).toBe(true);

    await answerJson("c-000002", storefrontLead, "go-o1", { _tag: "Go", decisions: [] });

    const passBuilder = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passBuilder.status, passBuilder.stderr).toBe(0);
    const statusBuilder = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusBuilder.status, statusBuilder.stderr).toBe(0);
    const builderSeat = seatOf(parseStatusView(statusBuilder), "builder");
    await answerJson("c-000002", builderSeat, "built-o1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: "abc1234",
      prodChangedLines: 15,
      totalChangedLines: 15,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    return { designPayload, designPath, storefrontLead, sfLeadThread, sfLeadWorktree };
  });
  it("spawns the storefront lead in its own worktree and walks the first outcome to Built", async () => {
    await persistentBuilt();
  });

  const persistentMerged = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, storefrontArch, sfWorktree } = await persistentStart();
    const { designPayload, designPath, storefrontLead, sfLeadThread, sfLeadWorktree } =
      await persistentBuilt();
    const passReviewer = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passReviewer.status, passReviewer.stderr).toBe(0);
    const statusReviewer = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusReviewer.status, statusReviewer.stderr).toBe(0);
    const reviewerSeat = seatOf(parseStatusView(statusReviewer), "reviewer");
    await answerJson("c-000003", reviewerSeat, "ready-o1", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });

    await answerJson("c-000002", storefrontLead, "accept-o1", { _tag: "Accept", decisions: [] });
    await answerJson("c-000002", storefrontLead, "merge-o1", { _tag: "Merge", decisions: [] });

    writeFileSync(world.stateFile, "idle", "utf8");
    const passGap = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passGap.status, passGap.stderr).toBe(0);
    const statusGap = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusGap.status, statusGap.stderr).toBe(0);
    const gapJson: unknown = JSON.parse(statusGap.stdout);
    expect(gapJson).toMatchObject({ format: "telar.status/2" });
    const viewGap = parseStatusView(statusGap);
    expect(viewGap.endedSeats).toEqual([]);
    expect(viewGap.closedSeats).toContainEqual({ seat: reviewerSeat, role: "reviewer" });
    expect(viewGap.seats.some((s) => s.seat === storefrontArch && s.role === "architect")).toBe(
      true,
    );
    expect(viewGap.seats.some((s) => s.seat === storefrontLead && s.role === "lead")).toBe(true);
    expect(existsSync(sfWorktree)).toBe(true);
    expect(existsSync(sfLeadWorktree)).toBe(true);
    const logAfterGap = readFileSync(world.logFile, "utf8");
    expect(
      logAfterGap.split("\n").filter((l) => l.startsWith("ARCHIVE ") || l.startsWith("STOP ")),
    ).toEqual([]);
    return { designPayload, designPath, storefrontLead, sfLeadThread, logAfterGap };
  });
  it("keeps the storefront architect and lead seats and worktrees after the first outcome merges", async () => {
    await persistentMerged();
  });

  const billingArchitect = checkpoint(async () => {
    const binPath = inject("telarBin");
    const {
      world,
      answerJson,
      writeTwoProjectConfig,
      outcome1,
      outcome2,
      outcome3,
      stateRoots,
      cosThread,
      storefrontArch,
      sfArchThread,
    } = await persistentStart();
    const { designPayload, storefrontLead, sfLeadThread, logAfterGap } = await persistentMerged();
    writeTwoProjectConfig([outcome1, outcome2, outcome3]);
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const view2 = parseStatusView(status2);
    const archSeats = view2.seats.filter((s) => s.role === "architect");
    expect(archSeats).toHaveLength(2);
    const billingArch = archSeats.find((s) => s.seat !== storefrontArch)?.seat;
    expect(billingArch).toBeDefined();

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const pass2Log = logAfter2.slice(logAfterGap.length);
    const spawnLines2 = pass2Log.split("\n").filter((l) => l.startsWith("SPAWN "));
    expect(spawnLines2).toHaveLength(1);
    const billingWorktree = path.join(stateRoots, "workspaces", billingArch ?? "", "billing");
    expect(spawnLines2[0]).toContain(`env=acme/${billingArch} `);
    expect(spawnLines2[0]).toContain("--title architect · billing --parent-notifications");
    expect(spawnLines2[0]).toContain(`--environment ${billingWorktree}`);
    expect(spawnLines2[0]).toContain(`--parent-thread ${cosThread}`);
    expect(existsSync(billingWorktree)).toBe(true);

    const sfArchTells = tellCalls(pass2Log).filter(
      (c) => c.header === `TELL env=acme/${storefrontArch} id=${sfArchThread}`,
    );
    expect(sfArchTells, pass2Log).toHaveLength(1);
    expect(sfArchTells[0]?.prompt).toContain("- architect owes `outcome-design` on case c-000004");

    await answerJson("c-000004", storefrontArch, "design-o2", designPayload);

    const passLead2 = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(passLead2.status, passLead2.stderr).toBe(0);
    const statusLead2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(statusLead2.status, statusLead2.stderr).toBe(0);
    expect(parseStatusView(statusLead2).seats.filter((s) => s.role === "lead")).toEqual([
      { seat: storefrontLead, role: "lead" },
    ]);
    const logAfterLead2 = readFileSync(world.logFile, "utf8");
    const lead2Slice = logAfterLead2.slice(logAfter2.length);
    expect(lead2Slice.split("\n").filter((l) => l.startsWith("SPAWN "))).toEqual([]);
    const sfLeadTells = tellCalls(lead2Slice).filter(
      (c) => c.header === `TELL env=acme/${storefrontLead} id=${sfLeadThread}`,
    );
    expect(sfLeadTells, lead2Slice).toHaveLength(1);
    expect(sfLeadTells[0]?.prompt).toContain("- lead owes `outcome-lead-answer` on case c-000004");
    await answerJson("c-000004", storefrontLead, "go-o2", { _tag: "Go", decisions: [] });
    return billingArch;
  });
  it("reuses the storefront architect and lead for a second outcome and spawns one billing architect", async () => {
    await billingArchitect();
  });

  it("refuses the storefront architect on the billing outcome and replays the two-project trail", async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, storefrontArch } = await persistentStart();
    const { designPayload, designPath } = await persistentMerged();
    const billingArch = await billingArchitect();
    const crossProjectRefused = await runTelar(
      binPath,
      ["answer", "c-000005", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${storefrontArch}` },
    );
    expect(crossProjectRefused.status).not.toBe(0);
    expect(refusalOf(crossProjectRefused)).toEqual({
      message: `seat ${storefrontArch} has no open debt on case c-000005`,
      code: "DEBT_NOT_OPEN",
    });

    await answerJson("c-000005", billingArch ?? "", "design-o3", designPayload);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const preV050Open = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "upgrade-refuse-open-judgment");
    const configDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const oldReviewer = withRungLabels(specRole("reviewer", { view: "blind" }), ["cheap"]);
    const oldArchitect = withRungLabels(specRole("architect", { view: "all" }), ["strong"]);
    const oldLadder = ladder([{ role: oldReviewer, label: "cheap", threshold: 0.9 }], {
      role: oldArchitect,
      label: "strong",
    });
    const oldClarity = judgmentProtocol({
      question: "clarity",
      questionVersion: "clarity/1",
      input: stdBrief,
      rationale: engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen"),
      kind: choiceKind({
        options: ["yes", "missing"],
        evidenceRequired: false,
        typedRef,
        annotated: true,
      }),
      ...oldLadder,
    });
    const oldSpec = compile(
      installation({
        name: "guild",
        roles: [oldReviewer, oldArchitect],
        classes: [],
        root: oldClarity.protocol,
        protocols: [oldClarity.protocol],
        hooks: { send: "guild.send" },
        roster: {
          seating: {},
          caps: {},
          bindings: {
            reviewer: { by: "case" },
            architect: { by: "case" },
          },
          grants: {},
        },
      }),
    );

    const oldBundlePath = path.join(root, "old-installation.mjs");
    writeFileSync(
      oldBundlePath,
      `export const spec = ${JSON.stringify(oldSpec)};
export const declare = {
  type: "declare",
  v: 1,
  name: "guild",
  capabilities: [],
  opens: [],
  fills: ["hook:guild.send"],
  wraps: [],
};
export function call(frame) {
  if (frame.point === "install:spec") return { type: "answer", id: frame.id, value: spec };
  if (frame.point === "install:views") return { type: "answer", id: frame.id, value: { views: [], problems: [], sqls: {} } };
  if (frame.point === "hook:guild.send") return { type: "answer", id: frame.id, value: { allow: true } };
  return { type: "answer", id: frame.id, value: [] };
}
export const guild = { name: "guild", declare, call };
`,
      "utf8",
    );

    const oldConfigSource = `import { spec } from "../old-installation.mjs";

export default {
  name: "acme",
  spec,
  seating: {
    roles: {
      reviewer: { manual: true },
      architect: { manual: true },
    },
  },
  initialCases: [
    {
      kind: "open",
      protocol: "clarity",
      scope: "pre-v050-clarity",
      data: {
        question: "clarity",
        questionVersion: "clarity/1",
        outcomes: ["yes", "missing"],
        input: {
          headline: "Approve rollout change",
          context: "Two suites target the old path while the new path is green.",
          ask: "Approve switching now or wait one cycle?",
          options: [
            { id: "switch-now", label: "Switch now", consequence: "Drops old path immediately." },
            { id: "wait", label: "Wait one cycle", consequence: "Keeps old path for one more release." },
          ],
          recommendation: { optionId: "switch-now", reason: "Zero traffic on the old path." },
          evidence: [],
          urgency: "normal",
        },
        subject: "pre-v050-ask",
      },
    },
  ],
};
`;
    const newConfigSource = teamConfigSource({
      ...ACME_CONFIG,
      initialCases: [KICKOFF],
      seating: {
        roles: {
          area: { manual: true },
          user: { manual: true },
          "chief-of-staff": { manual: true },
        },
      },
    });

    const configPath = path.join(configDir, "telar.config.ts");
    writeFileSync(configPath, oldConfigSource, "utf8");
    const upd1 = await runTelar(binPath, ["update"], configDir, home);
    expect(upd1.status, upd1.stderr).toBe(0);
    const oldCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(oldCheck.status, oldCheck.stderr).toBe(0);
    const oldCasesHash = /cases ([0-9a-f]+)\)/.exec(oldCheck.stdout)?.[1];
    expect(oldCasesHash).toBeDefined();

    const oldPass1 = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(oldPass1.status, oldPass1.stderr).toBe(0);
    const status1 = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(status1.status, status1.stderr).toBe(0);
    const cheapSeat = seatOf(parseStatusView(status1), "reviewer");

    const cheapAnswerPath = path.join(root, "cheap-answer.json");
    writeFileSync(
      cheapAnswerPath,
      JSON.stringify({
        option: "yes",
        probability: 0.5,
        rationale: "Low confidence; escalate to strong architect rung.",
        cost: 0.001,
      }),
    );
    const cheapAnswered = await runTelar(
      binPath,
      ["answer", "c-000001", cheapAnswerPath],
      configDir,
      home,
      { TELAR_SEAT: `acme/${cheapSeat}` },
    );
    expect(cheapAnswered.status, cheapAnswered.stderr).toBe(0);

    const replayBeforeUpgrade = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayBeforeUpgrade.status, replayBeforeUpgrade.stderr).toBe(0);
    expect(replayBeforeUpgrade.stdout).toContain("REPLAY_OK acme");
    return {
      root,
      configDir,
      home,
      configPath,
      oldConfigSource,
      newConfigSource,
      oldCasesHash,
      replayBeforeUpgrade,
    };
  });
  it("opens a pre-v0.5.0 case-bound clarity judgment and escalates it past the cheap reviewer rung", async () => {
    await preV050Open();
  });

  const preV050Closed = checkpoint(async () => {
    const binPath = inject("telarBin");
    const {
      root,
      configDir,
      home,
      configPath,
      oldConfigSource,
      newConfigSource,
      oldCasesHash,
      replayBeforeUpgrade,
    } = await preV050Open();
    writeFileSync(configPath, newConfigSource, "utf8");
    const expectAdoptionRefused = (run: TelarRun): void => {
      expect(refusalOf(run)?.code).toBe("ADOPTION_REFUSED");
      expect(refusalOf(run)?.message).toContain(
        `open cases on ${oldCasesHash} reject roster bindings: roster.bindings.architect.field: project is not a required string field of protocol clarity`,
      );
    };

    const refusedUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(refusedUpdate.status).not.toBe(0);
    expectAdoptionRefused(refusedUpdate);

    writeFileSync(configPath, oldConfigSource, "utf8");
    const replayAfterRefusal = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayAfterRefusal.status, replayAfterRefusal.stderr).toBe(0);
    expect(replayAfterRefusal.stdout).toBe(replayBeforeUpgrade.stdout);
    const oldPass2 = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(oldPass2.status, oldPass2.stderr).toBe(0);
    const status2 = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(status2.status, status2.stderr).toBe(0);
    const strongArchSeat = seatOf(parseStatusView(status2), "architect");

    const strongAnswerPath = path.join(root, "strong-answer.json");
    writeFileSync(
      strongAnswerPath,
      JSON.stringify({
        option: "yes",
        probability: 0.95,
        rationale: "Brief is clear; close pre-v0.5.0 judgment.",
        cost: 0.02,
      }),
    );
    const strongAnswered = await runTelar(
      binPath,
      ["answer", "c-000001", strongAnswerPath],
      configDir,
      home,
      { TELAR_SEAT: `acme/${strongArchSeat}` },
    );
    expect(strongAnswered.status, strongAnswered.stderr).toBe(0);
    return { configDir, home, configPath, newConfigSource, oldCasesHash };
  });
  it("refuses upgrading to project-bound architect while a pre-v0.5.0 case-bound judgment is open, then closes it under the old rules", async () => {
    await preV050Closed();
  });

  it("auto-adopts the project-bound architect once the pre-v0.5.0 case-bound judgment closes", async () => {
    const binPath = inject("telarBin");
    const { configDir, home, configPath, newConfigSource, oldCasesHash } = await preV050Closed();
    writeFileSync(configPath, newConfigSource, "utf8");
    const adoptedUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(adoptedUpdate.status, adoptedUpdate.stderr).toBe(0);
    const adoptedCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(adoptedCheck.status, adoptedCheck.stderr).toBe(0);
    const newCasesHash = /CHECKED acme .* cases ([0-9a-f]+)\)/.exec(adoptedCheck.stdout)?.[1];
    expect(newCasesHash).toBeDefined();
    expect(newCasesHash).not.toBe(oldCasesHash);
    expect(`${adoptedUpdate.stdout}\n${adoptedCheck.stdout}`).toContain(
      `cases ${oldCasesHash} -> ${newCasesHash}`,
    );

    const adoptedHost = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(adoptedHost.status, adoptedHost.stderr).toBe(0);
    expect(adoptedHost.stdout).toBe("");

    const finalStatus = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(finalStatus.status, finalStatus.stderr).toBe(0);
    const finalView = parseStatusView(finalStatus);
    const userSeat = seatOf(finalView, "user");
    const userCase = await runTelar(binPath, ["case", "c-000003", "--json"], configDir, home, {
      TELAR_SEAT: `acme/${userSeat}`,
    });
    expect(userCase.status, userCase.stderr).toBe(0);
    expect(JSON.parse(userCase.stdout)).toMatchObject({
      case: "c-000003",
      protocol: "conversation",
      spec: { version: newCasesHash },
    });

    const finalReplay = await runTelar(binPath, ["replay"], configDir, home);
    expect(finalReplay.status, finalReplay.stderr).toBe(0);
    expect(finalReplay.stdout).toContain("REPLAY_OK acme");
  });

  const openAreaOldHome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "upgrade-refuse-open-area");
    const configDir = path.join(root, "acme");
    const home = path.join(root, "home");
    const archiveDir = path.join(root, "archive");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    mkdirSync(archiveDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const oldAreaRole = specRole("area", { view: "lineage" });
    const oldTopicRole = specRole("topic", { view: "lineage" });
    const oldReviewer = withRungLabels(specRole("reviewer", { view: "blind" }), ["cheap"]);
    const oldArchitect = withRungLabels(specRole("architect", { view: "all" }), ["strong"]);
    const oldLadder = ladder([{ role: oldReviewer, label: "cheap", threshold: 0.9 }], {
      role: oldArchitect,
      label: "strong",
    });
    const oldClarity = judgmentProtocol({
      question: "clarity",
      questionVersion: "clarity/1",
      input: stdBrief,
      rationale: engineeringText(ENGINEERING_TEXT_MAX, "Why this option was chosen"),
      kind: choiceKind({
        options: ["yes", "missing"],
        evidenceRequired: false,
        typedRef,
        annotated: true,
      }),
      ...oldLadder,
    });

    const convData = fields({
      area: t.string({ nonEmpty: true }),
      title: t.string({ nonEmpty: true }),
    });
    const convAnswer = contract(
      "v040-conversation-answer",
      t.union({
        Ask: { brief: stdBrief },
        Close: { reason: t.string({ nonEmpty: true }) },
      }),
    );
    const oldConversation = protocol("conversation", {
      states: ["talking", "checking-brief", "closed"],
      start: "talking",
      final: ["closed"],
      standing: ["talking"],
      data: convData,
      children: [oldClarity.protocol],
      steps: [
        step("ask-brief", {
          from: "talking",
          to: "checking-brief",
          needs: [answer(oldTopicRole, convAnswer, ["Ask"])],
          then: [
            openChild(oldClarity.protocol, {
              for: oldReviewer,
              data: {
                question: "clarity",
                questionVersion: "clarity/1",
                outcomes: ["yes", "missing"],
                input: fromAnswer("brief"),
                subject: cause.fact,
              },
            }),
          ],
        }),
        step("close-talking", {
          from: "talking",
          to: "closed",
          needs: [answer(oldTopicRole, convAnswer, ["Close"])],
        }),
        step("close-checking", {
          from: "checking-brief",
          to: "closed",
          needs: [answer(oldTopicRole, convAnswer, ["Close"])],
        }),
      ],
    });

    const areaData = fields({ area: t.string({ nonEmpty: true }) });
    const areaAnswer = contract(
      "v040-area-answer",
      t.union({
        OpenTopic: { title: t.string({ nonEmpty: true }) },
        Close: { reason: t.string({ nonEmpty: true }) },
      }),
    );
    const oldArea = protocol("area", {
      states: ["open", "closed"],
      start: "open",
      final: ["closed"],
      standing: ["open"],
      data: areaData,
      children: [oldConversation],
      steps: [
        step("open-topic", {
          from: "open",
          to: "open",
          needs: [answer(oldAreaRole, areaAnswer, ["OpenTopic"])],
          then: [
            openChild(oldConversation, {
              for: oldTopicRole,
              data: {
                area: areaData.area,
                title: fromAnswer("title"),
              },
            }),
          ],
          bound: bound("topics", { max: 500, onLimit: oldAreaRole }),
        }),
        step("close-area", {
          from: "open",
          to: "closed",
          needs: [answer(oldAreaRole, areaAnswer, ["Close"])],
        }),
      ],
    });

    const oldSpec = compile(
      installation({
        name: "guild",
        roles: [oldAreaRole, oldTopicRole, oldReviewer, oldArchitect],
        classes: [],
        root: oldArea,
        protocols: [oldArea, oldConversation, oldClarity.protocol],
        hooks: { send: "guild.send" },
        roster: {
          seating: {},
          caps: {},
          bindings: {
            area: { by: "ancestor", protocol: "area" },
            topic: { by: "case" },
            reviewer: { by: "case" },
            architect: { by: "case" },
          },
          grants: {},
        },
      }),
    );

    writeFileSync(
      path.join(root, "old-area-installation.mjs"),
      `export const spec = ${JSON.stringify(oldSpec)};
export const declare = {
  type: "declare",
  v: 1,
  name: "guild",
  capabilities: [],
  opens: [],
  fills: ["hook:guild.send"],
  wraps: [],
};
export function call(frame) {
  if (frame.point === "install:spec") return { type: "answer", id: frame.id, value: spec };
  if (frame.point === "install:views") return { type: "answer", id: frame.id, value: { views: [], problems: [], sqls: {} } };
  if (frame.point === "hook:guild.send") return { type: "answer", id: frame.id, value: { allow: true } };
  return { type: "answer", id: frame.id, value: [] };
}
export const guild = { name: "guild", declare, call };
`,
      "utf8",
    );

    const oldConfigSource = `import { spec } from "../old-area-installation.mjs";

export default {
  name: "acme",
  spec,
  seating: {
    roles: {
      area: { manual: true },
      topic: { manual: true },
      reviewer: { manual: true },
      architect: { manual: true },
    },
  },
  initialCases: [
    {
      kind: "open",
      protocol: "area",
      scope: "area:web",
      data: { area: "web" },
    },
  ],
};
`;

    const newConfigSource = teamConfigSource({
      ...ACME_CONFIG,
      initialCases: [KICKOFF],
      seating: {
        roles: {
          area: { manual: true },
          user: { manual: true },
          "chief-of-staff": { manual: true },
        },
      },
    });

    const configPath = path.join(configDir, "telar.config.ts");
    writeFileSync(configPath, oldConfigSource, "utf8");
    expect((await runTelar(binPath, ["update"], configDir, home)).status).toBe(0);
    const oldCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(oldCheck.status, oldCheck.stderr).toBe(0);
    const oldCasesHash = /cases ([0-9a-f]+)\)/.exec(oldCheck.stdout)?.[1];
    expect(oldCasesHash).toBeDefined();

    const oldPass = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(oldPass.status, oldPass.stderr).toBe(0);
    const oldStatus = await runTelar(binPath, ["status", "--json"], configDir, home);
    expect(oldStatus.status, oldStatus.stderr).toBe(0);
    expect(parseStatusView(oldStatus).seats.map((s) => s.role)).toEqual(["area"]);

    const replayBeforeUpgrade = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayBeforeUpgrade.status, replayBeforeUpgrade.stderr).toBe(0);
    expect(replayBeforeUpgrade.stdout).toContain("REPLAY_OK acme");
    expect(replayBeforeUpgrade.stdout).toContain(": 1 cases,");
    return {
      configDir,
      home,
      archiveDir,
      configPath,
      oldConfigSource,
      newConfigSource,
      oldCasesHash,
      replayBefore: replayBeforeUpgrade.stdout,
    };
  });
  it("hosts a v0.4.0-shaped home with only an open area case reaching clarity", async () => {
    await openAreaOldHome();
  });

  const openAreaRefused = checkpoint(async () => {
    const binPath = inject("telarBin");
    const old = await openAreaOldHome();
    const { configDir, home, configPath, oldConfigSource, newConfigSource, oldCasesHash } = old;
    writeFileSync(configPath, newConfigSource, "utf8");
    const expectAreaAdoptionRefused = (run: TelarRun): void => {
      expect(refusalOf(run)?.code).toBe("ADOPTION_REFUSED");
      expect(refusalOf(run)?.message).toContain(
        `open cases on ${oldCasesHash} reject roster bindings: roster.bindings.architect.field: project is not a required string field of protocol clarity`,
      );
    };

    const refusedUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(refusedUpdate.status).not.toBe(0);
    expectAreaAdoptionRefused(refusedUpdate);

    writeFileSync(configPath, oldConfigSource, "utf8");
    const replayAfterRefusal = await runTelar(binPath, ["replay"], configDir, home);
    expect(replayAfterRefusal.status, replayAfterRefusal.stderr).toBe(0);
    expect(replayAfterRefusal.stdout).toBe(old.replayBefore);
    return old;
  });
  it("refuses in-place upgrade on a v0.4.0-shaped home with only an open area case reaching clarity", async () => {
    await openAreaRefused();
  });

  it("refuses in-place upgrade on a v0.4.0-shaped home with only an open area case reaching clarity, and succeeds on a fresh home", async () => {
    const binPath = inject("telarBin");
    const { configDir, home, archiveDir, configPath, newConfigSource } = await openAreaRefused();
    for (const [label, dir] of [
      ["share", path.join(home, ".local", "share", "telar", "acme")],
      ["config", path.join(home, ".config", "telar", "acme")],
      ["state", path.join(home, ".local", "state", "telar", "acme")],
    ] as const) {
      if (existsSync(dir)) {
        renameSync(dir, path.join(archiveDir, label));
      }
    }
    expect(existsSync(path.join(archiveDir, "share", "trail.sqlite"))).toBe(true);

    writeFileSync(configPath, newConfigSource, "utf8");
    const freshUpdate = await runTelar(binPath, ["update"], configDir, home);
    expect(freshUpdate.status, freshUpdate.stderr).toBe(0);
    const freshCheck = await runTelar(binPath, ["check"], configDir, home);
    expect(freshCheck.status, freshCheck.stderr).toBe(0);
    expect(freshCheck.stdout).toContain("CHECKED acme");

    const freshHost = await runTelar(binPath, ["host", "--once"], configDir, home);
    expect(freshHost.status, freshHost.stderr).toBe(0);
    expect(freshHost.stdout).toBe("");

    const freshReplay = await runTelar(binPath, ["replay"], configDir, home);
    expect(freshReplay.status, freshReplay.stderr).toBe(0);
    expect(freshReplay.stdout).toContain("REPLAY_OK acme");
  });

  const zeroInitial = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "zero-init-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld("zero-initial-cases", [], checkedRoot);
    const seqFile = path.join(world.root, "thread-seq.txt");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    tid="thread-$n"
    printf 'SPAWN id=%s env=%s args=%s\\n' "$tid" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$tid"
    ;;
  "thread tell")
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
        ],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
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
    expect(view1.unseatedDebts).toEqual([]);

    const cosShow1 = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: `acme/${cosSeat}`,
      },
    );
    expect(cosShow1.status, cosShow1.stderr).toBe(0);
    expect(cosShow1.stdout).toContain("OpenTopic");
    expect(cosShow1.stdout).toContain("Order");
    expect(JSON.parse(cosShow1.stdout)).toMatchObject({
      cases: [{ case: "c-000001", protocol: "area" }],
    });

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawnLines1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    const cosSpawn = spawnLines1.find((l) => l.includes(`env=acme/${cosSeat} `));
    expect(cosSpawn, logAfter1).toBeDefined();
    expect(cosSpawn).not.toContain("--section");
    expect(cosSpawn).not.toContain("--parent-thread");
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();

    const openTopicPath = path.join(world.root, "open-topic.json");
    writeFileSync(
      openTopicPath,
      JSON.stringify({
        _tag: "OpenTopic",
        kind: "subject",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        first: "Please add a /healthz endpoint to storefront.",
      }),
    );
    const opened = await runTelar(
      binPath,
      ["answer", "c-000001", openTopicPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(opened.status, opened.stderr).toBe(0);
    expect(opened.stdout).toContain("ANSWER_RECORDED c-000001");

    const orderPath = path.join(world.root, "order.json");
    writeFileSync(
      orderPath,
      JSON.stringify({
        _tag: "Order",
        decisions: [],
        project: "storefront",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        subtraction: "Remove ad-hoc ping script.",
      }),
    );
    const ordered = await runTelar(
      binPath,
      ["answer", "c-000002", orderPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(ordered.status, ordered.stderr).toBe(0);
    expect(ordered.stdout).toContain("ANSWER_RECORDED c-000002");
    return { world, cosThread, logAfter1 };
  });
  it("spawns the chief of staff with no section and records OpenTopic then Order on a team with zero initialCases", async () => {
    await zeroInitial();
  });

  const zeroInitialOutcome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosThread, logAfter1 } = await zeroInitial();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const view2 = parseStatusView(status2);
    const archSeat = seatOf(view2, "architect");
    expect(view2.unseatedDebts).toEqual([]);

    const openCases = await runTelar(
      binPath,
      ["cases", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(openCases.status, openCases.stderr).toBe(0);
    const casesDoc: unknown = JSON.parse(openCases.stdout);
    const caseRows: unknown = isJsonRecord(casesDoc) ? casesDoc["rows"] : undefined;
    expect(Array.isArray(caseRows)).toBe(true);
    if (Array.isArray(caseRows)) {
      expect(caseRows).toContainEqual(
        expect.objectContaining({
          case: "c-000003",
          protocol: "outcome",
          state: "designing",
        }),
      );
    }

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const pass2Log = logAfter2.slice(logAfter1.length);
    const spawnLines2 = pass2Log.split("\n").filter((l) => l.startsWith("SPAWN "));
    const archSpawn = spawnLines2.find((l) => l.includes(`env=acme/${archSeat} `));
    expect(archSpawn, pass2Log).toBeDefined();
    expect(archSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(archSpawn).not.toContain("--section");
    return { world, cosThread, archSeat, logAfter2 };
  });
  it("opens the ordered outcome in designing under an architect nested without --section under the chief of staff", async () => {
    await zeroInitialOutcome();
  });

  it("supports zero-initialCases daily workflow (OpenTopic -> Order -> outcome) and spawns no bb section", async () => {
    const binPath = inject("telarBin");
    const { world, cosThread, archSeat, logAfter2 } = await zeroInitialOutcome();
    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add /healthz route returning 200 OK",
        removes: "Legacy ping script",
        plan: [{ title: "Add healthz handler", estLines: 15 }],
        estimatedLines: 15,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000003", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);

    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const view3 = parseStatusView(status3);
    const leadSeat = seatOf(view3, "lead");
    expect(view3.unseatedDebts).toEqual([]);

    const logAfter3 = readFileSync(world.logFile, "utf8");
    const pass3Log = logAfter3.slice(logAfter2.length);
    const spawnLines3 = pass3Log.split("\n").filter((l) => l.startsWith("SPAWN "));
    const leadSpawn = spawnLines3.find((l) => l.includes(`env=acme/${leadSeat} `));
    expect(leadSpawn, pass3Log).toBeDefined();
    expect(leadSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(leadSpawn).not.toContain("--section");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const multiAreaFirstPass = checkpoint(async () => {
    const binPath = inject("telarBin");
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const makeOrigin = (name: string): string => {
      const dir = path.join(scratch, `multi-area-origin-${name}`);
      mkdirSync(dir, { recursive: true });
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: gitEnv });
      execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
        cwd: dir,
        env: gitEnv,
      });
      return dir;
    };
    const sfOrigin = makeOrigin("storefront");
    const opsOrigin = makeOrigin("ops");

    const world = openingWorld("multi-area-sections", [], checkedRoot);
    const seqFile = path.join(world.root, "thread-seq.txt");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    tid="thread-$n"
    printf 'SPAWN id=%s env=%s args=%s\\n' "$tid" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$tid"
    ;;
  "thread tell")
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        projects: [
          {
            id: "storefront",
            area: "web",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: sfOrigin,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "the checkout flow passes its tests",
            productionReady: false,
          },
          {
            id: "ops",
            area: "infra",
            kinds: ["service"],
            repos: [
              {
                id: "ops",
                remote: opsOrigin,
                defaultBranch: "main",
                idealPath: "ops",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "infra alerts pass their tests",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Standalone storefront check",
            doneWhen: "Storefront smoke test passes",
            subtraction: "Remove ad-hoc smoke script.",
          },
        ],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            user: { manual: true },
          },
        },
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
    expect(view1.unseatedDebts).toEqual([]);
    const cosSeat = seatOf(view1, "chief-of-staff");
    const archSfSeat = seatOf(view1, "architect");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawns1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    const cosSpawn = spawns1.find((l) => l.includes(`env=acme/${cosSeat} `));
    expect(cosSpawn, logAfter1).toBeDefined();
    expect(cosSpawn).not.toContain("--section");
    expect(cosSpawn).not.toContain("--parent-thread");
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();

    const areaWebSpawn = spawns1.find((l) => l.includes("--title area · web "));
    expect(areaWebSpawn, logAfter1).toBeDefined();
    expect(areaWebSpawn).not.toContain("--section");
    expect(areaWebSpawn).not.toContain("--parent-thread");

    const areaInfraSpawn = spawns1.find((l) => l.includes("--title area · infra "));
    expect(areaInfraSpawn, logAfter1).toBeDefined();
    expect(areaInfraSpawn).not.toContain("--section");
    expect(areaInfraSpawn).not.toContain("--parent-thread");
    const areaInfraThread = /id=(thread-\d+)/.exec(areaInfraSpawn ?? "")?.[1];
    expect(areaInfraThread).toBeDefined();

    const archSfSpawn = spawns1.find((l) => l.includes(`env=acme/${archSfSeat} `));
    expect(archSfSpawn, logAfter1).toBeDefined();
    expect(archSfSpawn).toContain("--title architect · storefront ");
    expect(archSfSpawn).not.toContain("--section");
    expect(archSfSpawn).not.toContain("--parent-thread");
    return { world, cosSeat, archSfSeat, cosThread, areaInfraThread, logAfter1 };
  });
  it("spawns the multi-area chief of staff, area seats and standalone project architect top-level with no section", async () => {
    await multiAreaFirstPass();
  });

  it("spawns the multi-area standalone lead top-level and nests the area-descended architect under its area seat, with no section", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, archSfSeat, cosThread, areaInfraThread, logAfter1 } =
      await multiAreaFirstPass();
    const designPath = path.join(world.root, "design-sf.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add storefront smoke check",
        removes: "Legacy smoke script",
        plan: [{ title: "Add smoke check", estLines: 10 }],
        estimatedLines: 10,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designedSf = await runTelar(
      binPath,
      ["answer", "c-000003", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSfSeat}` },
    );
    expect(designedSf.status, designedSf.stderr).toBe(0);

    const openTopicPath = path.join(world.root, "open-topic-infra.json");
    writeFileSync(
      openTopicPath,
      JSON.stringify({
        _tag: "OpenTopic",
        kind: "subject",
        title: "Add infra alert",
        doneWhen: "Infra alert triggers on failure",
        first: "Add an alert check for ops.",
      }),
    );
    const openedInfra = await runTelar(
      binPath,
      ["answer", "c-000002", openTopicPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(openedInfra.status, openedInfra.stderr).toBe(0);

    const orderOpsPath = path.join(world.root, "order-ops.json");
    writeFileSync(
      orderOpsPath,
      JSON.stringify({
        _tag: "Order",
        decisions: [],
        project: "ops",
        title: "Add infra alert",
        doneWhen: "Infra alert triggers on failure",
        subtraction: "Remove manual alert ping.",
      }),
    );
    const orderedOps = await runTelar(
      binPath,
      ["answer", "c-000004", orderOpsPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(orderedOps.status, orderedOps.stderr).toBe(0);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const view2 = parseStatusView(status2);
    expect(view2.unseatedDebts).toEqual([]);
    const leadSfSeat = seatOf(view2, "lead");

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const pass2Log = logAfter2.slice(logAfter1.length);
    const spawns2 = pass2Log.split("\n").filter((l) => l.startsWith("SPAWN "));

    const leadSfSpawn = spawns2.find((l) => l.includes(`env=acme/${leadSfSeat} `));
    expect(leadSfSpawn, pass2Log).toBeDefined();
    expect(leadSfSpawn).toContain("--title lead · storefront ");
    expect(leadSfSpawn).not.toContain("--section");
    expect(leadSfSpawn).not.toContain("--parent-thread");

    const archOpsSpawn = spawns2.find((l) => l.includes("--title architect · ops "));
    expect(archOpsSpawn, pass2Log).toBeDefined();
    expect(archOpsSpawn).not.toContain(`--parent-thread ${cosThread}`);
    expect(archOpsSpawn).toContain(`--parent-thread ${areaInfraThread}`);
    expect(archOpsSpawn).not.toContain("--section");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  const singleArea = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "single-area-clarity-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: originDir, env: gitEnv });
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
      cwd: originDir,
      env: gitEnv,
    });

    const world = openingWorld("single-area-clarity", [], checkedRoot);
    const seqFile = path.join(world.root, "thread-seq.txt");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf 'PROJECT_CREATE args=%s\\n' "$*" >> "$LOG"
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    tid="thread-$n"
    printf 'SPAWN id=%s env=%s args=%s\\n' "$tid" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$tid"
    ;;
  "thread tell")
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-antigravity","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        projects: [
          {
            id: "storefront",
            kinds: ["service"],
            repos: [
              {
                id: "storefront",
                remote: originDir,
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "Checkout tests pass in CI",
            productionReady: false,
          },
        ],
      }),
    );

    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, checked.stderr).toBe(0);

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
    expect(view1.unseatedDebts).toEqual([]);
    expect(view1.seats.map((s) => s.role)).toEqual(["chief-of-staff", "user"]);
    const cosSeat = seatOf(view1, "chief-of-staff");

    const logAfter1 = readFileSync(world.logFile, "utf8");
    const spawns1 = logAfter1.split("\n").filter((l) => l.startsWith("SPAWN "));
    expect(spawns1).toHaveLength(1);
    const cosSpawn = spawns1[0];
    expect(cosSpawn, logAfter1).toContain(`env=acme/${cosSeat} `);
    expect(cosSpawn).not.toContain("--section");
    expect(cosSpawn).not.toContain("--parent-thread");
    const cosThread = /id=(thread-\d+)/.exec(cosSpawn ?? "")?.[1];
    expect(cosThread).toBeDefined();
    return { world, cosSeat, cosThread, logAfter1 };
  });
  it("seats only chief-of-staff and user on a single-area team without areas, project.area, or initialCases", async () => {
    await singleArea();
  });

  const singleAreaArch = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, cosThread, logAfter1 } = await singleArea();
    const openTopicPath = path.join(world.root, "open-topic.json");
    writeFileSync(
      openTopicPath,
      JSON.stringify({
        _tag: "OpenTopic",
        kind: "subject",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        first: "Please add /healthz to storefront.",
      }),
    );
    const opened = await runTelar(
      binPath,
      ["answer", "c-000001", openTopicPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(opened.status, opened.stderr).toBe(0);

    const orderPath = path.join(world.root, "order.json");
    writeFileSync(
      orderPath,
      JSON.stringify({
        _tag: "Order",
        decisions: [],
        project: "storefront",
        title: "Add health endpoint",
        doneWhen: "Health endpoint returns 200",
        subtraction: "Remove ad-hoc ping script.",
      }),
    );
    const ordered = await runTelar(
      binPath,
      ["answer", "c-000002", orderPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${cosSeat}` },
    );
    expect(ordered.status, ordered.stderr).toBe(0);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const view2 = parseStatusView(status2);
    const archSeat = seatOf(view2, "architect");
    expect(view2.unseatedDebts).toEqual([]);

    const openCases = await runTelar(
      binPath,
      ["cases", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(openCases.status, openCases.stderr).toBe(0);
    const casesDoc: unknown = JSON.parse(openCases.stdout);
    const caseRows: unknown = isJsonRecord(casesDoc) ? casesDoc["rows"] : undefined;
    expect(Array.isArray(caseRows)).toBe(true);
    if (Array.isArray(caseRows)) {
      expect(caseRows).toContainEqual(
        expect.objectContaining({
          case: "c-000003",
          protocol: "outcome",
          state: "designing",
        }),
      );
    }

    const logAfter2 = readFileSync(world.logFile, "utf8");
    const archSpawn = logAfter2
      .slice(logAfter1.length)
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${archSeat} `));
    expect(archSpawn, logAfter2).toBeDefined();
    expect(archSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(archSpawn).not.toContain("--section");
    return { archSeat, logAfter2 };
  });
  it("nests the single-area architect under chief-of-staff without a section", async () => {
    await singleAreaArch();
  });

  it("nests the single-area lead under chief-of-staff without a section", async () => {
    const binPath = inject("telarBin");
    const { world, cosThread } = await singleArea();
    const { archSeat, logAfter2 } = await singleAreaArch();
    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Add /healthz route",
        removes: "Legacy ping script",
        plan: [{ title: "Add handler", estLines: 12 }],
        estimatedLines: 12,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000003", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);

    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const view3 = parseStatusView(status3);
    const leadSeat = seatOf(view3, "lead");
    expect(view3.unseatedDebts).toEqual([]);

    const logAfter3 = readFileSync(world.logFile, "utf8");
    const leadSpawn = logAfter3
      .slice(logAfter2.length)
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${leadSeat} `));
    expect(leadSpawn, logAfter3).toBeDefined();
    expect(leadSpawn).toContain(`--parent-thread ${cosThread}`);
    expect(leadSpawn).not.toContain("--section");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK acme");
  });

  it("refuses multi-area config omitting project.area at admission", () => {
    const refused = call({
      type: "call",
      id: "ma-missing-area",
      point: "install:admit",
      args: {
        config: {
          name: "acme",
          areas: [{ id: "web" }, { id: "infra" }],
          projects: [
            {
              id: "storefront",
              kinds: ["service"],
              repos: [
                {
                  id: "storefront",
                  remote: "https://example.com/acme/storefront.git",
                  defaultBranch: "main",
                  idealPath: "docs/ideal.md",
                  ci: { _tag: "NotApplicable", reason: "test" },
                },
              ],
              doneWhen: "Tests pass",
              productionReady: false,
            },
          ],
        },
      },
    });
    expect(refused).toMatchObject({
      type: "answer",
      id: "ma-missing-area",
      value: [
        expect.objectContaining({
          path: "projects[0].area",
        }),
      ],
    });
  });

  it("records bb turn readings via self-contained transcript fallback into trail.sqlite and serves them from telar query vital-signs-costs", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("bb-vital-signs-costs", [], checkedRoot);
    const codexHome = path.join(world.root, "codex-home");
    const codexDir = path.join(codexHome, "sessions", "2026", "12", "01");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      path.join(codexDir, "rollout-2026-12-01T19-59-43-codex-host-1.jsonl"),
      [
        JSON.stringify({
          type: "session_meta",
          timestamp: new Date(1796155183598).toISOString(),
          payload: { id: "codex-host-1", model: "gpt-6.2-sol" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: new Date(1796155195000).toISOString(),
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 30_000,
                cached_input_tokens: 10_000,
                output_tokens: 2_000,
              },
            },
          },
        }),
      ].join("\n"),
    );

    const logJsonPath = path.join(world.root, "bb-thread-log.json");
    writeFileSync(
      logJsonPath,
      JSON.stringify([
        {
          id: "evt_0",
          seq: 1,
          type: "thread/identity",
          threadId: "thread-1",
          data: { providerThreadId: "codex-host-1" },
        },
        {
          id: "evt_0b",
          seq: 2,
          type: "provider.env-resolved",
          threadId: "thread-1",
          data: { entries: [{ name: "CODEX_HOME", value: codexHome }] },
        },
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_3",
          seq: 30,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
LOG_JSON=${JSON.stringify(logJsonPath)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-gpt6","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":1796155209000,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread log")
    cat "$LOG_JSON"
    printf '\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ measure: "usd", value: 0.061, model: "gpt-6.2-sol" }),
        expect.objectContaining({ measure: "tokens-input", value: 20_000, model: "gpt-6.2-sol" }),
        expect.objectContaining({ measure: "tokens-output", value: 2_000, model: "gpt-6.2-sol" }),
        expect.objectContaining({
          measure: "tokens-cache-read",
          value: 10_000,
          model: "gpt-6.2-sol",
        }),
      ]),
    );

    const notePath = path.join(world.root, "note.json");
    writeFileSync(notePath, '{"_tag":"Note","understood":"Spend lands on the kickoff."}\n');
    const answered = await runTelar(
      binPath,
      ["answer", "c-000002", notePath],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: "acme/s-000001",
      },
    );
    expect(answered.status, answered.stderr).toBe(0);
    const caseView = await runTelar(
      binPath,
      ["case", "c-000002", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(caseView.status, caseView.stderr).toBe(0);
    expect(JSON.parse(caseView.stdout)).toMatchObject({
      format: "telar.case/1",
      case: "c-000002",
      protocol: "conversation",
      state: "talking",
      cost: {
        known: false,
        usd: null,
        reason: "no work recorded",
        turns: 0,
        unknownTurns: 0,
        sharedTurns: 0,
      },
    });
    const caseStory = await runTelar(
      binPath,
      ["case", "c-000002", "--story"],
      world.config,
      world.home,
      world.env,
    );
    expect(caseStory.status, caseStory.stderr).toBe(0);
    expect(caseStory.stdout).toContain("opened conversation → talking");
    expect(caseStory.stdout).toContain("chief-of-staff s-000001 answered talking-answer → talking");
  });

  it("caches idle bb poll cursor durably in seat.holder across separate telar host --once passes", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("bb-f1-durable-cursor", [], checkedRoot);
    const callLog = path.join(world.root, "calls.log");
    writeFileSync(callLog, "", "utf8");

    const logJsonPath = path.join(world.root, "bb-thread-log.json");
    writeFileSync(
      logJsonPath,
      JSON.stringify([
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {
            status: "completed",
            usage: {
              inputTokens: 1000,
              outputTokens: 200,
              costUsd: 0.4316,
              model: "test-model",
              account: "test-acct",
            },
          },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
LOG_JSON=${JSON.stringify(logJsonPath)}
CALLS=${JSON.stringify(callLog)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":1796155209000,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread log")
    printf 'THREAD_LOG %s\\n' "$*" >> "$CALLS"
    cat "$LOG_JSON"
    printf '\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const idlePass1 = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(idlePass1.status, idlePass1.stderr).toBe(0);
    const afterPass1 = readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean);
    expect(afterPass1.filter((l) => l.startsWith("THREAD_LOG "))).toHaveLength(1);

    const idlePass2 = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(idlePass2.status, idlePass2.stderr).toBe(0);
    const afterPass2 = readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean);
    expect(afterPass2.filter((l) => l.startsWith("THREAD_LOG "))).toHaveLength(1);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          measure: "usd",
          value: 0.4316,
          model: "test-model",
          account: "test-acct",
        }),
      ]),
    );
  });

  const lateNativeTurn = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("bb-f2-late-native-usd", [], checkedRoot);
    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    const callLog = path.join(world.root, "calls.log");
    writeFileSync(callLog, "", "utf8");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
CALLS=${JSON.stringify(callLog)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    printf 'THREAD_LOG %s\\n' "$*" >> "$CALLS"
    cat "$LOG_JSON"
    printf '\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const turnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(turnPass.status, turnPass.stderr).toBe(0);
    return { world, updatedAtFile, logPassFile, callLog };
  });
  it("records a bb turn completion before its native USD arrives", async () => {
    await lateNativeTurn();
  });

  it("records late native bb USD on a subsequent host pass without double-counting idle-wakes", async () => {
    const binPath = inject("telarBin");
    const { world, updatedAtFile, logPassFile, callLog } = await lateNativeTurn();
    writeFileSync(updatedAtFile, "1796155215000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_3",
          seq: 25,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-1",
          createdAt: 1796155214000,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {
            contextWindowUsage: {
              usedTokens: 50000,
              cost: { amount: 0.25, currency: "USD" },
            },
          },
        },
      ]),
      "utf8",
    );
    const lateCostPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(lateCostPass.status, lateCostPass.stderr).toBe(0);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows: readonly Record<string, unknown>[] = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    const usdRows = rows.filter((r) => r["measure"] === "usd");
    const idleWakeRows = rows.filter((r) => r["measure"] === "idle-wakes");
    expect(usdRows).toEqual([expect.objectContaining({ measure: "usd", value: 0.25 })]);
    expect(idleWakeRows).toHaveLength(1);
    expect(readFileSync(callLog, "utf8")).toContain("--after-seq 20");

    const unchangedPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(unchangedPass.status, unchangedPass.stderr).toBe(0);
    const logLines = readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean);
    expect(logLines.filter((l) => l.startsWith("THREAD_LOG "))).toHaveLength(2);
  });

  it("records late native bb USD when transcript fallback yields nothing on turn completion without double-counting idle-wakes", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("bb-f2-adapter-fallback", [], checkedRoot);

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    cat "$LOG_JSON"
    printf '\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const turnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(turnPass.status, turnPass.stderr).toBe(0);

    writeFileSync(updatedAtFile, "1796155215000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_3",
          seq: 25,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-1",
          createdAt: 1796155214000,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {
            contextWindowUsage: {
              usedTokens: 50000,
              cost: { amount: 0.25, currency: "USD" },
            },
          },
        },
      ]),
      "utf8",
    );
    const lateCostPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(lateCostPass.status, lateCostPass.stderr).toBe(0);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows: readonly Record<string, unknown>[] = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    const usdRows = rows.filter((r) => r["measure"] === "usd");
    const idleWakeRows = rows.filter((r) => r["measure"] === "idle-wakes");
    expect(usdRows).toEqual([expect.objectContaining({ measure: "usd", value: 0.25 })]);
    expect(idleWakeRows).toHaveLength(1);
  });

  it("preserves pending turn/started across split idle bb host passes for both trail work-recorded and transcript window", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("bb-f3-pending-turn-start", [], checkedRoot);

    const t1Start = 1796155183000;
    const t1End = 1796155208000;
    const t2Start = 1796155220000;
    const t2End = 1796155245000;
    const codexHome = path.join(world.root, "codex-home");
    const codexDir = path.join(codexHome, "sessions", "2026", "12", "01");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      path.join(codexDir, "rollout-2026-12-01T19-59-43-split-sess.jsonl"),
      [
        JSON.stringify({
          type: "session_meta",
          timestamp: new Date(t1Start).toISOString(),
          payload: { id: "split-sess", model: "gpt-6.2-sol" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: new Date(t2Start + 5_000).toISOString(),
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 10_000,
                cached_input_tokens: 0,
                output_tokens: 1_000,
              },
            },
          },
        }),
      ].join("\n"),
    );

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    const events: Record<string, unknown>[] = [
      {
        id: "evt_0",
        seq: 1,
        type: "thread/identity",
        threadId: "thread-1",
        data: { providerThreadId: "split-sess" },
      },
      {
        id: "evt_0b",
        seq: 2,
        type: "provider.env-resolved",
        threadId: "thread-1",
        data: { entries: [{ name: "CODEX_HOME", value: codexHome }] },
      },
      {
        id: "evt_1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: t1Start,
        scope: { kind: "turn", turnId: "turn-1" },
        data: {},
      },
      {
        id: "evt_2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: t1End,
        scope: { kind: "turn", turnId: "turn-1" },
        data: { status: "completed" },
      },
      {
        id: "evt_3",
        seq: 25,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: t2Start,
        scope: { kind: "turn", turnId: "turn-2" },
        data: {},
      },
    ];
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
NODE_BIN=${JSON.stringify(process.execPath)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-gpt6","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    after=""
    shift 3
    while [ "$#" -gt 0 ]; do
      if [ "$1" = "--after-seq" ] && [ "$#" -ge 2 ]; then
        after="$2"
        shift 2
      else
        shift
      fi
    done
    "$NODE_BIN" -e '
      const fs = require("node:fs");
      const all = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const after = process.argv[2] === "" ? undefined : Number(process.argv[2]);
      const out = after === undefined ? all : all.filter((e) => e.seq > after);
      process.stdout.write(JSON.stringify(out) + "\\n");
    ' "$LOG_JSON" "$after"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);

    writeFileSync(updatedAtFile, "1796155246000", "utf8");
    events.push({
      id: "evt_4",
      seq: 30,
      type: "turn/completed",
      threadId: "thread-1",
      createdAt: t2End,
      scope: { kind: "turn", turnId: "turn-2" },
      data: { status: "completed" },
    });
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    let workPayloads: readonly Record<string, unknown>[];
    try {
      const sqlRows = db
        .prepare("SELECT payload FROM facts WHERE kind = 'work-recorded' ORDER BY seq")
        .all();
      workPayloads = sqlRows.map((row) => {
        const raw = typeof row["payload"] === "string" ? row["payload"] : "{}";
        const obj: unknown = JSON.parse(raw);
        if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return {};
        return Object.fromEntries(Object.entries(obj));
      });
    } finally {
      db.close();
    }

    const expectedT2Start = new Date(t2Start).toISOString();
    const expectedT2End = new Date(t2End).toISOString();
    const turn2Fact = workPayloads.find((p) => p["work_id"] === "turn-2");
    expect(turn2Fact).toMatchObject({
      work_id: "turn-2",
      started_at: expectedT2Start,
      ended_at: expectedT2End,
      evidence: { readings: { "tokens.input": 10_000, "tokens.output": 1_000, usd: 0.03 } },
    });
  });

  const lateScopedTurnA = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("bb-f4-late-scoped-turn", [], checkedRoot);

    const tAStart = 1796155183000;
    const tAEnd = 1796155208000;

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    const events: Record<string, unknown>[] = [
      {
        id: "evt_1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: tAStart,
        scope: { kind: "turn", turnId: "turn-A" },
        data: {},
      },
      {
        id: "evt_2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: tAEnd,
        scope: { kind: "turn", turnId: "turn-A" },
        data: { status: "completed", usage: { inputTokens: 100 } },
      },
    ];
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
NODE_BIN=${JSON.stringify(process.execPath)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    after=""
    shift 3
    while [ "$#" -gt 0 ]; do
      if [ "$1" = "--after-seq" ] && [ "$#" -ge 2 ]; then
        after="$2"
        shift 2
      else
        shift
      fi
    done
    "$NODE_BIN" -e '
      const fs = require("node:fs");
      const all = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const after = process.argv[2] === "" ? undefined : Number(process.argv[2]);
      const out = after === undefined ? all : all.filter((e) => e.seq > after);
      process.stdout.write(JSON.stringify(out) + "\\n");
    ' "$LOG_JSON" "$after"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    return { world, updatedAtFile, logPassFile, events, tAStart, tAEnd };
  });
  it("records bb turn A before turn B and a late scoped native USD event arrive", async () => {
    await lateScopedTurnA();
  });

  it("attributes a late scoped native bb USD event to turn A after turn B receives fixed USD without inflating idle-wakes", async () => {
    const binPath = inject("telarBin");
    const { world, updatedAtFile, logPassFile, events, tAStart, tAEnd } = await lateScopedTurnA();
    const tBStart = 1796155220000;
    const tBEnd = 1796155245000;
    const tLateAt = 1796155260000;

    writeFileSync(updatedAtFile, "1796155246000", "utf8");
    events.push(
      {
        id: "evt_3",
        seq: 30,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: tBStart,
        scope: { kind: "turn", turnId: "turn-B" },
        data: {},
      },
      {
        id: "evt_4",
        seq: 40,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: tBEnd,
        scope: { kind: "turn", turnId: "turn-B" },
        data: { status: "completed", usage: { inputTokens: 200, outputTokens: 50, costUsd: 0.5 } },
      },
    );
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    writeFileSync(updatedAtFile, "1796155261000", "utf8");
    events.push({
      id: "evt_5",
      seq: 45,
      type: "thread/contextWindowUsage/updated",
      threadId: "thread-1",
      createdAt: tLateAt,
      scope: { kind: "turn", turnId: "turn-A" },
      data: {
        contextWindowUsage: {
          usedTokens: 50000,
          cost: { amount: 0.25, currency: "USD" },
        },
      },
    });
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);

    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    let workPayloads: readonly Record<string, unknown>[];
    try {
      const sqlRows = db
        .prepare("SELECT payload FROM facts WHERE kind = 'work-recorded' ORDER BY seq")
        .all();
      workPayloads = sqlRows.map((row) => {
        const raw = typeof row["payload"] === "string" ? row["payload"] : "{}";
        const obj: unknown = JSON.parse(raw);
        if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return {};
        return Object.fromEntries(Object.entries(obj));
      });
    } finally {
      db.close();
    }

    const expectedAStart = new Date(tAStart).toISOString();
    const expectedAEnd = new Date(tAEnd).toISOString();
    const lateCostFact = workPayloads.find((p) => p["work_id"] === "turn-A:cost:45");
    expect(lateCostFact).toMatchObject({
      work_id: "turn-A:cost:45",
      started_at: expectedAStart,
      ended_at: expectedAEnd,
      evidence: { readings: { usd: 0.25 } },
    });
    expect(workPayloads.find((p) => p["work_id"] === "turn-B:cost:45")).toBeUndefined();

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows: readonly Record<string, unknown>[] = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    const usdRows = rows.filter((r) => r["measure"] === "usd");
    const totalUsd = usdRows.reduce(
      (sum, row) => sum + (typeof row["value"] === "number" ? row["value"] : 0),
      0,
    );
    expect(Number(totalUsd.toFixed(10))).toBe(0.75);
    const idleWakeRows = rows.filter((r) => r["measure"] === "idle-wakes");
    expect(idleWakeRows).toHaveLength(2);
  });

  const b2aReviewerSeated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    const originDir = path.join(scratch, "b2a-single-turn-origin");
    mkdirSync(originDir, { recursive: true });
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const outcome = {
      project: "storefront",
      title: "Large single-turn design-size review",
      doneWhen: "Design sized",
      subtraction: "Remove legacy adapter.",
    };
    const world = openingWorld("b2a-single-turn-working-at-close", [], checkedRoot);
    const claudeHome = path.join(world.root, "claude-home");
    const claudeProj = path.join(claudeHome, "projects", "-srv-b2a");
    mkdirSync(claudeProj, { recursive: true });
    writeFileSync(
      path.join(claudeProj, "b2a-sess.jsonl"),
      JSON.stringify({
        type: "assistant",
        timestamp: new Date(1796155195000).toISOString(),
        message: {
          id: "m-b2a",
          model: "claude-opus-5-5",
          usage: { input_tokens: 42_000, output_tokens: 5_100, cache_read_input_tokens: 190_000 },
        },
      }),
    );

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const archivedAtFile = path.join(world.root, "bb-archived-at.txt");
    const logJsonPath = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155190000", "utf8");
    writeFileSync(archivedAtFile, "null", "utf8");
    const b2aHdr = [
      {
        id: "evt_0",
        seq: 1,
        type: "thread/identity",
        threadId: "thread-1",
        data: { providerThreadId: "b2a-sess" },
      },
      {
        id: "evt_0b",
        seq: 2,
        type: "provider.env-resolved",
        threadId: "thread-1",
        data: { env: { CLAUDE_CONFIG_DIR: claudeHome } },
      },
    ];
    writeFileSync(
      logJsonPath,
      JSON.stringify([
        ...b2aHdr,
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183000,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
      ]),
      "utf8",
    );

    const stoppedLogJson = JSON.stringify([
      ...b2aHdr,
      {
        id: "evt_1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796155183000,
        scope: { kind: "turn", turnId: "turn-1" },
        data: {},
      },
      {
        id: "evt_2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796155208000,
        scope: { kind: "turn", turnId: "turn-1" },
        data: { status: "interrupted" },
      },
    ]);
    const stoppedLogSrc = path.join(world.root, "bb-thread-log-stopped.json");
    writeFileSync(stoppedLogSrc, stoppedLogJson, "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
ARCHIVED_AT=${JSON.stringify(archivedAtFile)}
LOG_JSON=${JSON.stringify(logJsonPath)}
STOPPED_JSON=${JSON.stringify(stoppedLogSrc)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf 'SPAWN env=%s\\n' "\${TELAR_SEAT:-}" >> "$LOG"
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    arch="$(cat "$ARCHIVED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude-primary","title":"acme","status":"%s","parentThreadId":null,"archivedAt":%s,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$arch" "$upd" "$st"
    ;;
  "thread log")
    cat "$LOG_JSON"
    printf '\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf 'idle' > "$STATE"
    printf '1796155209000' > "$UPDATED_AT"
    cp "$STOPPED_JSON" "$LOG_JSON"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '1796155210000' > "$ARCHIVED_AT"
    printf '1796155210000' > "$UPDATED_AT"
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    printf '[{"id":"thread-other"}]\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            user: { manual: true },
            architect: { manual: true },
            lead: { manual: true },
          },
        },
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
    const archSeat = seatOf(parseStatusView(status1), "architect");

    const designPath = path.join(world.root, "large-design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Rewrite storefront handlers within existing boundaries",
        removes: "Legacy handler switch",
        plan: [
          { title: "Rewrite part A", estLines: 650 },
          { title: "Rewrite part B", estLines: 550 },
        ],
        estimatedLines: 1200,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      }),
    );
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const revSeat = seatOf(parseStatusView(status2), "reviewer");
    return { world, revSeat };
  });
  it("seats the design-size reviewer on a large design (B2a)", async () => {
    await b2aReviewerSeated();
  });

  it("stops before archiving and captures 1-turn case-bound seat USD when working at close (B2a)", async () => {
    const binPath = inject("telarBin");
    const { world, revSeat } = await b2aReviewerSeated();
    const judgePath = path.join(world.root, "judge-one.json");
    writeFileSync(
      judgePath,
      JSON.stringify({
        option: "one",
        probability: 0.95,
        cost: 0.002,
        rationale: "Cohesive change; fits as one PR.",
        evidence: [
          {
            kind: "pull-request",
            id: "488",
            title: "Merged PR 488 of the same kind: 112 production lines",
          },
        ],
      }),
    );
    const judged = await runTelar(
      binPath,
      ["answer", "c-000003", judgePath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${revSeat}` },
    );
    expect(judged.status, judged.stderr).toBe(0);

    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);

    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    expect(parseStatusView(status3).seats.find((s) => s.seat === revSeat)).toBeUndefined();

    const logLines = readFileSync(world.logFile, "utf8").trim().split("\n");
    const stopIdx = logLines.indexOf("STOP id=thread-1");
    const archiveIdx = logLines.indexOf("ARCHIVE id=thread-1");
    expect(stopIdx).toBeGreaterThan(-1);
    expect(archiveIdx).toBeGreaterThan(stopIdx);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          measure: "usd",
          value: 0.308,
          model: "claude-opus-5-5",
        }),
        expect.objectContaining({ measure: "tokens-input", value: 42000 }),
        expect.objectContaining({ measure: "tokens-output", value: 5100 }),
        expect.objectContaining({ measure: "tokens-cache-read", value: 190000 }),
      ]),
    );
  });

  const designSizeDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    const originDir = path.join(scratch, "b4-design-size-origin");
    mkdirSync(originDir, { recursive: true });
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld("b4-design-size-worktree", [], checkedRoot);
    const seqFile = path.join(world.root, "thread-seq.txt");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    tid="thread-$n"
    printf 'SPAWN id=%s env=%s args=%s\\n' "$tid" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$tid"
    ;;
  "thread tell")
    cat >/dev/null
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    const outcome = {
      project: "storefront",
      title: "Design size worktree check",
      doneWhen: "Design sized in repo checkout",
      subtraction: "Remove legacy module.",
    };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            builder: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      const res = await runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stderr}`).toBe(0);
    };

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
    const archSeat = seatOf(parseStatusView(status1), "architect");

    await answerJson("c-000002", archSeat, "small-design", {
      _tag: "Design",
      decisions: [],
      summary: "Initial small design",
      removes: "Legacy helper",
      plan: [{ title: "Small change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, answerJson, archSeat };
  });
  it("seats the architect on a local storefront repo and records its small design (B4)", async () => {
    await designSizeDesigned();
  });

  const designSizeLead = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, archSeat } = await designSizeDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const status2 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status2.status, status2.stderr).toBe(0);
    const leadSeat = seatOf(parseStatusView(status2), "lead");
    const logAfterLead = readFileSync(world.logFile, "utf8");
    const leadSpawn = logAfterLead
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${leadSeat} `));
    expect(leadSpawn, logAfterLead).toBeDefined();
    const leadThread = /id=(thread-\d+)/.exec(leadSpawn ?? "")?.[1];
    expect(leadThread).toBeDefined();

    await answerJson("c-000002", leadSeat, "reopen-design", {
      _tag: "ReopenDesign",
      decisions: [],
      findings: [
        {
          title: "Include full migration",
          detail: "Cover all call sites in the design.",
          evidence: [],
        },
      ],
    });
    await answerJson("c-000002", archSeat, "large-redesign", {
      _tag: "Design",
      decisions: [],
      summary: "Full migration across storefront",
      removes: "All legacy call sites",
      plan: [
        { title: "Migrate handlers", estLines: 650 },
        { title: "Migrate tests", estLines: 550 },
      ],
      estimatedLines: 1200,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    return { world, answerJson, leadThread };
  });
  it("spawns the lead thread after the small design and records a reopened large redesign (B4)", async () => {
    await designSizeLead();
  });

  it("spawns design-size reviewer in a project worktree under lead thread and removes worktree on seat end (B4)", async () => {
    const binPath = inject("telarBin");
    const { world, answerJson, leadThread } = await designSizeLead();
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    const status3 = await runTelar(
      binPath,
      ["status", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(status3.status, status3.stderr).toBe(0);
    const revSeat = seatOf(parseStatusView(status3), "reviewer");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const revWorktree = path.join(stateRoots, "workspaces", revSeat, "storefront");
    const logAfterRev = readFileSync(world.logFile, "utf8");
    const revSpawn = logAfterRev
      .split("\n")
      .find((l) => l.startsWith("SPAWN ") && l.includes(`env=acme/${revSeat} `));
    expect(revSpawn, logAfterRev).toBeDefined();
    expect(revSpawn).toContain(`--environment ${revWorktree}`);
    expect(revSpawn).not.toContain(`--environment ${path.join(stateRoots, "home")}`);
    expect(revSpawn).toContain(`--parent-thread ${leadThread}`);
    expect(existsSync(revWorktree)).toBe(true);

    await answerJson("c-000003", revSeat, "judge-one", {
      option: "one",
      probability: 0.95,
      cost: 0.002,
      rationale: "Fits as one coherent PR.",
      evidence: [
        {
          kind: "pull-request",
          id: "488",
          title: "Merged PR 488 of the same kind: 112 production lines",
        },
      ],
    });

    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    expect(existsSync(revWorktree)).toBe(false);
  });

  // A same-shape outcome designed by the architect, its chief of staff and lead to be seated.
  const designedForEscalation = async (tag: string) => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, `${tag}-origin`);
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const outcome = {
      project: "storefront",
      title: "Escalation pause and wake",
      doneWhen: "Escalation pauses lead debts without stuck cases",
      subtraction: "Remove duplicate escalation path.",
    };
    const world = openingWorld(tag, [], checkedRoot);
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [outcome],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            architect: { manual: true },
            builder: { manual: true },
            reviewer: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload));
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    const view1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const cosSeat = seatOf(view1, "chief-of-staff");
    const archSeat = seatOf(view1, "architect");

    const designed = await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old helper",
      plan: [{ title: "Clean up helper", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(designed.status, designed.stderr).toBe(0);
    return { world, cosSeat, archSeat, answerJson };
  };
  const escDesigned = checkpoint(() => designedForEscalation("host-escalation-no-stuck-seats"));
  it("seats the chief of staff and architect and records the architect's design before an escalation", async () => {
    await escDesigned();
  });

  const escNoStuck = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, answerJson } = await escDesigned();
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    const view2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const leadSeat = seatOf(view2, "lead");

    const escalated = await answerJson("c-000002", leadSeat, "esc-1", {
      _tag: "LeadEscalation",
      title: "Proceed with cleanup?",
      doneWhen: "Chief of staff confirms",
      area: "web",
      question: "Should we proceed with this cleanup now?",
    });
    expect(escalated.status, escalated.stderr).toBe(0);

    const leadShowOpen = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(leadShowOpen.status, leadShowOpen.stderr).toBe(0);
    expect(JSON.parse(leadShowOpen.stdout)).toMatchObject({ debts: [] });

    const duplicate = await answerJson("c-000002", leadSeat, "esc-dup", {
      _tag: "LeadEscalation",
      title: "Duplicate escalation",
      doneWhen: "Never opened",
      area: "web",
      question: "Duplicate question?",
    });
    expect(duplicate.status).not.toBe(0);
    expect(refusalOf(duplicate)?.code).toBe("DEBT_NOT_OPEN");
    return { world, cosSeat, leadSeat, answerJson };
  });
  it("opens a lead escalation that clears the lead's debts and refuses a duplicate escalation", async () => {
    await escNoStuck();
  });

  it("clears lead debts and avoids stuck cases while an escalation is open, then wakes lead cleanly on CloseRequest", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, leadSeat, answerJson } = await escNoStuck();
    writeFileSync(world.stateFile, "idle", "utf8");
    const logBeforePass3 = readFileSync(world.logFile, "utf8");
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const pass3Log = readFileSync(world.logFile, "utf8").slice(logBeforePass3.length);
    expect(tellCalls(pass3Log)).toEqual([]);

    const closedEsc = await answerJson("c-000003", cosSeat, "close-esc", {
      _tag: "CloseRequest",
      reason: "Yes, proceed now.",
    });
    expect(closedEsc.status, closedEsc.stderr).toBe(0);

    const leadShowAfter = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(leadShowAfter.status, leadShowAfter.stderr).toBe(0);
    expect(JSON.parse(leadShowAfter.stdout)).toMatchObject({
      debts: [{ case: "c-000002", shape: "outcome-lead-answer", waiting: true }],
    });

    const logBeforePass4 = readFileSync(world.logFile, "utf8");
    const pass4 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass4.status, pass4.stderr).toBe(0);
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const pass4Log = readFileSync(world.logFile, "utf8").slice(logBeforePass4.length);
    const leadTells = tellCalls(pass4Log).filter((c) => c.header.includes(`env=acme/${leadSeat} `));
    expect(leadTells, pass4Log).toHaveLength(1);
    expect(leadTells[0]?.prompt).toContain("- lead owes `outcome-lead-answer` on case c-000002");
  });

  // The lead's forwarded consult waits on the escalation it opened via telar wait.
  const consultDesigned = checkpoint(() => designedForEscalation("host-consult-waits-escalation"));
  it("seats the chief of staff and architect and records the design before a consult waits on an escalation", async () => {
    await consultDesigned();
  });

  const consultForwarded = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, archSeat, answerJson } = await consultDesigned();
    const host = async () => {
      const pass = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(pass.status, pass.stderr).toBe(0);
      const status = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(status.status, status.stderr).toBe(0);
      return parseStatusView(status);
    };
    const ok = async (caseId: string, seat: string, name: string, payload: object) => {
      const answered = await answerJson(caseId, seat, name, payload);
      expect(answered.status, answered.stderr).toBe(0);
    };
    const leadSeat = seatOf(await host(), "lead");
    await ok("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    const builderSeat = seatOf(await host(), "builder");
    await ok("c-000002", builderSeat, "ask", {
      _tag: "Ask",
      questions: [{ id: "q1", prompt: "Keep the helper?", options: [], multiSelect: false }],
    });
    await ok("c-000003", archSeat, "forward", { _tag: "Forward", decisions: [] });
    return { world, cosSeat, leadSeat, answerJson, host, ok };
  });
  it("forwards the builder's consult to the lead before waiting on an escalation", async () => {
    await consultForwarded();
  });

  const consultWaiting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, leadSeat, answerJson, host, ok } = await consultForwarded();
    await ok("c-000002", leadSeat, "escalate", {
      _tag: "LeadEscalation",
      title: "Keep the helper?",
      doneWhen: "The User decides",
      area: "web",
      question: "Should the helper stay?",
    });
    const waited = await runTelar(
      binPath,
      [
        "wait",
        "c-000003",
        "--on",
        "c-000004",
        "--reason",
        "The answer is the User's decision on the escalation",
      ],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${leadSeat}` },
    );
    expect(waited.status, `${waited.stdout}\n${waited.stderr}`).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const logBefore = readFileSync(world.logFile, "utf8");
    await host();
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const passLog = readFileSync(world.logFile, "utf8").slice(logBefore.length);
    expect(tellCalls(passLog).filter((c) => c.header.includes(`env=acme/${leadSeat} `))).toEqual(
      [],
    );
    return { world, cosSeat, leadSeat, answerJson, host };
  });
  it("tells the lead nothing and marks no case stuck while its consult waits on an open escalation", async () => {
    await consultWaiting();
  });

  it("wakes the lead once with its consult when the waited escalation closes", async () => {
    const binPath = inject("telarBin");
    const { world, cosSeat, leadSeat, answerJson, host } = await consultWaiting();
    const closed = await answerJson("c-000004", cosSeat, "close", {
      _tag: "CloseRequest",
      reason: "Keep the helper.",
    });
    expect(closed.status, closed.stderr).toBe(0);
    const logBefore = readFileSync(world.logFile, "utf8");
    await host();
    expect(await stuckCases(binPath, world.config, world.home, world.env)).toEqual([]);
    const passLog = readFileSync(world.logFile, "utf8").slice(logBefore.length);
    const leadTells = tellCalls(passLog).filter((c) => c.header.includes(`env=acme/${leadSeat} `));
    expect(leadTells, passLog).toHaveLength(1);
    expect(leadTells[0]?.prompt).toContain("- lead owes `consult-answer` on case c-000003");
  });

  const T0 = "2026-12-02T12:00:00Z";
  const T1 = "2026-12-02T12:01:00Z";
  const T2 = "2026-12-02T12:02:00Z";
  const T3 = "2026-12-02T12:03:00Z";
  const T4 = "2026-12-02T12:04:00Z";
  const HEAD_GREEN = "aaaa1111bbbb2222";
  const HEAD_FAIL = "cccc3333dddd4444";

  const checkRunsByHead: Record<string, readonly Readonly<Record<string, unknown>>[]> = {
    [HEAD_GREEN]: [
      {
        id: 101,
        name: "build",
        status: "completed",
        conclusion: "success",
        started_at: T0,
        completed_at: T1,
      },
      {
        id: 102,
        name: "test",
        status: "completed",
        conclusion: "cancelled",
        started_at: T0,
        completed_at: T1,
      },
    ],
    [HEAD_FAIL]: [
      {
        id: 201,
        name: "build",
        status: "completed",
        conclusion: "success",
        started_at: T0,
        completed_at: T1,
      },
      {
        id: 202,
        name: "test",
        status: "completed",
        conclusion: "cancelled",
        started_at: T0,
        completed_at: T1,
      },
    ],
  };

  const ciAfter = checkpoint(async () => {
    const binPath = inject("telarBin");
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const checkRunsMatch = /^\/repos\/acme\/api\/commits\/([^/]+)\/check-runs$/.exec(
        url.pathname,
      );
      if (checkRunsMatch !== null) {
        const head = checkRunsMatch[1] ?? "";
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ check_runs: checkRunsByHead[head] ?? [] }));
        return;
      }
      if (/^\/repos\/acme\/api\/commits\/[^/]+\/status$/.test(url.pathname)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ statuses: [] }));
        return;
      }
      const pullsMatch = /^\/repos\/acme\/api\/commits\/([^/]+)\/pulls$/.exec(url.pathname);
      if (pullsMatch !== null) {
        const head = pullsMatch[1] ?? "";
        const prNumber = head === HEAD_GREEN ? 101 : head === HEAD_FAIL ? 102 : null;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            prNumber === null
              ? []
              : [
                  {
                    number: prNumber,
                    head: { sha: head },
                    base: { ref: "main" },
                    state: "open",
                  },
                ],
          ),
        );
        return;
      }
      const prDetailMatch = /^\/repos\/acme\/api\/pulls\/(101|102)$/.exec(url.pathname);
      if (prDetailMatch !== null) {
        const prNum = Number(prDetailMatch[1]);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            number: prNum,
            state: "open",
            head: { sha: prNum === 101 ? HEAD_GREEN : HEAD_FAIL },
            base: { ref: "main", sha: "0000000000000000000000000000000000000000" },
            mergeable: true,
            mergeable_state: "clean",
          }),
        );
        return;
      }
      if (/^\/repos\/acme\/api\/pulls\/(101|102)\/files$/.test(url.pathname)) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/fix.ts", additions: 15, deletions: 5, changes: 20 }]),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });

    try {
      const rawAddress = server.address();
      if (rawAddress === null || typeof rawAddress === "string") {
        throw new Error("expected TCP server address");
      }
      const authority = `127.0.0.1:${String(rawAddress.port)}`;

      const root = path.join(scratch, "host-ci-after-floor");
      const installDir = path.join(root, "installation");
      const teamDir = path.join(root, "acme");
      const home = path.join(root, "home");
      mkdirSync(teamDir, { recursive: true });
      mkdirSync(home, { recursive: true });
      cpSync(INSTALL_DIR, installDir, { recursive: true });

      const baseBundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
      const exportIdx = baseBundle.lastIndexOf("export{");
      expect(exportIdx).toBeGreaterThan(0);
      const exportClause = baseBundle.slice(exportIdx);
      const callId = /([$\w]+)\s+as\s+call\b/.exec(exportClause)?.[1];
      const declareId = /([$\w]+)\s+as\s+declare\b/.exec(exportClause)?.[1];
      const guildId = /([$\w]+)\s+as\s+guild\b/.exec(exportClause)?.[1];
      expect(callId).toBeDefined();
      expect(declareId).toBeDefined();
      expect(guildId).toBeDefined();
      const patchedBundle = `${baseBundle.slice(0, exportIdx)}
function __patchSpec(spec) {
  const out = JSON.parse(JSON.stringify(spec));
  for (const checkName of ["ci.green", "github.merged", "result.prod-size"]) {
    const obs = out.checks[checkName]?.observe;
    if (obs && typeof obs.params === "object" && obs.params !== null) {
      obs.params.apiScheme = "http";
      obs.params.apiAuthority = ${JSON.stringify(authority)};
    }
  }
  for (const grantKey of ["telar.std", "guild"]) {
    const grant = out.roster.grants[grantKey];
    if (grant) {
      grant.network.push({
        scheme: "http",
        authority: ${JSON.stringify(authority)},
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      });
    }
  }
  return out;
}
const __call = (req) => {
  const res = ${callId ?? ""}(req);
  if (req && req.point === "install:spec" && res && res.type === "answer") {
    return { ...res, value: __patchSpec(res.value) };
  }
  return res;
};
const __guild = Object.freeze({
  ...${guildId ?? ""},
  config: (input) => {
    const cfg = ${guildId ?? ""}.config(input);
    return cfg && typeof cfg === "object" && "spec" in cfg && cfg.spec !== undefined
      ? { ...cfg, spec: __patchSpec(cfg.spec) }
      : cfg;
  },
});
export { __call as call, ${declareId ?? ""} as declare, __guild as guild };
`;
      writeFileSync(path.join(installDir, "local-installation.mjs"), patchedBundle, "utf8");

      writeFileSync(
        path.join(teamDir, "telar.config.ts"),
        `import { guild } from "../installation/local-installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build", "test"] },
        },
      ],
      doneWhen: "API checks pass",
      productionReady: false,
    },
  ],
  initialCases: [
    {
      project: "api-proj",
      title: "Stale then green rerun",
      doneWhen: "Merges cleanly after stale cancelled run",
      subtraction: "Drop obsolete flag",
    },
    {
      project: "api-proj",
      title: "Stale then genuinely new failure",
      doneWhen: "Re-enters ci-failed on new failure after floor",
      subtraction: "Drop obsolete helper",
    },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
        "utf8",
      );

      const updated = await runTelar(binPath, ["update"], teamDir, home);
      expect(updated.status, updated.stderr).toBe(0);

      const hostOnce = async () => {
        const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
        expect(res.status, res.stderr).toBe(0);
      };
      const statusJson = async () => {
        const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
        expect(res.status, res.stderr).toBe(0);
        const view = parseStatusView(res);
        const parsed: unknown = JSON.parse(res.stdout);
        const rawWaiting =
          isJsonRecord(parsed) && Array.isArray(parsed["waiting"]) ? parsed["waiting"] : [];
        return { ...view, waiting: rawWaiting };
      };
      const showSeat = async (seat: string) => {
        const res = await runTelar(binPath, ["show", "--json", "--full"], teamDir, home, {
          TELAR_SEAT: `acme/${seat}`,
        });
        expect(res.status, res.stderr).toBe(0);
        const parsed: unknown = JSON.parse(res.stdout);
        if (!isJsonRecord(parsed)) throw new Error(`not a seat view: ${res.stdout}`);
        const rawCases = Array.isArray(parsed["cases"]) ? parsed["cases"] : [];
        const rawDebts = Array.isArray(parsed["debts"]) ? parsed["debts"] : [];
        const cases = rawCases.filter(isJsonRecord).map((c) => ({
          id: String(c["case"]),
          protocol: String(c["protocol"]),
          state: String(c["state"]),
          parent: typeof c["parent"] === "string" ? c["parent"] : null,
        }));
        const debts = rawDebts.filter(isJsonRecord).map((d) => ({
          case: String(d["case"]),
          shape: String(d["shape"]),
          waiting: d["waiting"] === true,
        }));
        return { cases, debts };
      };
      const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
        const p = path.join(root, `${name}.json`);
        writeFileSync(p, JSON.stringify(payload), "utf8");
        return runTelar(binPath, ["answer", caseId, p], teamDir, home, {
          TELAR_SEAT: `acme/${seat}`,
        });
      };

      const findSeatForCase = async (
        seats: readonly { readonly seat: string; readonly role: string }[],
        role: string,
        caseId: string,
      ) => {
        for (const s of seats.filter((entry) => entry.role === role)) {
          const sv = await showSeat(s.seat);
          if (sv.debts.some((debt) => debt.case === caseId)) return s.seat;
        }
        return "";
      };

      // Drive both outcomes in lockstep to merging so the host runs only 4 setup passes total.
      await hostOnce();
      const st1 = await statusJson();
      const archSeat = seatOf(st1, "architect");
      const designPayload = {
        _tag: "Design",
        decisions: [],
        summary: "Small targeted fix",
        removes: "Dead code",
        plan: [{ title: "Fix issue", estLines: 20 }],
        estimatedLines: 20,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Existing behavior outside the change stays the same"],
        outOfScope: [],
      };
      for (const caseId of ["c-000002", "c-000003"] as const) {
        const d = await answerJson(caseId, archSeat, `${caseId}-design`, designPayload);
        expect(d.status, d.stderr).toBe(0);
      }

      await hostOnce();
      const st2 = await statusJson();
      const leadSeat = seatOf(st2, "lead");
      for (const caseId of ["c-000002", "c-000003"] as const) {
        const g = await answerJson(caseId, leadSeat, `${caseId}-go`, { _tag: "Go", decisions: [] });
        expect(g.status, g.stderr).toBe(0);
      }

      await hostOnce();
      const st3 = await statusJson();
      const builders = st3.seats.filter((s) => s.role === "builder");
      const b1Seat = await findSeatForCase(builders, "builder", "c-000002");
      const b2Seat = builders.find((s) => s.seat !== b1Seat)?.seat ?? "";
      expect(b1Seat).not.toBe("");
      expect(b2Seat).not.toBe("");
      const b1 = await answerJson("c-000002", b1Seat, "c2-built", {
        _tag: "Built",
        decisions: [],
        repo: "api",
        head: HEAD_GREEN,
        prodChangedLines: 20,
        totalChangedLines: 20,
        realStartCheck: { command: "just check", result: "passed" },
        removedLines: 5,
      });
      expect(b1.status, b1.stderr).toBe(0);
      const b2 = await answerJson("c-000003", b2Seat, "c3-built", {
        _tag: "Built",
        decisions: [],
        repo: "api",
        head: HEAD_FAIL,
        prodChangedLines: 20,
        totalChangedLines: 20,
        realStartCheck: { command: "just check", result: "passed" },
        removedLines: 5,
      });
      expect(b2.status, b2.stderr).toBe(0);

      await hostOnce();
      const leadReadingView = await showSeat(leadSeat);
      const r1Id =
        leadReadingView.cases.find((c) => c.protocol === "reading" && c.parent === "c-000002")
          ?.id ?? "";
      const r2Id =
        leadReadingView.cases.find((c) => c.protocol === "reading" && c.parent === "c-000003")
          ?.id ?? "";
      expect(r1Id).not.toBe("");
      expect(r2Id).not.toBe("");
      const st4 = await statusJson();
      const reviewers = st4.seats.filter((s) => s.role === "reviewer");
      const rev1Seat = await findSeatForCase(reviewers, "reviewer", r1Id);
      const rev2Seat = reviewers.find((s) => s.seat !== rev1Seat)?.seat ?? "";
      expect(rev1Seat).not.toBe("");
      expect(rev2Seat).not.toBe("");
      const readyPayload = { _tag: "Ready", findings: [], testFindings: [], priorResolutions: [] };
      const r1 = await answerJson(r1Id, rev1Seat, "r1-ready", readyPayload);
      expect(r1.status, r1.stderr).toBe(0);
      const r2 = await answerJson(r2Id, rev2Seat, "r2-ready", readyPayload);
      expect(r2.status, r2.stderr).toBe(0);

      for (const caseId of ["c-000002", "c-000003"] as const) {
        const acc = await answerJson(caseId, leadSeat, `${caseId}-accept`, {
          _tag: "Accept",
          decisions: [],
        });
        expect(acc.status, acc.stderr).toBe(0);
      }
      return { server, teamDir, home, leadSeat, hostOnce, statusJson, showSeat, answerJson };
    } catch (error) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      throw error;
    }
  });
  it("drives two outcomes on one repo to merging behind required checks", async () => {
    await ciAfter();
  }, 30_000);

  it("ignores stale cancelled CI runs after RetryCi { after } across host passes, recovers to Merge without a second RetryCi, and still catches genuinely new failures", async () => {
    const binPath = inject("telarBin");
    const { server, teamDir, home, leadSeat, hostOnce, statusJson, showSeat, answerJson } =
      await ciAfter();
    try {
      // Initial poll: both outcomes see cancelled (T1) and auto-transition merging -> ci-failed.
      await hostOnce();
      const afterInitialFail = await showSeat(leadSeat);
      expect(afterInitialFail.cases.find((c) => c.id === "c-000002")?.state).toBe("ci-failed");
      expect(afterInitialFail.cases.find((c) => c.id === "c-000003")?.state).toBe("ci-failed");
      expect(afterInitialFail.debts.find((d) => d.case === "c-000002" && d.waiting)).toMatchObject({
        shape: "outcome-lead-answer",
        waiting: true,
      });

      // Malformed RetryCi.after values must be refused before transitioning, leaving ciAfter ""
      // and retry count at 0 so the subsequent valid RetryCi still succeeds on attempt 1 of 3.
      for (const [tag, badAfter] of [
        ["bad-missing-z", "2026-12-02 14:00"],
        ["bad-calendar", "2026-02-30T00:00:00Z"],
      ] as const) {
        const refused = await answerJson("c-000002", leadSeat, `s1-retry-${tag}`, {
          _tag: "RetryCi",
          after: badAfter,
        });
        expect(refused.status).not.toBe(0);
        expect(JSON.parse(refused.stdout)).toMatchObject({
          code: "INVALID_ANSWER_SHAPE",
          fields: [{ code: "validator:telar.std/iso-utc/1", path: "/after" }],
        });
      }
      const afterRefusals = await showSeat(leadSeat);
      const c2AfterRefusals = afterRefusals.cases.find((c) => c.id === "c-000002");
      expect(c2AfterRefusals?.state).toBe("ci-failed");
      const c2Case = await runTelar(
        binPath,
        ["case", "c-000002", "--data", "--json"],
        teamDir,
        home,
        {
          TELAR_SEAT: `acme/${leadSeat}`,
        },
      );
      expect(c2Case.status, c2Case.stderr).toBe(0);
      const c2CaseDoc: unknown = JSON.parse(c2Case.stdout);
      const c2Data =
        isJsonRecord(c2CaseDoc) && isJsonRecord(c2CaseDoc["data"]) ? c2CaseDoc["data"] : undefined;
      expect(c2Data?.["ciAfter"]).toBe("");
      const trailPath = path.join(home, ".local", "share", "telar", "acme", "trail.sqlite");
      const countRetries = () => {
        const db = new DatabaseSync(trailPath, { readOnly: true });
        const row = db
          .prepare(
            "SELECT COUNT(*) AS n FROM facts WHERE case_id = 'c-000002' AND kind = 'step-taken' AND json_extract(payload, '$.from') = 'ci-failed' AND json_extract(payload, '$.to') = 'merging'",
          )
          .get();
        db.close();
        return row?.["n"];
      };
      expect(countRetries()).toBe(0);

      // Lead answers RetryCi { after: T2 } on both outcomes (T2 > T1).
      const retry1 = await answerJson("c-000002", leadSeat, "s1-retry", {
        _tag: "RetryCi",
        after: T2,
      });
      expect(retry1.status, retry1.stderr).toBe(0);
      const retry2 = await answerJson("c-000003", leadSeat, "s2-retry", {
        _tag: "RetryCi",
        after: T2,
      });
      expect(retry2.status, retry2.stderr).toBe(0);

      // Pass 1: fake GitHub STILL returns ONLY the old stale cancelled run (completed_at: T1 <= T2).
      // Both outcomes must stay in merging, awaiting ci.green with after: T2, without burning a retry.
      await hostOnce();
      const afterStale = await showSeat(leadSeat);
      expect(afterStale.cases.find((c) => c.id === "c-000002")?.state).toBe("merging");
      expect(afterStale.cases.find((c) => c.id === "c-000003")?.state).toBe("merging");
      const statusAfterStale = await statusJson();
      expect(statusAfterStale.waiting).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ case: "c-000002", state: "merging" }),
          expect.objectContaining({ case: "c-000003", state: "merging" }),
        ]),
      );
      for (const [caseId, expectedHead] of [
        ["c-000002", HEAD_GREEN],
        ["c-000003", HEAD_FAIL],
      ] as const) {
        const caseRes = await runTelar(
          binPath,
          ["case", caseId, "--data", "--json"],
          teamDir,
          home,
        );
        expect(caseRes.status, caseRes.stderr).toBe(0);
        const caseDoc: unknown = JSON.parse(caseRes.stdout);
        expect(caseDoc).toMatchObject({
          case: caseId,
          state: "merging",
          data: { repo: "api", head: expectedHead, ciAfter: T2 },
        });
        const nextSteps =
          isJsonRecord(caseDoc) && Array.isArray(caseDoc["nextSteps"]) ? caseDoc["nextSteps"] : [];
        const hasPendingCiGreen = nextSteps.some(
          (st) =>
            isJsonRecord(st) &&
            Array.isArray(st["needs"]) &&
            st["needs"].some(
              (n) =>
                isJsonRecord(n) &&
                n["kind"] === "check" &&
                n["status"] === "pending" &&
                typeof n["detail"] === "string" &&
                n["detail"].includes("ci.green"),
            ),
        );
        expect(hasPendingCiGreen, caseRes.stdout).toBe(true);
      }

      // Pass 2: Sequence 1 has a new pending rerun (started_at: T3 > T2);
      // Sequence 2 has a genuinely NEW failed rerun (completed_at: T4 > T2).
      checkRunsByHead[HEAD_GREEN] = [
        ...(checkRunsByHead[HEAD_GREEN] ?? []),
        {
          id: 103,
          name: "test",
          status: "in_progress",
          conclusion: null,
          started_at: T3,
          completed_at: null,
        },
      ];
      checkRunsByHead[HEAD_FAIL] = [
        ...(checkRunsByHead[HEAD_FAIL] ?? []),
        {
          id: 203,
          name: "test",
          status: "completed",
          conclusion: "failure",
          started_at: T3,
          completed_at: T4,
        },
      ];
      await hostOnce();
      const afterPass2 = await showSeat(leadSeat);
      expect(afterPass2.cases.find((c) => c.id === "c-000002")?.state).toBe("merging");
      expect(afterPass2.cases.find((c) => c.id === "c-000003")?.state).toBe("ci-failed");
      expect(afterPass2.debts.find((d) => d.case === "c-000003" && d.waiting)).toMatchObject({
        shape: "outcome-lead-answer",
        waiting: true,
      });

      // Pass 3: Sequence 1's new rerun finishes green -> ci.green = true, lead wakes for Merge
      // WITHOUT any second RetryCi.
      checkRunsByHead[HEAD_GREEN] = [
        {
          id: 101,
          name: "build",
          status: "completed",
          conclusion: "success",
          started_at: T0,
          completed_at: T1,
        },
        {
          id: 102,
          name: "test",
          status: "completed",
          conclusion: "cancelled",
          started_at: T0,
          completed_at: T1,
        },
        {
          id: 103,
          name: "test",
          status: "completed",
          conclusion: "success",
          started_at: T3,
          completed_at: T4,
        },
      ];
      await hostOnce();
      const afterPass3 = await showSeat(leadSeat);
      expect(afterPass3.cases.find((c) => c.id === "c-000002")?.state).toBe("merging");
      expect(afterPass3.debts.find((d) => d.case === "c-000002" && d.waiting)).toMatchObject({
        shape: "outcome-lead-answer",
        waiting: true,
      });

      const merged = await answerJson("c-000002", leadSeat, "s1-merge", {
        _tag: "Merge",
        decisions: [],
      });
      expect(merged.status, merged.stderr).toBe(0);
      const afterMerge = await showSeat(leadSeat);
      expect(afterMerge.cases.find((c) => c.id === "c-000002")?.state).toBe("merge-requested");

      // Confirm only 1 retry-ci step was taken on c-000002 and trail replays cleanly.
      expect(countRetries()).toBe(1);

      const replayed = await runTelar(binPath, ["replay"], teamDir, home);
      expect(replayed.status, replayed.stderr).toBe(0);
    } finally {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    }
  }, 30_000);

  const rotationReopened = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "r8-f2-rotation-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    git(originDir, "commit", "-q", "--allow-empty", "-m", "initial");

    const world = openingWorld("host-r8-f2-builder-rotation", [], checkedRoot);
    const seqFile = path.join(world.root, "bb-seq.txt");
    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logDir = path.join(world.root, "thread-logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(updatedAtFile, "1796200000000", "utf8");

    const writeThreadLog = (threadId: string, events: readonly object[]) => {
      writeFileSync(path.join(logDir, `${threadId}.json`), JSON.stringify(events), "utf8");
    };
    writeThreadLog("thread-1", [
      {
        id: "e1",
        seq: 1,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796200001000,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 2,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796200009000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          status: "completed",
          usage: {
            inputTokens: 100_000,
            outputTokens: 15_000,
            cacheReadTokens: 4_200_000,
            costUsd: 5.73,
            model: "claude-opus-4-6",
          },
        },
      },
    ]);
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_DIR=${JSON.stringify(logDir)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    printf 'SPAWN id=thread-%s env=%s args=%s\\n' "$n" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"id":"thread-%s"}\\n' "$n"
    ;;
  "thread tell")
    printf 'TELL id=%s env=%s args=%s\\n' "$3" "\${TELAR_SEAT:-}" "$*" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do
      printf '  %s\\n' "$line" >> "$LOG"
    done
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    printf 'LIST args=%s\\n' "$*" >> "$LOG"
    printf '[]\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796200000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    printf 'LOG id=%s args=%s\\n' "$3" "$*" >> "$LOG"
    if [ -f "$LOG_DIR/$3.json" ]; then
      cat "$LOG_DIR/$3.json"
    else
      printf '[]'
    fi
    printf '\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "storefront",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
              },
            ],
            doneWhen: "storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "In-worktree compaction outcome",
            doneWhen: "Builder compacts cleanly on reopen without losing worktree edits",
            subtraction: "Drop redundant prompt replay.",
          },
        ],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            architect: { manual: true },
            lead: { manual: true },
            reviewer: { manual: true },
            user: { manual: true },
            builder: { runner: "guild/runner/bb/1" },
          },
        },
        ...idleCompactionRouting("builder"),
      }),
    );

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusView = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };

    // Pass 1: open outcome; architect designs.
    await hostOnce();
    const archSeat = seatOf(await statusView(), "architect");
    const designed = await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Targeted compaction test change",
      removes: "Old code",
      plan: [{ title: "Edit storefront", estLines: 15 }],
      estimatedLines: 15,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(designed.status, designed.stderr).toBe(0);

    // Pass 2: lead answers Go.
    await hostOnce();
    const leadSeat = seatOf(await statusView(), "lead");
    const went = await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    expect(went.status, went.stderr).toBe(0);

    // Pass 3: host spawns builder on thread-1 in its dedicated worktree.
    await hostOnce();
    const builderSeat = seatOf(await statusView(), "builder");
    const worktreeDir = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "workspaces",
      builderSeat,
      "storefront",
    );
    expect(existsSync(worktreeDir)).toBe(true);

    // Builder creates a custom PR branch, makes a commit, and leaves an uncommitted dirty edit.
    git(worktreeDir, "checkout", "-q", "-b", "feat/custom-r8-branch");
    writeFileSync(path.join(worktreeDir, "round1.txt"), "round-1-committed\n", "utf8");
    git(worktreeDir, "add", "round1.txt");
    git(worktreeDir, "commit", "-q", "-m", "round 1 commit");
    const head1 = git(worktreeDir, "rev-parse", "HEAD");
    writeFileSync(path.join(worktreeDir, "dirty.txt"), "keep-me-across-rotation\n", "utf8");

    // Builder submits Round 1 Built and thread-1 goes idle.
    const built1 = await answerJson("c-000002", builderSeat, "built-1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head1,
      prodChangedLines: 15,
      totalChangedLines: 15,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    expect(built1.status, built1.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796200010000", "utf8");

    // Pass 4: host polls thread-1 (idle) -> commits $5.73, opens reading.
    await hostOnce();
    const view4 = await statusView();
    const reviewerSeat = seatOf(view4, "reviewer");
    const leadShow = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: `acme/${leadSeat}`,
      },
    );
    const leadShowJson: unknown = JSON.parse(leadShow.stdout);
    const rawReadingId =
      isJsonRecord(leadShowJson) && Array.isArray(leadShowJson["cases"])
        ? leadShowJson["cases"].find(
            (c): c is Readonly<Record<string, unknown>> =>
              isJsonRecord(c) && c["protocol"] === "reading",
          )?.["case"]
        : undefined;
    const readingCaseId = typeof rawReadingId === "string" ? rawReadingId : "";
    expect(readingCaseId).not.toBe("");

    // Reviewer reopens, Lead reopens -> builder owes Round 2 fix.
    const finding = {
      title: "Edge case missing in handler",
      detail: "Empty input path throws instead of returning a typed error",
      evidence: [],
    };
    const reopened = await answerJson(readingCaseId, reviewerSeat, "rev-reopen", {
      _tag: "Reopen",
      findings: [finding],
      testFindings: [],
      priorResolutions: [],
    });
    expect(reopened.status, reopened.stderr).toBe(0);
    const leadReopen = await answerJson("c-000002", leadSeat, "lead-reopen", {
      _tag: "Reopen",
      decisions: [],
      findings: [finding],
      recheck: "reviewer",
    });
    expect(leadReopen.status, leadReopen.stderr).toBe(0);
    return {
      world,
      git,
      worktreeDir,
      builderSeat,
      updatedAtFile,
      writeThreadLog,
      answerJson,
      hostOnce,
    };
  });
  it("reopens a builder's round 1 in its custom-branch worktree through the reviewer and the lead", async () => {
    await rotationReopened();
  }, 30_000);

  it("compacts the builder's thread idle past its cache TTL across reopen rounds via telar host --once, preserving custom branch, dirty edits, cumulative USD, and REPLAY_OK", async () => {
    const binPath = inject("telarBin");
    const {
      world,
      git,
      worktreeDir,
      builderSeat,
      updatedAtFile,
      writeThreadLog,
      answerJson,
      hostOnce,
    } = await rotationReopened();
    // Pass 5: host wakes the builder idle past its cache TTL -> compacts thread-1 and tells it.
    const logBeforeCompact = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const compactSlice = readFileSync(world.logFile, "utf8").slice(logBeforeCompact.length);
    expect(compactSlice).toContain(`TELL id=thread-1 env=acme/${builderSeat}`);
    expect(compactSlice).toContain("--compact-first");
    expect(compactSlice).toMatch(
      /continuing on the same thread after compaction \(idle=\d+m>=ttl=1m\)/,
    );
    expect(compactSlice).not.toContain("SPAWN");
    expect(compactSlice).not.toContain("STOP id=thread-1");
    expect(compactSlice).not.toContain("ARCHIVE id=thread-1");

    // Custom branch, Round 1 commit, and dirty uncommitted edit are 100% preserved!
    expect(git(worktreeDir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("feat/custom-r8-branch");
    expect(readFileSync(path.join(worktreeDir, "dirty.txt"), "utf8")).toBe(
      "keep-me-across-rotation\n",
    );

    // Intermediate working poll on thread-1 must NOT spawn or lose binding.
    writeFileSync(world.stateFile, "active", "utf8");
    const logBeforeWorking = readFileSync(world.logFile, "utf8");
    await hostOnce();
    expect(readFileSync(world.logFile, "utf8").slice(logBeforeWorking.length)).not.toContain(
      "SPAWN",
    );

    // The compacted thread runs Round 2 as its second turn.
    writeThreadLog("thread-1", [
      {
        id: "e1",
        seq: 1,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796200001000,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 2,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796200009000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          status: "completed",
          usage: {
            inputTokens: 100_000,
            outputTokens: 15_000,
            cacheReadTokens: 4_200_000,
            costUsd: 5.73,
            model: "claude-opus-4-6",
          },
        },
      },
      {
        id: "e3",
        seq: 3,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: 1796200101000,
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        id: "e4",
        seq: 4,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: 1796200109000,
        scope: { kind: "turn", turnId: "t2" },
        data: {
          status: "completed",
          usage: {
            inputTokens: 20_000,
            outputTokens: 4_000,
            cacheReadTokens: 250_000,
            costUsd: 1.15,
            model: "claude-opus-4-6",
          },
        },
      },
    ]);

    // Builder finishes Round 2 on thread-1 -> idle poll commits $1.15 on thread-1.
    writeFileSync(path.join(worktreeDir, "round2.txt"), "round-2-fix\n", "utf8");
    git(worktreeDir, "add", "round2.txt");
    git(worktreeDir, "commit", "-q", "-m", "round 2 fix");
    const head2 = git(worktreeDir, "rev-parse", "HEAD");
    const built2 = await answerJson("c-000002", builderSeat, "built-2", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head2,
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 0,
    });
    expect(built2.status, built2.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796200110000", "utf8");
    await hostOnce();

    // Verify trail.sqlite kept holder.thread = thread-1 with no rotation, recorded BOTH turns' USD
    // ($5.73 + $1.15 = $6.88), and passes telar replay cleanly.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const boundRows = db
      .prepare(
        "SELECT json_extract(payload, '$.holder.thread') AS thread, json_extract(payload, '$.holder.rotations') AS rot FROM facts WHERE kind = 'seat-bound' AND json_extract(payload, '$.seat_id') = ? ORDER BY seq ASC",
      )
      .all(builderSeat);
    db.close();
    const lastBound = boundRows.at(-1);
    expect(lastBound?.["thread"]).toBe("thread-1");
    expect(lastBound?.["rot"]).toBeNull();

    const costs = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(costs.status, costs.stderr).toBe(0);
    const parsedCosts: unknown = JSON.parse(costs.stdout);
    const costRows = Array.isArray(parsedCosts)
      ? parsedCosts
      : isJsonRecord(parsedCosts) && Array.isArray(parsedCosts["rows"])
        ? parsedCosts["rows"]
        : [];
    const usdValues = costRows
      .filter(
        (r): r is Readonly<Record<string, unknown>> => isJsonRecord(r) && r["measure"] === "usd",
      )
      .map((r) => Number(r["value"]));
    expect(usdValues.reduce((a, b) => a + b, 0)).toBeCloseTo(6.88, 6);

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 30_000);

  it("delivers a maintainer word sent with telar send to the lead, whose owing thread continues and shows it unread", async () => {
    const binPath = inject("telarBin");
    const outcome = {
      project: "storefront",
      title: "Word survives rotation",
      doneWhen: "The lead reads the maintainer's word",
      subtraction: "Drop stored thread ids.",
    };
    const seating = {
      runner: "guild/runner/bb/1",
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        architect: { manual: true },
        builder: { manual: true },
        reviewer: { manual: true },
        user: { manual: true },
        maintainer: { manual: true },
        lead: { runner: "guild/runner/bb/1" },
      },
    };
    const originDir = path.join(scratch, "word-rotation-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
    execFileSync("git", ["init", "-q", "-b", "main"], { cwd: originDir, env: gitEnv });
    execFileSync(
      "git",
      ["-c", "user.name=Guild Test", "-c", "user.email=guild@example.com"].concat([
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "initial",
      ]),
      { cwd: originDir, env: gitEnv },
    );
    const world = openingWorld("host-word-rotation", [], checkedRoot);
    const [storefront] = ACME_CONFIG.projects;
    const repo = { ...storefront.repos[0], remote: originDir };
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        projects: [{ ...storefront, repos: [repo] }],
        initialCases: [outcome],
        seating,
        ...idleCompactionRouting("lead"),
      }),
    );
    const seqFile = path.join(world.root, "bb-seq.txt");
    const logDir = path.join(world.root, "thread-logs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(
      path.join(logDir, "thread-1.json"),
      JSON.stringify([
        {
          id: "e1",
          seq: 1,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796200001000,
          scope: { kind: "turn", turnId: "t1" },
          data: {},
        },
        {
          id: "e2",
          seq: 2,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796200009000,
          scope: { kind: "turn", turnId: "t1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );
    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
LOG_DIR=${JSON.stringify(logDir)}
case "\${1:-} \${2:-}" in
  "project create") printf '{"id":"proj_fake_1"}\\n' ;;
  "thread spawn")
    n=$(($(cat "$SEQ") + 1))
    printf '%s' "$n" > "$SEQ"
    printf 'SPAWN id=thread-%s env=%s\\n' "$n" "\${TELAR_SEAT:-}" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do printf '  %s\\n' "$line" >> "$LOG"; done
    printf '{"id":"thread-%s"}\\n' "$n"
    ;;
  "thread tell")
    printf 'TELL id=%s env=%s\\n' "$3" "\${TELAR_SEAT:-}" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do printf '  %s\\n' "$line" >> "$LOG"; done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796200000000,"updatedAt":1796200010000,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread log")
    if [ -f "$LOG_DIR/$3.json" ]; then cat "$LOG_DIR/$3.json"; else printf '[]'; fi
    printf '\\n'
    ;;
  "thread stop") printf 'STOP id=%s\\n' "$3" >> "$LOG"; printf '{"ok":true}\\n' ;;
  "thread archive") printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"; printf '{"ok":true}\\n' ;;
  *) exit 0 ;;
esac
`,
    );
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusView = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };

    // The architect designs, so the runner-seated lead owes Go and its first thread spawns.
    await hostOnce();
    const designPath = path.join(world.root, "design.json");
    writeFileSync(
      designPath,
      JSON.stringify({
        _tag: "Design",
        decisions: [],
        summary: "Word survives rotation",
        removes: "Stored thread ids",
        plan: [{ title: "Send a word", estLines: 5 }],
        estimatedLines: 5,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["A word never moves a case"],
        outOfScope: [],
      }),
    );
    const archSeat = seatOf(await statusView(), "architect");
    const designed = await runTelar(
      binPath,
      ["answer", "c-000002", designPath],
      world.config,
      world.home,
      { ...world.env, TELAR_SEAT: `acme/${archSeat}` },
    );
    expect(designed.status, designed.stderr).toBe(0);
    await hostOnce();
    const leadSeat = seatOf(await statusView(), "lead");
    expect(readFileSync(world.logFile, "utf8")).toContain(`SPAWN id=thread-1 env=acme/${leadSeat}`);

    // The maintainer sends a word while thread-1 is still working on its turn.
    const word = {
      headline: "Builder runs stopped overnight",
      context: "The runner parked the builder while two test runs were still going.",
      ask: "Restart the runs or reopen the build?",
      options: [
        { id: "restart", label: "Restart the runs", consequence: "The build resumes as it was." },
        { id: "reopen", label: "Reopen the build", consequence: "The builder starts again." },
      ],
      recommendation: { optionId: "restart", reason: "The edits are intact." },
      evidence: [],
      urgency: "normal",
    };
    const wordPath = path.join(world.root, "word.json");
    writeFileSync(wordPath, JSON.stringify({ to: "lead", kind: "word", payload: { brief: word } }));
    const sent = await runTelar(
      binPath,
      ["send", "c-000002", wordPath, "--as", "maintainer"],
      world.config,
      world.home,
      world.env,
    );
    expect(sent.status, sent.stderr).toBe(0);

    // thread-1 ends its turn owing Go and goes idle past its cache lifetime. The wake is
    // continuing, so the host tells thread-1 instead of rotating the lead.
    writeFileSync(world.stateFile, "idle", "utf8");
    const before = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const slice = readFileSync(world.logFile, "utf8").slice(before.length);
    expect(slice).toContain(`TELL id=thread-1 env=acme/${leadSeat}`);
    expect(slice).not.toContain("SPAWN id=thread-2");
    expect(slice).not.toContain("STOP id=thread-1");
    expect(slice).toMatch(/unread word f-\d+ on case c-000002/);

    const shown = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${leadSeat}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    const leadView: unknown = JSON.parse(shown.stdout);
    const messages =
      isJsonRecord(leadView) && Array.isArray(leadView["unread"]) ? leadView["unread"] : [];
    expect(messages).toEqual([
      expect.objectContaining({ kind: "word", case: "c-000002", read: false }),
    ]);
  }, 30_000);

  const liveRouting = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("host-d2-routing-replay", [], checkedRoot);
    const seating = {
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        architect: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        user: { manual: true },
      },
    };
    const baseProjects = [
      {
        id: "storefront",
        area: "web",
        kinds: ["service"],
        repos: [
          {
            id: "storefront",
            remote: "https://github.com/acme/storefront.git",
            defaultBranch: "main",
            idealPath: "docs/ideal.md",
          },
        ],
        doneWhen: "Checkout tests pass",
        productionReady: false,
      },
    ];

    // 1. Verify guild.config + install:admit (in-memory and across JSON round-trip) and telar check
    // refuse non-enumerable and enumerable forbidden own keys in providerOptions and allowedAreas violations.
    for (const badKey of ["__proto__", "constructor"] as const) {
      const hiddenOpts: Record<string, string> = {};
      Object.defineProperty(hiddenOpts, badKey, { value: "x" });
      const badHostCfg = guild.config({
        name: "acme",
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            cap: 0.8,
            providerOptions: hiddenOpts,
          },
        ],
      });
      expect(
        badHostCfg.spec,
        `guild.config must omit spec for non-enumerable ${badKey}`,
      ).toBeUndefined();
      const roundTripped: unknown = JSON.parse(JSON.stringify(badHostCfg));
      const wireVariants: readonly (readonly [string, unknown])[] = [
        ["in-memory", badHostCfg],
        ["json-roundtrip", roundTripped],
      ];
      for (const [mode, wireCfg] of wireVariants) {
        const admitReply = call({
          type: "call",
          id: `hidden-${badKey}-${mode}`,
          point: "install:admit",
          args: { config: wireCfg },
        });
        expect(admitReply, `${badKey} (${mode})`).toMatchObject({
          type: "answer",
          value: [
            expect.objectContaining({
              path: "accounts[0].providerOptions",
              message: `providerOptions key "${badKey}" is forbidden`,
            }),
          ],
        });
      }
    }

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";
const hiddenProto: Record<string, string> = {};
Object.defineProperty(hiddenProto, "__proto__", { value: "x" });
export default guild.config({
  name: "acme",
  areas: [{ id: "web" }, { id: "infra" }],
  accounts: [
    {
      id: "infra-only",
      provider: "acp-claude-a",
      cap: 0.8,
      allowedAreas: ["infra"],
      providerOptions: hiddenProto,
    },
  ],
  projects: ${JSON.stringify(baseProjects)},
  routing: [
    { match: { project: "storefront" }, prefer: { account: "infra-only" } },
  ],
  seating: ${JSON.stringify(seating)},
});
`,
    );
    const badProtoCheck = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(badProtoCheck.status).not.toBe(0);
    expect(badProtoCheck.stdout).toContain("accounts[0].providerOptions");

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "infra-only",
            provider: "acp-claude-a",
            cap: 0.8,
            allowedAreas: ["infra"],
          },
        ],
        projects: baseProjects,
        routing: [{ match: { project: "storefront" }, prefer: { account: "infra-only" } }],
        seating,
      }),
    );
    const badAreaCheck = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(badAreaCheck.status).not.toBe(0);
    expect(badAreaCheck.stdout).toContain("routing[0].prefer.account");

    // 2. Write valid initial config with accounts[] (including providerOptions) and routing[].
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            defaultModel: "claude-opus-4-6",
            defaultEffort: "high",
            providerOptions: { mode: "bypassPermissions" },
            cap: 0.8,
            allowedAreas: ["web", "infra"],
            enabled: true,
          },
          {
            id: "backup",
            provider: "acp-claude-b",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "medium",
            cap: 0.6,
          },
        ],
        projects: baseProjects,
        routing: [
          {
            match: {},
            prefer: { account: "primary" },
            fallback: [{ account: "backup" }],
          },
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: "primary", model: "claude-opus-4-6", effort: "xhigh" },
          },
        ],
        seating,
      }),
    );

    const check1 = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(check1.status, check1.stderr).toBe(0);
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    return { world, seating, baseProjects };
  });
  it("refuses forbidden providerOptions keys and an area-violating route, then hosts a valid accounts[] and routing[] config", async () => {
    await liveRouting();
  }, 30_000);

  it("adopts live accounts[] and routing[] updates via rules-adopted, preserves providerOptions, and passes telar replay", async () => {
    const binPath = inject("telarBin");
    const { world, seating, baseProjects } = await liveRouting();
    // 3. Edit telar.config.ts live to change routing and account providerOptions/effort/enabled.
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        name: "acme",
        areas: [{ id: "web" }, { id: "infra" }],
        accounts: [
          {
            id: "primary",
            provider: "acp-claude-a",
            defaultModel: "claude-opus-4-6",
            defaultEffort: "max",
            providerOptions: { mode: "bypassPermissions", profile: "live" },
            cap: 0.8,
            allowedAreas: ["web", "infra"],
            enabled: false,
          },
          {
            id: "backup",
            provider: "acp-claude-b",
            defaultModel: "claude-sonnet-4-6",
            defaultEffort: "high",
            providerOptions: { mode: "bypassPermissions" },
            cap: 0.6,
            enabled: true,
          },
        ],
        projects: baseProjects,
        routing: [
          {
            match: {},
            prefer: { account: "backup", effort: "high" },
          },
          {
            match: { project: "storefront", role: "architect" },
            prefer: { account: "backup", model: "claude-sonnet-4-6", effort: "xhigh" },
            fallback: [{ account: "primary" }],
          },
        ],
        seating,
      }),
    );

    const check2 = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(check2.status, check2.stderr).toBe(0);
    expect(check2.stdout).toMatch(/^rules [0-9a-f]+ -> [0-9a-f]+$/m);
    expect(check2.stdout).not.toMatch(/^cases [0-9a-f]+ -> [0-9a-f]+$/m);

    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    // 4. Verify rules-adopted recorded the updated accounts (including providerOptions) and routing.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rulesRows = db
      .prepare(
        "SELECT json_extract(payload, '$.rules') AS hash FROM facts WHERE kind = 'rules-adopted' ORDER BY seq ASC",
      )
      .all();
    expect(rulesRows.length).toBeGreaterThanOrEqual(2);
    const firstHash = rulesRows[0]?.["hash"];
    const latestHash = rulesRows.at(-1)?.["hash"];
    expect(typeof firstHash).toBe("string");
    expect(typeof latestHash).toBe("string");
    expect(latestHash).not.toBe(firstHash);
    const latestArtifact = db
      .prepare("SELECT canonical_json FROM rules_artifacts WHERE rules_hash = ?")
      .get(String(latestHash));
    db.close();
    expect(typeof latestArtifact?.["canonical_json"]).toBe("string");
    const parsedLatest: unknown = JSON.parse(String(latestArtifact?.["canonical_json"]));
    expect(parsedLatest).toMatchObject({
      accounts: [
        {
          id: "primary",
          provider: "acp-claude-a",
          cap: 0.8,
          enabled: false,
          defaultModel: "claude-opus-4-6",
          defaultEffort: "max",
          providerOptions: { mode: "bypassPermissions", profile: "live" },
          allowedAreas: ["web", "infra"],
        },
        {
          id: "backup",
          provider: "acp-claude-b",
          cap: 0.6,
          enabled: true,
          defaultModel: "claude-sonnet-4-6",
          defaultEffort: "high",
          providerOptions: { mode: "bypassPermissions" },
        },
      ],
      routing: [
        {
          match: {},
          prefer: { account: "backup", effort: "high" },
        },
        {
          match: { project: "storefront", role: "architect" },
          prefer: { account: "backup", model: "claude-sonnet-4-6", effort: "xhigh" },
          fallback: [{ account: "primary" }],
        },
      ],
    });

    // 5. Replay trail and assert REPLAY_OK.
    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 30_000);

  it("D2 Tests 1-3: hot-switches architect provider in-worktree with output handoff & child reparenting, updates model/effort in-place, and routes blind reviewer via rules reload", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("host-d2-tests-1-to-3", [], checkedRoot);

    const originDir = path.join(world.root, "origin-storefront");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    writeFileSync(path.join(originDir, "README.md"), "# storefront\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");

    const seqFile = path.join(world.root, "bb-seq.txt");
    const updatedAtFile = path.join(world.root, "bb-updated.txt");
    const outputFile = path.join(world.root, "bb-output.txt");
    const threadProvidersFile = path.join(world.root, "bb-providers.tsv");
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(updatedAtFile, "1796300000000", "utf8");
    writeFileSync(outputFile, "Architect design decision line.\n".repeat(120), "utf8");
    writeFileSync(threadProvidersFile, "", "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
OUT_FILE=${JSON.stringify(outputFile)}
PROV_FILE=${JSON.stringify(threadProvidersFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "provider list")
    printf 'PROVIDER_LIST\\n' >> "$LOG"
    printf '[{"id":"acp-claude-1","available":true},{"id":"acp-claude-2","available":true}]\\n'
    ;;
  "thread spawn")
    n=$(( $(cat "$SEQ") + 1 ))
    printf '%s' "$n" > "$SEQ"
    id="thread-$n"
    prov="acp-claude-1"
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "--provider" ]; then prov="$arg"; fi
      prev="$arg"
    done
    printf '%s\\t%s\\n' "$id" "$prov" >> "$PROV_FILE"
    prompt="$(cat)"
    printf 'SPAWN id=%s args=%s\\n' "$id" "$*" >> "$LOG"
    printf '%s\\n' "$prompt" | sed 's/^/  /' >> "$LOG"
    printf '{"id":"%s"}\\n' "$id"
    ;;
  "thread update")
    printf 'UPDATE id=%s args=%s\\n' "$3" "$*" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread tell")
    msg="$(cat)"
    printf 'TELL id=%s\\n' "$3" >> "$LOG"
    printf '%s\\n' "$msg" | sed 's/^/  /' >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread output")
    printf 'OUTPUT id=%s\\n' "$3" >> "$LOG"
    cat "$OUT_FILE"
    ;;
  "thread list")
    printf 'LIST args=%s\\n' "$*" >> "$LOG"
    printf '[{"id":"child-live-1","parentThreadId":"thread-1","status":"active","archivedAt":null}]\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    prov="$(awk -F'\\t' -v id="$3" '$1==id {p=$2} END {print (p ? p : "acp-claude-1")}' "$PROV_FILE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"%s","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796300000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$prov" "$st" "$upd" "$st"
    ;;
  "thread log")
    printf '[]\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    const writeTeamConfig = (
      archPrefer: { account: string; model: string; effort: string },
      revPrefer: { account: string; model: string; effort: string },
    ) => {
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          name: "acme",
          defaults: { maxReopenRounds: 2 },
          areas: [{ id: "web" }],
          accounts: [
            {
              id: "claude-1",
              provider: "acp-claude-1",
              defaultModel: "opus",
              defaultEffort: "high",
              providerOptions: { mode: "bypassPermissions" },
              cap: 0.8,
              enabled: true,
            },
            {
              id: "claude-2",
              provider: "acp-claude-2",
              defaultModel: "opus",
              defaultEffort: "high",
              providerOptions: { mode: "bypassPermissions" },
              cap: 0.8,
              enabled: true,
            },
          ],
          projects: [
            {
              id: "storefront",
              area: "web",
              kinds: ["service"],
              repos: [
                {
                  id: "storefront",
                  remote: originDir,
                  defaultBranch: "main",
                  idealPath: "storefront",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "storefront tests pass",
              productionReady: false,
            },
          ],
          initialCases: [KICKOFF],
          routing: [
            { match: {}, prefer: { account: "claude-1" }, fallback: [{ account: "claude-2" }] },
            {
              match: { project: "storefront", role: "architect" },
              prefer: archPrefer,
              fallback: [{ account: archPrefer.account === "claude-1" ? "claude-2" : "claude-1" }],
            },
            { match: { role: "reviewer" }, prefer: revPrefer },
          ],
          seating: {
            runner: "guild/runner/bb/1",
            roles: {
              area: { manual: true },
              "chief-of-staff": { manual: true },
              lead: { manual: true },
              builder: { manual: true },
              user: { manual: true },
              architect: { runner: "guild/runner/bb/1" },
              reviewer: { runner: "guild/runner/bb/1" },
            },
          },
        }),
      );
    };

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusView = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };

    // Initial config: architect on claude-1 (opus, high), reviewer on claude-1.
    writeTeamConfig(
      { account: "claude-1", model: "opus", effort: "high" },
      { account: "claude-1", model: "opus", effort: "high" },
    );
    await hostOnce();
    const cosSeat = seatOf(await statusView(), "chief-of-staff");

    // Order #1 wakes architect on thread-1 (acp-claude-1) and creates its worktree.
    const ord1 = await answerJson("c-000002", cosSeat, "order-1", {
      _tag: "Order",
      decisions: [],
      project: "storefront",
      title: "Outcome 1",
      doneWhen: "Outcome 1 done",
      subtraction: "Remove old path",
    });
    expect(ord1.status, ord1.stderr).toBe(0);
    await hostOnce();
    const archSeat = seatOf(await statusView(), "architect");
    const archWorktree = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "workspaces",
      archSeat,
      "storefront",
    );
    expect(existsSync(archWorktree)).toBe(true);
    writeFileSync(path.join(archWorktree, "arch-dirty.md"), "keep-across-hot-switch\n", "utf8");

    // Architect finishes Design on Outcome 1 (c-000003) and thread-1 goes idle.
    const des1 = await answerJson("c-000003", archSeat, "design-1", {
      _tag: "Design",
      decisions: [],
      summary: "Design 1",
      removes: "Old code",
      plan: [{ title: "Step 1", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(des1.status, des1.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796300010000", "utf8");
    await hostOnce();

    // TEST 1: Hot account/provider switch via telar.config.ts reload (claude-1 -> claude-2).
    writeTeamConfig(
      { account: "claude-2", model: "opus", effort: "high" },
      { account: "claude-1", model: "opus", effort: "high" },
    );
    const ord2 = await answerJson("c-000002", cosSeat, "order-2", {
      _tag: "Order",
      decisions: [],
      project: "storefront",
      title: "Outcome 2",
      doneWhen: "Outcome 2 done",
      subtraction: "Remove old path 2",
    });
    expect(ord2.status, ord2.stderr).toBe(0);

    const logBeforeSwitch = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const switchSlice = readFileSync(world.logFile, "utf8").slice(logBeforeSwitch.length);
    expect(switchSlice).not.toContain("TELL id=thread-1");
    expect(switchSlice).toContain("OUTPUT id=thread-1");
    expect(switchSlice).toContain("SPAWN id=thread-2");
    expect(switchSlice).toContain("--provider acp-claude-2");
    expect(switchSlice).toContain(`--environment ${archWorktree}`);
    expect(switchSlice).toContain("Last reply from the previous thread:");
    expect(switchSlice).toContain("Architect design decision line.");
    expect(switchSlice).toContain(
      "UPDATE id=child-live-1 args=thread update child-live-1 --parent-thread thread-2 --json",
    );
    expect(switchSlice).toContain("STOP id=thread-1");
    expect(switchSlice).toContain("ARCHIVE id=thread-1");
    expect(switchSlice.indexOf("UPDATE id=child-live-1")).toBeLessThan(
      switchSlice.indexOf("ARCHIVE id=thread-1"),
    );
    expect(readFileSync(path.join(archWorktree, "arch-dirty.md"), "utf8")).toBe(
      "keep-across-hot-switch\n",
    );

    // Architect finishes Design on Outcome 2 (c-000004) and thread-2 goes idle.
    const des2 = await answerJson("c-000004", archSeat, "design-2", {
      _tag: "Design",
      decisions: [],
      summary: "Design 2",
      removes: "Old code 2",
      plan: [{ title: "Step 2", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    expect(des2.status, des2.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796300020000", "utf8");
    await hostOnce();

    // TEST 2: In-place model/effort change on same account (claude-2: opus/high -> sonnet/medium).
    writeTeamConfig(
      { account: "claude-2", model: "sonnet", effort: "medium" },
      { account: "claude-2", model: "sonnet", effort: "high" },
    );
    const ord3 = await answerJson("c-000002", cosSeat, "order-3", {
      _tag: "Order",
      decisions: [],
      project: "storefront",
      title: "Outcome 3",
      doneWhen: "Outcome 3 done",
      subtraction: "Remove old path 3",
    });
    expect(ord3.status, ord3.stderr).toBe(0);

    const logBeforeInPlace = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const inPlaceSlice = readFileSync(world.logFile, "utf8").slice(logBeforeInPlace.length);
    expect(inPlaceSlice).toContain(
      "UPDATE id=thread-2 args=thread update thread-2 --model sonnet --reasoning-level medium --json",
    );
    expect(inPlaceSlice).toContain("TELL id=thread-2");
    expect(inPlaceSlice).not.toContain("SPAWN");
    expect(inPlaceSlice).not.toContain("STOP");
    expect(inPlaceSlice).not.toContain("ARCHIVE");

    // TEST 3: Blind reviewer resolves updated route (claude-2) from unfiltered powers.read.rules().
    const leadSeat = seatOf(await statusView(), "lead");
    const went = await answerJson("c-000003", leadSeat, "go-1", { _tag: "Go", decisions: [] });
    expect(went.status, went.stderr).toBe(0);
    await hostOnce();
    const builderSeat = seatOf(await statusView(), "builder");
    const built = await answerJson("c-000003", builderSeat, "built-1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: git(originDir, "rev-parse", "HEAD"),
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 2,
    });
    expect(built.status, built.stderr).toBe(0);

    const logBeforeReviewer = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const revSlice = readFileSync(world.logFile, "utf8").slice(logBeforeReviewer.length);
    expect(revSlice).toContain("SPAWN id=thread-3");
    expect(revSlice).toContain("--provider acp-claude-2");
    expect(revSlice).toContain("--model sonnet");
    expect(revSlice).toContain("--reasoning-level high");

    // Confirm blind reviewer view is completely intact (sees only its reading and parent outcome, never conversation or sibling outcomes).
    const revSeat = seatOf(await statusView(), "reviewer");
    const revShow = await runTelar(
      binPath,
      ["show", "--json", "--full"],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: `acme/${revSeat}`,
      },
    );
    expect(revShow.status, revShow.stderr).toBe(0);
    const revShowParsed: unknown = JSON.parse(revShow.stdout);
    const revCases =
      isJsonRecord(revShowParsed) && Array.isArray(revShowParsed["cases"])
        ? revShowParsed["cases"]
            .filter((c): c is Readonly<Record<string, unknown>> => isJsonRecord(c))
            .map((c) => String(c["case"]))
        : [];
    expect(isJsonRecord(revShowParsed) ? revShowParsed["format"] : undefined).toBe("telar.show/2");
    expect(revCases).toEqual(["c-000003", "c-000006"]);
    expect(revShow.stdout).not.toContain("c-000004");
    expect(revShow.stdout).not.toContain("c-000005");

    // Verify SeatBound preserved same architect seat_id and trail replays cleanly.
    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const archBounds = db
      .prepare(
        "SELECT json_extract(payload, '$.holder.thread') AS thread, json_extract(payload, '$.holder.account') AS account, json_extract(payload, '$.holder.model') AS model, json_extract(payload, '$.holder.effort') AS effort FROM facts WHERE kind = 'seat-bound' AND json_extract(payload, '$.seat_id') = ? ORDER BY seq ASC",
      )
      .all(archSeat);
    db.close();
    expect(archBounds.at(-1)).toEqual({
      thread: "thread-2",
      account: "claude-2",
      model: "sonnet",
      effort: "medium",
    });

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 45_000);

  it("D2 Test 4: reactive quota failover preserves USD & worktree, stays sticky after cooldown, and surfaces NO_ELIGIBLE_ACCOUNT on exhaustion", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld("host-d2-test-4-failover", [], checkedRoot);

    const originDir = path.join(world.root, "origin-storefront");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    writeFileSync(path.join(originDir, "README.md"), "# storefront\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");

    const seqFile = path.join(world.root, "bb-seq.txt");
    const updatedAtFile = path.join(world.root, "bb-updated.txt");
    const showErrorFile = path.join(world.root, "bb-error.txt");
    const logDir = path.join(world.root, "bb-logs");
    const threadProvidersFile = path.join(world.root, "bb-providers.tsv");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(seqFile, "0", "utf8");
    writeFileSync(updatedAtFile, "1796400000000", "utf8");
    writeFileSync(showErrorFile, "", "utf8");
    writeFileSync(threadProvidersFile, "", "utf8");
    writeFileSync(
      path.join(logDir, "thread-1.json"),
      JSON.stringify([
        {
          id: "e1",
          seq: 1,
          type: "turn/started",
          createdAt: "2026-12-01T09:59:00.000Z",
          scope: { turnId: "t1" },
        },
        {
          id: "e2",
          seq: 2,
          type: "turn/usage",
          createdAt: "2026-12-01T09:59:30.000Z",
          scope: { turnId: "t1" },
          data: { inputTokens: 2000, outputTokens: 500, costUsd: 1.25 },
        },
        {
          id: "e3",
          seq: 3,
          type: "turn/completed",
          createdAt: "2026-12-01T09:59:40.000Z",
          scope: { turnId: "t1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
LOG=${JSON.stringify(world.logFile)}
STATE=${JSON.stringify(world.stateFile)}
SEQ=${JSON.stringify(seqFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
ERR_FILE=${JSON.stringify(showErrorFile)}
LOG_DIR=${JSON.stringify(logDir)}
PROV_FILE=${JSON.stringify(threadProvidersFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "provider list")
    printf 'PROVIDER_LIST\\n' >> "$LOG"
    printf '[{"id":"acp-claude-1","available":true},{"id":"acp-antigravity","available":true}]\\n'
    ;;
  "thread spawn")
    n=$(( $(cat "$SEQ") + 1 ))
    printf '%s' "$n" > "$SEQ"
    id="thread-$n"
    prov="acp-claude-1"
    prev=""
    for arg in "$@"; do
      if [ "$prev" = "--provider" ]; then prov="$arg"; fi
      prev="$arg"
    done
    printf '%s\\t%s\\n' "$id" "$prov" >> "$PROV_FILE"
    cat >/dev/null
    printf 'SPAWN id=%s args=%s\\n' "$id" "$*" >> "$LOG"
    printf '{"id":"%s"}\\n' "$id"
    ;;
  "thread tell")
    cat >/dev/null
    printf 'TELL id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread list")
    printf '[]\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    err="$(cat "$ERR_FILE")"
    prov="$(awk -F'\\t' -v id="$3" '$1==id {p=$2} END {print (p ? p : "acp-claude-1")}' "$PROV_FILE")"
    if [ -n "$err" ]; then
      printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"%s","title":"acme","status":"%s","error":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796400000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$prov" "$st" "$err" "$upd" "$st"
    else
      printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"%s","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796400000000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$prov" "$st" "$upd" "$st"
    fi
    ;;
  "thread log")
    if [ -f "$LOG_DIR/$3.json" ]; then cat "$LOG_DIR/$3.json"; else printf '[]'; fi
    printf '\\n'
    ;;
  "thread stop")
    printf 'STOP id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  "thread archive")
    printf 'ARCHIVE id=%s\\n' "$3" >> "$LOG"
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    const writeConfig = (claudeEnabled: boolean, neonEnabled: boolean) => {
      writeFileSync(
        path.join(world.config, "telar.config.ts"),
        teamConfigSource({
          name: "acme",
          defaults: { maxReopenRounds: 2 },
          areas: [{ id: "web" }],
          accounts: [
            {
              id: "claude-1",
              provider: "acp-claude-1",
              defaultModel: "claude-opus-4-6",
              cap: 0.8,
              enabled: claudeEnabled,
            },
            {
              id: "neon",
              provider: "acp-antigravity",
              defaultModel: "gemini-4-neon",
              cap: 0.8,
              enabled: neonEnabled,
            },
          ],
          projects: [
            {
              id: "storefront",
              area: "web",
              kinds: ["service"],
              repos: [
                {
                  id: "storefront",
                  remote: originDir,
                  defaultBranch: "main",
                  idealPath: "storefront",
                  ci: { _tag: "NotApplicable", reason: "local test repo" },
                },
              ],
              doneWhen: "storefront tests pass",
              productionReady: false,
            },
          ],
          initialCases: [
            {
              project: "storefront",
              title: "Failover outcome",
              doneWhen: "Builder survives quota failover",
              subtraction: "Drop manual retries",
            },
          ],
          routing: [
            {
              match: { project: "storefront", role: "builder" },
              prefer: { account: "claude-1" },
              fallback: [{ account: "neon" }],
            },
          ],
          seating: {
            runner: "guild/runner/bb/1",
            roles: {
              area: { manual: true },
              "chief-of-staff": { manual: true },
              architect: { manual: true },
              lead: { manual: true },
              reviewer: { manual: true },
              user: { manual: true },
              builder: {
                runner: "guild/runner/bb/1",
                options: { failoverCooldownMs: 1200 },
              },
            },
          },
        }),
      );
    };

    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusView = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };

    writeConfig(true, true);
    await hostOnce();
    const archSeat = seatOf(await statusView(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Failover test design",
      removes: "Old code",
      plan: [{ title: "Edit", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusView(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });

    // Builder spawns on thread-1 (acp-claude-1) in its worktree.
    await hostOnce();
    const builderSeat = seatOf(await statusView(), "builder");
    const worktreeDir = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "workspaces",
      builderSeat,
      "storefront",
    );
    expect(existsSync(worktreeDir)).toBe(true);
    writeFileSync(path.join(worktreeDir, "builder-wip.txt"), "must-survive-failover\n", "utf8");

    // Thread-1 hits quota error after completing turn 1 ($1.25).
    writeFileSync(world.stateFile, "error", "utf8");
    writeFileSync(showErrorFile, "HTTP 429 quota exhausted on claude-1", "utf8");
    writeFileSync(updatedAtFile, "1796400010000", "utf8");

    const logBeforeFailover = readFileSync(world.logFile, "utf8");
    await hostOnce();
    // If poll returns idle and host wakes in a follow-up pass, run one more pass if thread-2 hasn't spawned yet.
    if (
      !readFileSync(world.logFile, "utf8")
        .slice(logBeforeFailover.length)
        .includes("SPAWN id=thread-2")
    ) {
      writeFileSync(world.stateFile, "idle", "utf8");
      writeFileSync(showErrorFile, "", "utf8");
      await hostOnce();
    }
    const failoverSlice = readFileSync(world.logFile, "utf8").slice(logBeforeFailover.length);
    expect(failoverSlice).toContain("SPAWN id=thread-2");
    expect(failoverSlice).toContain("--provider acp-antigravity");
    expect(failoverSlice).toContain(`--environment ${worktreeDir}`);
    expect(readFileSync(path.join(worktreeDir, "builder-wip.txt"), "utf8")).toBe(
      "must-survive-failover\n",
    );

    // Wait for 1.2s cooldown to expire, submit Round 1 Built and reopen -> Round 2 wake must stay sticky on neon!
    await new Promise((resolve) => setTimeout(resolve, 1350));
    const head1 = git(originDir, "rev-parse", "HEAD");
    const built1 = await answerJson("c-000002", builderSeat, "built-r1", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head1,
      prodChangedLines: 10,
      totalChangedLines: 10,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 1,
    });
    expect(built1.status, built1.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(showErrorFile, "", "utf8");
    writeFileSync(updatedAtFile, "1796400020000", "utf8");
    await hostOnce();

    const findOpenReading = async () => {
      const leadShow = await runTelar(
        binPath,
        ["show", "--json", "--full"],
        world.config,
        world.home,
        {
          ...world.env,
          TELAR_SEAT: `acme/${leadSeat}`,
        },
      );
      const parsed: unknown = JSON.parse(leadShow.stdout);
      const reading =
        isJsonRecord(parsed) && Array.isArray(parsed["cases"])
          ? parsed["cases"]
              .filter(
                (c): c is Readonly<Record<string, unknown>> =>
                  isJsonRecord(c) && c["protocol"] === "reading" && c["phase"] === "open",
              )
              .at(-1)?.["case"]
          : undefined;
      expect(typeof reading).toBe("string");
      return String(reading);
    };
    const reopenRound = async (roundTag: string, priorTitles: readonly string[] = []) => {
      const readingId = await findOpenReading();
      const revSeat = seatOf(await statusView(), "reviewer");
      const finding = {
        title: `Finding ${roundTag}`,
        detail: "Concrete defect requiring builder follow-up",
        evidence: [],
      };
      const rRev = await answerJson(readingId, revSeat, `rev-${roundTag}`, {
        _tag: "Reopen",
        findings: [finding],
        testFindings: [],
        priorResolutions: priorTitles.map((title) => ({
          title,
          status: "still-open",
          note: "The defect is still present",
        })),
      });
      expect(rRev.status, rRev.stderr).toBe(0);
      const rLead = await answerJson("c-000002", leadSeat, `lead-${roundTag}`, {
        _tag: "Reopen",
        decisions: [],
        findings: [finding],
        recheck: "reviewer",
      });
      expect(rLead.status, rLead.stderr).toBe(0);
    };

    await reopenRound("r1");
    const logBeforeSticky = readFileSync(world.logFile, "utf8");
    await hostOnce();
    const stickySlice = readFileSync(world.logFile, "utf8").slice(logBeforeSticky.length);
    expect(stickySlice).toContain("TELL id=thread-2");
    expect(stickySlice).not.toContain("SPAWN");
    expect(stickySlice).not.toContain("PROVIDER_LIST");

    // Exhaust all candidates (disable both claude-1 and neon) before Round 3 wake -> surfaces NO_ELIGIBLE_ACCOUNT without deleting worktree!
    const built2 = await answerJson("c-000002", builderSeat, "built-r2", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: head1,
      prodChangedLines: 8,
      totalChangedLines: 8,
      realStartCheck: { command: "just check", result: "passed" },
      removedLines: 0,
    });
    expect(built2.status, built2.stderr).toBe(0);
    writeFileSync(world.stateFile, "idle", "utf8");
    writeFileSync(updatedAtFile, "1796400030000", "utf8");
    await hostOnce();
    await reopenRound("r2", ["Finding r1"]);

    writeConfig(false, false);
    const exhaustedPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    const exhaustedStatusText = await runTelar(
      binPath,
      ["status"],
      world.config,
      world.home,
      world.env,
    );
    const combinedExhausted = `${exhaustedPass.stdout}${exhaustedPass.stderr}${exhaustedStatusText.stdout}`;
    expect(combinedExhausted).toContain("NO_ELIGIBLE_ACCOUNT");
    expect(readFileSync(path.join(worktreeDir, "builder-wip.txt"), "utf8")).toBe(
      "must-survive-failover\n",
    );

    // Verify completed turn $1.25 USD was preserved and trail passes telar replay cleanly.
    const costs = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(costs.status, costs.stderr).toBe(0);
    expect(costs.stdout).toContain("1.25");

    const replayed = await runTelar(binPath, ["replay"], world.config, world.home, world.env);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  }, 45_000);

  it("D2 F1 projected-rules regression: preserves allowedAreas: [] through guild.config rules projection and fails closed when area is unresolved", () => {
    const cfg = guild.config({
      name: "acme",
      areas: [{ id: "web" }, { id: "infra" }],
      accounts: [
        {
          id: "zero-areas",
          provider: "acp-zero",
          cap: 0.8,
          allowedAreas: [],
        },
        {
          id: "infra-only",
          provider: "acp-infra",
          cap: 0.8,
          allowedAreas: ["infra"],
        },
        {
          id: "global-acct",
          provider: "acp-global",
          cap: 0.8,
        },
      ],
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
              ci: { _tag: "NotApplicable", reason: "test fixture" },
            },
          ],
          doneWhen: "tests pass",
          productionReady: false,
        },
      ],
      routing: [
        {
          match: { role: "chief-of-staff" },
          prefer: { account: "zero-areas" },
          fallback: [{ account: "infra-only" }, { account: "global-acct" }],
        },
        {
          match: { role: "maintainer" },
          prefer: { account: "zero-areas" },
        },
      ],
    });
    const projectedRules = cfg.spec?.rules;
    expect(projectedRules).toBeDefined();
    expect(projectedRules?.["accounts"]).toEqual([
      {
        id: "zero-areas",
        provider: "acp-zero",
        cap: 0.8,
        enabled: true,
        allowedAreas: [],
      },
      {
        id: "infra-only",
        provider: "acp-infra",
        cap: 0.8,
        enabled: true,
        allowedAreas: ["infra"],
      },
      {
        id: "global-acct",
        provider: "acp-global",
        cap: 0.8,
        enabled: true,
      },
    ]);

    const powers = {
      roots: { config: "/r/c", home: "/r/h", repos: "/r/r", workspaces: "/r/w" },
      read: fakeRead({ rules: projectedRules }),
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req: { readonly args?: readonly string[] }) {
        const [g, s] = req.args ?? [];
        const at = "2026-12-01T10:00:00.000Z";
        if (g === "provider" && s === "list") {
          return {
            exitCode: 0,
            stdout: JSON.stringify([
              { id: "acp-zero", available: true },
              { id: "acp-infra", available: true },
              { id: "acp-global", available: true },
            ]),
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        if (g === "thread" && s === "spawn") {
          return {
            exitCode: 0,
            stdout: '{"id":"thread-projected"}',
            stderr: "",
            startedAt: at,
            endedAt: at,
          };
        }
        return { exitCode: 0, stdout: "{}", stderr: "", startedAt: at, endedAt: at };
      },
    };

    // Multi-area chief-of-staff has unresolved area -> rejects both zero-areas (allowedAreas: []) and infra-only (restricted), picks global-acct.
    const cosWoke = bbRunner.wake(
      {
        debts: [],
        continuing: false,
        seat: {
          installation: "acme",
          seat: "s-cos",
          role: "chief-of-staff",
          binding: { kind: "all" },
        },
        prompt: "Hello",
        options: { project: "p1" },
      },
      powers,
    );
    expect(cosWoke.holder).toMatchObject({ account: "global-acct", provider: "acp-global" });

    // Seat routed solely to allowedAreas: [] fails closed with NO_ELIGIBLE_ACCOUNT.
    let err: unknown;
    try {
      bbRunner.wake(
        {
          debts: [],
          continuing: false,
          seat: {
            installation: "acme",
            seat: "s-maint",
            role: "maintainer",
            binding: { kind: "all" },
          },
          prompt: "Audit",
          options: { project: "p1" },
        },
        powers,
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(RunnerError);
    expect(err instanceof RunnerError ? err.code : undefined).toBe("NO_ELIGIBLE_ACCOUNT");
  });

  const d4CacheMaterialized = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "d4-cache-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    writeFileSync(path.join(originDir, "README.md"), "# D4 cache repo\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");

    const world = openingWorld("d4-workspace-cache", [], checkedRoot);
    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      `import { guild, cargoTargetCache } from "../installation/installation.mjs";

export default guild.config({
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
          remote: ${JSON.stringify(originDir)},
          defaultBranch: "main",
          idealPath: "README.md",
          ci: { _tag: "NotApplicable", reason: "local test repo" },
          workspaceCacheFiles: [cargoTargetCache()],
        },
      ],
      doneWhen: "Workspace cache files are materialized outside the git worktree",
      productionReady: false,
    },
  ],
  initialCases: [
    {
      project: "storefront",
      title: "Verify declarative workspace cache",
      doneWhen: "Cache files live in roots/workspaces and worktree stays clean",
      subtraction: "Remove manual host cache setup.",
    },
  ],
  seating: {
    runner: "guild/runner/bb/1",
    roles: {
      area: { manual: true },
      user: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const checked = await runTelar(binPath, ["check"], world.config, world.home, world.env);
    expect(checked.status, checked.stderr).toBe(0);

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
    const archSeat = seatOf(view1, "architect");

    const stateRoots = path.join(world.home, ".local", "state", "telar", "acme", "roots");
    const workspacesRoot = path.join(stateRoots, "workspaces");
    const archWorktree = path.join(workspacesRoot, archSeat, "storefront");
    const cargoConfigPath = path.join(workspacesRoot, ".cargo", "config.toml");
    const expectedTargetDir = path.join(stateRoots, "cache", "storefront", "cargo-target");

    expect(existsSync(archWorktree)).toBe(true);
    expect(git(archWorktree, "status", "--porcelain")).toBe("");
    // .cargo/config.toml sits directly in the ancestor workspaces root above <seat>/<repo>
    expect(path.relative(workspacesRoot, archWorktree)).toBe(path.join(archSeat, "storefront"));
    const renderedToml = readFileSync(cargoConfigPath, "utf8");
    expect(renderedToml).toBe(`[build]\ntarget-dir = "${expectedTargetDir}"\n`);
    const parsedToml: unknown = JSON.parse(
      execFileSync(
        "python3",
        [
          "-I",
          "-c",
          "import json, sys, tomllib; print(json.dumps(tomllib.load(sys.stdin.buffer)))",
        ],
        { input: renderedToml, encoding: "utf8" },
      ),
    );
    expect(parsedToml).toEqual({ build: { "target-dir": expectedTargetDir } });
    return { world, archWorktree, cargoConfigPath };
  });
  it("D4: materializes cargoTargetCache() as valid TOML above the clean git worktree", async () => {
    await d4CacheMaterialized();
  });

  it("D4: keeps the cargoTargetCache() file when its seat's thread is lost", async () => {
    const binPath = inject("telarBin");
    const { world, archWorktree, cargoConfigPath } = await d4CacheMaterialized();
    // Lose the seat's thread: the worktree and its workspace cache file both survive
    writeFileSync(
      path.join(world.binDir, "bb"),
      readFileSync(path.join(world.binDir, "bb"), "utf8").replace(
        '"archivedAt":null',
        '"archivedAt":1796042075000',
      ),
    );
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);
    expect(existsSync(archWorktree)).toBe(true);
    expect(existsSync(cargoConfigPath)).toBe(true);
  });

  const d4 = checkpoint(async () => {
    const binPath = inject("telarBin");
    const originDir = path.join(scratch, "d4-measure-origin");
    mkdirSync(originDir, { recursive: true });
    const gitEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Guild Test",
      GIT_AUTHOR_EMAIL: "guild@example.com",
      GIT_COMMITTER_NAME: "Guild Test",
      GIT_COMMITTER_EMAIL: "guild@example.com",
    };
    const git = (cwd: string, ...args: string[]) =>
      execFileSync("git", args, { cwd, env: gitEnv, encoding: "utf8" }).trim();
    git(originDir, "init", "-q", "-b", "main");
    writeFileSync(path.join(originDir, "README.md"), "# D4 measure repo\n", "utf8");
    git(originDir, "add", "README.md");
    git(originDir, "commit", "-q", "-m", "initial");
    const headSha = git(originDir, "rev-parse", "HEAD");

    const world = openingWorld("d4-measure-roots", [], checkedRoot);
    const stdinCapture = path.join(world.root, "measure-stdin.json");
    const measureScript = path.join(world.binDir, "measure-health.sh");
    writeFileSync(
      measureScript,
      `#!/bin/sh
set -eu
cat > ${JSON.stringify(stdinCapture)}
printf '{"ok":true,"evidence":{"readings":{"lint-warnings":0}}}\\n'
`,
      "utf8",
    );
    chmodSync(measureScript, 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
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
                remote: originDir,
                defaultBranch: "main",
                idealPath: "README.md",
                ci: { _tag: "NotApplicable", reason: "local test repo" },
                measureCommand: [measureScript],
              },
            ],
            doneWhen: "Health measure command observes roots.repos",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Verify measureCommand repos root",
            doneWhen: "health.no-regression receives roots.repos on stdin",
            subtraction: "Remove ad-hoc checkout inside measure scripts.",
          },
        ],
        seating: {
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            user: { manual: true },
            lead: { manual: true },
            architect: { manual: true },
            builder: { manual: true },
            reviewer: { manual: true },
          },
        },
      }),
      "utf8",
    );

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
      expect(res.status, res.stderr).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(
        binPath,
        ["status", "--json"],
        world.config,
        world.home,
        world.env,
      );
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(world.root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
    };
    const showSeat = async (seat: string) => {
      const res = await runTelar(binPath, ["show", "--json", "--full"], world.config, world.home, {
        ...world.env,
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, res.stderr).toBe(0);
      const parsed: unknown = JSON.parse(res.stdout);
      if (!isJsonRecord(parsed)) throw new Error(`not a seat view: ${res.stdout}`);
      const rawCases = Array.isArray(parsed["cases"]) ? parsed["cases"] : [];
      return rawCases.filter(isJsonRecord).map((c) => ({
        id: String(c["case"]),
        protocol: String(c["protocol"]),
        state: String(c["state"]),
      }));
    };

    // Drive outcome c-000002 through designing -> shaped -> building -> reading -> merging -> released -> seen
    await hostOnce();
    const st1 = await statusJson();
    const archSeat = seatOf(st1, "architect");
    expect(
      (
        await answerJson("c-000002", archSeat, "design", {
          _tag: "Design",
          decisions: [],
          summary: "Wire repos root to measureCommand",
          removes: "Extra checkout in measure script",
          plan: [{ title: "Run measure against bare mirror", estLines: 15 }],
          estimatedLines: 15,
          sizeReference: HOST_SIZE_REFERENCE,
          changeKind: "same-shape",
          invariants: ["Existing behavior outside the change stays the same"],
          outOfScope: [],
        })
      ).status,
    ).toBe(0);

    await hostOnce();
    const st2 = await statusJson();
    const leadSeat = seatOf(st2, "lead");
    expect(
      (await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] })).status,
    ).toBe(0);
    return {
      world,
      headSha,
      stdinCapture,
      leadSeat,
      hostOnce,
      statusJson,
      answerJson,
      showSeat,
    };
  });
  it("D4: drives a measured outcome to Go", async () => {
    await d4();
  });

  it("D4: builds and reads the measured outcome as Ready", async () => {
    const { headSha, leadSeat, hostOnce, statusJson, answerJson, showSeat } = await d4();
    await hostOnce();
    const st3 = await statusJson();
    const builderSeat = seatOf(st3, "builder");
    expect(
      (
        await answerJson("c-000002", builderSeat, "built", {
          _tag: "Built",
          decisions: [],
          repo: "storefront",
          head: headSha,
          prodChangedLines: 15,
          totalChangedLines: 15,
          realStartCheck: { command: "just check", result: "passed" },
          removedLines: 5,
        })
      ).status,
    ).toBe(0);

    await hostOnce();
    const leadCases = await showSeat(leadSeat);
    const readingCaseId = leadCases.find((c) => c.protocol === "reading")?.id ?? "";
    expect(readingCaseId).not.toBe("");
    const st4 = await statusJson();
    const reviewerSeat = seatOf(st4, "reviewer");
    expect(
      (
        await answerJson(readingCaseId, reviewerSeat, "ready", {
          _tag: "Ready",
          findings: [],
          testFindings: [],
          priorResolutions: [],
        })
      ).status,
    ).toBe(0);
  });

  it("D4: passes roots.repos on stdin to measureCommand during health.no-regression", async () => {
    const { world, headSha, stdinCapture, leadSeat, hostOnce, answerJson } = await d4();
    expect(
      (await answerJson("c-000002", leadSeat, "accept", { _tag: "Accept", decisions: [] })).status,
    ).toBe(0);
    expect(
      (await answerJson("c-000002", leadSeat, "merge", { _tag: "Merge", decisions: [] })).status,
    ).toBe(0);
    expect(
      (
        await answerJson("c-000002", leadSeat, "end-at-released", {
          _tag: "EndAtReleased",
          decisions: [],
          reason: "Local non-production repo",
        })
      ).status,
    ).toBe(0);

    // Host pass observes health.no-regression via commandObserver and forwards roots.repos on stdin
    await hostOnce();
    expect(existsSync(stdinCapture)).toBe(true);
    const captured: unknown = JSON.parse(readFileSync(stdinCapture, "utf8"));
    const expectedReposRoot = path.join(
      world.home,
      ".local",
      "state",
      "telar",
      "acme",
      "roots",
      "repos",
    );
    expect(captured).toMatchObject({
      check: "health.no-regression",
      args: { repo: "storefront", head: headSha },
      roots: { repos: expectedReposRoot },
    });

    // Close succeeds cleanly once health.no-regression passed
    const closed = await answerJson("c-000002", leadSeat, "close", {
      _tag: "Close",
      prune: "Measured without regression",
    });
    expect(closed.status, closed.stderr).toBe(0);
  });

  const multiInstanceChecked = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "multi-instance-native");
    const home = path.join(root, "home");
    const alphaDir = path.join(root, "alpha");
    const betaDir = path.join(root, "beta");
    const binDir = path.join(root, "bin");
    const stateFile = path.join(root, "bb-state.txt");
    mkdirSync(home, { recursive: true });
    mkdirSync(alphaDir, { recursive: true });
    mkdirSync(betaDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const now = new Date();
    const utcDayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const yesterdayStart = utcDayStartMs - 3_605_000;
    const yesterdayEnd = utcDayStartMs - 3_600_000;
    const todayStart = utcDayStartMs + 55_000;
    const todayEnd = utcDayStartMs + 60_000;

    const alphaLogFile = path.join(root, "alpha-log.json");
    const betaLogFile = path.join(root, "beta-log.json");
    writeFileSync(
      alphaLogFile,
      JSON.stringify([
        {
          id: "a1",
          seq: 1,
          type: "turn/started",
          threadId: "thread-alpha",
          createdAt: yesterdayStart,
          scope: { kind: "turn", turnId: "turn-yest" },
        },
        {
          id: "a2",
          seq: 2,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-alpha",
          createdAt: yesterdayEnd - 100,
          scope: { kind: "turn", turnId: "turn-yest" },
          data: {
            contextWindowUsage: {
              usedTokens: 10000,
              cost: { amount: 1.5, currency: "USD" },
            },
          },
        },
        {
          id: "a3",
          seq: 3,
          type: "turn/completed",
          threadId: "thread-alpha",
          createdAt: yesterdayEnd,
          scope: { kind: "turn", turnId: "turn-yest" },
          // Its turn/usage matches its snapshot, so turn-today's delta is its own.
          data: { status: "completed", usage: { costUsd: 1.5 } },
        },
        {
          id: "a4",
          seq: 4,
          type: "turn/started",
          threadId: "thread-alpha",
          createdAt: todayStart,
          scope: { kind: "turn", turnId: "turn-today" },
        },
        {
          id: "a5",
          seq: 5,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-alpha",
          createdAt: todayEnd - 100,
          scope: { kind: "turn", turnId: "turn-today" },
          data: {
            contextWindowUsage: {
              usedTokens: 15000,
              cost: { amount: 2.25, currency: "USD" },
            },
          },
        },
        {
          id: "a6",
          seq: 6,
          type: "turn/completed",
          threadId: "thread-alpha",
          createdAt: todayEnd,
          scope: { kind: "turn", turnId: "turn-today" },
        },
      ]),
      "utf8",
    );
    writeFileSync(
      betaLogFile,
      JSON.stringify([
        {
          id: "b1",
          seq: 1,
          type: "turn/started",
          threadId: "thread-beta",
          createdAt: todayStart,
          scope: { kind: "turn", turnId: "turn-b-today" },
        },
        {
          id: "b2",
          seq: 2,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-beta",
          createdAt: todayEnd - 100,
          scope: { kind: "turn", turnId: "turn-b-today" },
          data: {
            contextWindowUsage: {
              usedTokens: 4000,
              cost: { amount: 0.4, currency: "USD" },
            },
          },
        },
        {
          id: "b3",
          seq: 3,
          type: "turn/completed",
          threadId: "thread-beta",
          createdAt: todayEnd,
          scope: { kind: "turn", turnId: "turn-b-today" },
        },
      ]),
      "utf8",
    );
    writeFileSync(stateFile, "active", "utf8");

    const fakeBb = path.join(binDir, "bb");
    writeFileSync(
      fakeBb,
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(stateFile)}
ALPHA_LOG=${JSON.stringify(alphaLogFile)}
BETA_LOG=${JSON.stringify(betaLogFile)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_multi_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    case "\${TELAR_SEAT:-}" in
      alpha/*) printf '{"id":"thread-alpha"}\\n' ;;
      beta/*) printf '{"id":"thread-beta"}\\n' ;;
      *) printf '{"id":"thread-other"}\\n' ;;
    esac
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_multi_1","environmentId":"env_1","providerId":"acp-antigravity","title":"seat","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":%s,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" ${String(yesterdayStart)} ${String(todayEnd)} "$st"
    ;;
  "thread log")
    if [ "\${3:-}" = "thread-alpha" ]; then
      cat "$ALPHA_LOG"
    else
      cat "$BETA_LOG"
    fi
    printf '\\n'
    ;;
  "thread tell"|"thread archive"|"thread stop")
    printf '{"ok":true}\\n'
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(fakeBb, 0o755);
    const env = { PATH: `${binDir}:/usr/bin:/bin` };

    const seating = {
      runner: "guild/runner/bb/1",
      roles: {
        user: { manual: true },
        architect: { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        reviewer: { manual: true },
      },
    } as const;

    writeFileSync(
      path.join(alphaDir, "telar.config.ts"),
      teamConfigSource({
        name: "alpha",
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
                idealPath: "docs/ideal.md",
                docsPath: "docs",
                ci: { _tag: "NotApplicable", reason: "test fixture" },
              },
            ],
            doneWhen: "Storefront tests pass",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "storefront",
            title: "Ship storefront",
            doneWhen: "Storefront passes",
            subtraction: "Remove old route",
          },
        ],
        seating,
      }),
    );

    writeFileSync(
      path.join(betaDir, "telar.config.ts"),
      teamConfigSource({
        name: "beta",
        areas: [{ id: "ops" }],
        projects: [
          {
            id: "api",
            area: "ops",
            kinds: ["docs"],
            repos: [
              {
                id: "api",
                remote: "https://example.com/acme/api.git",
                defaultBranch: "main",
                idealPath: "docs/ideal.md",
                ci: { _tag: "NotApplicable", reason: "test fixture" },
              },
            ],
            doneWhen: "API docs pass",
            productionReady: false,
          },
        ],
        initialCases: [
          {
            project: "api",
            title: "Ship API docs",
            doneWhen: "Docs pass",
            subtraction: "Remove stale guide",
          },
        ],
        seating,
      }),
    );

    for (const [instance, dir] of [
      ["alpha", alphaDir],
      ["beta", betaDir],
    ] as const) {
      const upd = await runTelar(binPath, ["update"], dir, home, env);
      expect(upd.status, upd.stderr).toBe(0);
      const chk = await runTelar(binPath, ["check"], dir, home, env);
      expect(chk.status, chk.stderr).toBe(0);
      // A new registration starts paused; only telar resume lets telar host --all run it.
      const res = await runTelar(binPath, ["resume", instance], root, home, env);
      expect(res.status, res.stderr).toBe(0);
    }
    return { root, home, env, stateFile, alphaDir, betaDir };
  });
  it("updates and checks two installations sharing one home with a fake bb recording yesterday's and today's USD", async () => {
    await multiInstanceChecked();
  });

  const multiInstanceHosted = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, env } = await multiInstanceChecked();
    // Pass 1: spawn chief-of-staff on both registered installations via telar host --all --once
    const hostAll1 = await runTelar(binPath, ["host", "--all", "--once"], root, home, env);
    expect(hostAll1.status, hostAll1.stderr).toBe(0);
    return await multiInstanceChecked();
  });
  it("spawns the chief of staff on both installations in one telar host --all pass", async () => {
    await multiInstanceHosted();
  });

  const multiInstance = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, env, stateFile } = await multiInstanceHosted();

    // Pass 2: both threads go idle and record genuine work-recorded facts (yesterday + today UTC)
    writeFileSync(stateFile, "idle", "utf8");
    const hostAll2 = await runTelar(binPath, ["host", "--all", "--once"], root, home, env);
    expect(hostAll2.status, hostAll2.stderr).toBe(0);

    // telar status --all returns both installations natively as telar.status/2 JSON
    const statusAll = await runTelar(binPath, ["status", "--all", "--json"], root, home, env);
    expect(statusAll.status, statusAll.stderr).toBe(0);
    const statusParsed: unknown = JSON.parse(statusAll.stdout);
    expect(statusParsed).toMatchObject({
      format: "telar.status/2",
      multiInstance: true,
      instances: [
        { name: "alpha", host: "stopped" },
        { name: "beta", host: "stopped" },
      ],
    });
    const cosThreadOf = (inst: string): string | undefined => {
      const state = readTrailSeats(home, inst, env);
      const cos = state.seats.find((s) => s.role === "chief-of-staff");
      return cos === undefined ? undefined : state.holders.get(cos.seat)?.["thread"];
    };
    expect(cosThreadOf("alpha")).toBe("thread-alpha");
    expect(cosThreadOf("beta")).toBe("thread-beta");

    // telar query --all vital-signs returns usd rows across both installations
    const queryAll = await runTelar(
      binPath,
      ["query", "--all", "--json", "vital-signs"],
      root,
      home,
      env,
    );
    expect(queryAll.status, queryAll.stderr).toBe(0);
    const queryParsed: unknown = JSON.parse(queryAll.stdout);
    expect(queryParsed).toMatchObject({
      view: "vital-signs",
      skipped: [],
    });
    const rows: unknown = isJsonRecord(queryParsed) ? queryParsed["rows"] : undefined;
    expect(Array.isArray(rows)).toBe(true);
    if (Array.isArray(rows)) {
      expect(rows).toContainEqual(
        expect.objectContaining({
          instance: "alpha",
          family: "costs",
          measure: "usd",
          value: 0.75,
        }),
      );
      expect(rows).toContainEqual(
        expect.objectContaining({
          instance: "beta",
          family: "costs",
          measure: "usd",
          value: 0.4,
        }),
      );
    }
    return { root, home, env };
  });
  it("runs telar status --all and telar query --all vital-signs natively across 2 installations", async () => {
    await multiInstance();
  });

  const multiCosEnv = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, env } = await multiInstance();
    // Cross-instance seat guard: chief-of-staff (view: "all") allowed, architect (view: "lineage") refused
    const alphaStatus = await runTelar(
      binPath,
      ["-i", "alpha", "status", "--json"],
      root,
      home,
      env,
    );
    expect(alphaStatus.status, alphaStatus.stderr).toBe(0);
    const alphaView = parseStatusView(alphaStatus);
    const alphaCosSeat = seatOf(alphaView, "chief-of-staff");
    const alphaArchSeat = seatOf(alphaView, "architect");

    const cosEnv = { ...env, TELAR_SEAT: `alpha/${alphaCosSeat}` };
    const cosStatusAllText = await runTelar(binPath, ["status", "--all"], root, home, cosEnv);
    expect(cosStatusAllText.status, cosStatusAllText.stderr).toBe(0);
    expect(cosStatusAllText.stdout).toContain("alpha");
    expect(cosStatusAllText.stdout).toContain("beta");
    const cosStatusAll = await runTelar(binPath, ["status", "--all", "--json"], root, home, cosEnv);
    expect(cosStatusAll.status, cosStatusAll.stderr).toBe(0);
    const cosQueryAll = await runTelar(
      binPath,
      ["query", "--all", "vital-signs"],
      root,
      home,
      cosEnv,
    );
    expect(cosQueryAll.status, cosQueryAll.stderr).toBe(0);

    const archEnv = { ...env, TELAR_SEAT: `alpha/${alphaArchSeat}` };
    const archShow = await runTelar(binPath, ["show", "--json", "--full"], root, home, archEnv);
    expect(archShow.status, archShow.stderr).toBe(0);
    const archDoc: unknown = JSON.parse(archShow.stdout);
    const archDebts: unknown = isJsonRecord(archDoc) ? archDoc["debts"] : undefined;
    expect(Array.isArray(archDebts)).toBe(true);
    if (Array.isArray(archDebts)) {
      const firstDebt: unknown = archDebts[0];
      expect(firstDebt).toMatchObject({ protocol: "outcome" });
      const debtCaseId =
        isJsonRecord(firstDebt) && typeof firstDebt["case"] === "string" ? firstDebt["case"] : "";
      expect(debtCaseId).not.toBe("");
      const archCase = await runTelar(
        binPath,
        ["case", debtCaseId, "--data", "--json"],
        root,
        home,
        archEnv,
      );
      expect(archCase.status, archCase.stderr).toBe(0);
      const archCaseDoc: unknown = JSON.parse(archCase.stdout);
      const archCaseData =
        isJsonRecord(archCaseDoc) && isJsonRecord(archCaseDoc["data"])
          ? archCaseDoc["data"]
          : undefined;
      expect(archCaseData).toMatchObject({
        project: "storefront",
        docsPaths: [{ repo: "storefront", docsPath: "docs" }],
      });
    }
    const archDenied = await runTelar(
      binPath,
      ["query", "--all", "vital-signs"],
      root,
      home,
      archEnv,
    );
    expect(archDenied.status).not.toBe(0);
    expect(refusalOf(archDenied)?.code).toBe("SEAT_VIEW_REFUSED");
    return cosEnv;
  });
  it("allows the chief of staff and refuses the architect across installations", async () => {
    await multiCosEnv();
  });

  it("pauses and resumes an installation from the chief of staff and replays both trails", async () => {
    const binPath = inject("telarBin");
    const { root, home, env } = await multiInstance();
    const cosEnv = await multiCosEnv();
    // pause / resume from chief-of-staff reflects in telar status --all
    const paused = await runTelar(binPath, ["pause", "beta"], root, home, cosEnv);
    expect(paused.status, paused.stderr).toBe(0);
    expect(paused.stdout.trim()).toBe("PAUSED beta");
    const statusPaused = await runTelar(binPath, ["status", "--all", "--json"], root, home, env);
    expect(statusPaused.status, statusPaused.stderr).toBe(0);
    expect(JSON.parse(statusPaused.stdout)).toMatchObject({
      instances: [
        { name: "alpha", host: "stopped" },
        { name: "beta", host: "paused" },
      ],
    });
    const resumed = await runTelar(binPath, ["resume", "beta"], root, home, cosEnv);
    expect(resumed.status, resumed.stderr).toBe(0);
    expect(resumed.stdout.trim()).toBe("RESUMED beta");

    // Both trails replay cleanly with zero hand-written facts
    for (const inst of ["alpha", "beta"]) {
      const rep = await runTelar(binPath, ["-i", inst, "replay"], root, home, env);
      expect(rep.status, rep.stderr).toBe(0);
      expect(rep.stdout).toContain(`REPLAY_OK ${inst}`);
    }
  });

  const federatedHub = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "federated-wake");
    const home = path.join(root, "home");
    const [hubDir, workerDir] = [path.join(root, "hub"), path.join(root, "worker")];
    for (const d of [home, hubDir, workerDir]) mkdirSync(d, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
    const hostOnce = async (dir: string, name: string, federation: boolean): Promise<void> => {
      writeFileSync(
        path.join(dir, "telar.config.ts"),
        teamConfigSource({
          name,
          ...(federation ? { federation: true } : {}),
          areas: [{ id: name }],
          initialCases: [{ area: name, title: `${name} topic`, question: "Track" }],
          seating: { roles: { user: { manual: true }, "chief-of-staff": { manual: true } } },
        }),
      );
      for (const cmd of [["update"], ["check"], ["host", "--once"]] as const) {
        const res = await runTelar(binPath, cmd, dir, home);
        expect(res.status, res.stderr).toBe(0);
      }
    };
    await hostOnce(hubDir, "hub", true);
    return { root, home, hubDir, workerDir, hostOnce };
  });
  it("updates, checks and hosts a federated hub installation once", async () => {
    await federatedHub();
  });

  const federatedHosted = checkpoint(async () => {
    const { root, home, hubDir, workerDir, hostOnce } = await federatedHub();
    await hostOnce(workerDir, "worker", false);
    return { root, home, hubDir, workerDir };
  });
  it("updates, checks and hosts a federated hub and a worker installation once each", async () => {
    await federatedHosted();
  });

  const federated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const { root, home, hubDir, workerDir } = await federatedHosted();
    const hubCosSeat = seatOf(
      parseStatusView(await runTelar(binPath, ["status", "--json"], hubDir, home)),
      "chief-of-staff",
    );
    const workerCosSeat = seatOf(
      parseStatusView(await runTelar(binPath, ["status", "--json"], workerDir, home)),
      "chief-of-staff",
    );
    const hubCos = { TELAR_SEAT: `hub/${hubCosSeat}` };
    const workerCos = { TELAR_SEAT: `worker/${workerCosSeat}` };
    let ansN = 0;
    const submit = (dir: string, env: Record<string, string>, caseId: string, payload: object) => {
      const f = path.join(root, `ans-${String(++ansN)}.json`);
      writeFileSync(f, JSON.stringify(payload));
      return runTelar(binPath, ["answer", caseId, f], dir, home, env);
    };
    const showJson = async (dir: string, env: Record<string, string>): Promise<unknown> =>
      JSON.parse((await runTelar(binPath, ["show", "--json", "--full"], dir, home, env)).stdout);

    // The hub chief of staff reads the area-opened message its first spawn came from
    const openedShow = await showJson(hubDir, hubCos);
    expect(openedShow).toMatchObject({ unread: [{ kind: "area-opened", read: false }] });
    const openedMsgs =
      isJsonRecord(openedShow) && Array.isArray(openedShow["unread"]) ? openedShow["unread"] : [];
    const openedId = isJsonRecord(openedMsgs[0]) ? String(openedMsgs[0]["message"]) : "";
    const readOpened = await runTelar(binPath, ["read", openedId], hubDir, home, hubCos);
    expect(readOpened.status, readOpened.stderr).toBe(0);

    // Malformed Delegate creates 0 delegation children and delivers delegation-rejected
    const badDel = await submit(hubDir, hubCos, "c-000002", {
      _tag: "Delegate",
      targetInstance: "Bad_Name",
      targetCase: "not-a-case",
      title: "Bad",
      summary: "Should not open tracker",
    });
    expect(badDel.status, badDel.stderr).toBe(0);
    const badShow = await showJson(hubDir, hubCos);
    expect(badShow).toMatchObject({
      unread: [{ kind: "delegation-rejected", read: false }],
    });
    const badMsgs =
      isJsonRecord(badShow) && Array.isArray(badShow["unread"]) ? badShow["unread"] : [];
    const badCases =
      isJsonRecord(badShow) && Array.isArray(badShow["cases"]) ? badShow["cases"] : [];
    expect(badCases.filter((c) => isJsonRecord(c) && c["protocol"] === "delegation")).toHaveLength(
      0,
    );
    const rejId = isJsonRecord(badMsgs[0]) ? String(badMsgs[0]["message"]) : "";
    const readRej = await runTelar(binPath, ["read", rejId], hubDir, home, hubCos);
    expect(readRej.status, readRej.stderr).toBe(0);
    return { home, hubDir, hubCosSeat, hubCos, workerDir, workerCos, submit, showJson };
  });
  it("rejects a malformed Delegate target on the federated hub with zero delegation children", async () => {
    await federated();
  });

  const federatedDelegated = checkpoint(async () => {
    const binPath = inject("telarBin");
    const hub = await federated();
    const { home, hubDir, hubCos, submit, showJson } = hub;
    // Valid Delegate stays quiet while worker/c-000002 is open (0 unread messages, 0 wakes)
    const okDel = await submit(hubDir, hubCos, "c-000002", {
      _tag: "Delegate",
      targetInstance: "worker",
      targetCase: "c-000002",
      title: "Worker task",
      summary: "Continue next phase",
    });
    expect(okDel.status, okDel.stderr).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], hubDir, home)).status).toBe(0);
    expect(await showJson(hubDir, hubCos)).toMatchObject({
      unread: [],
    });
    expect(
      parseStatusView(await runTelar(binPath, ["status", "--json"], hubDir, home)).unreadSeats,
    ).toEqual([]);
    return hub;
  });
  it("keeps the federated hub chief-of-staff quiet while a valid Delegate tracks an open worker case", async () => {
    await federatedDelegated();
  });

  it("wakes federated hub chief-of-staff on remote completion with zero wakes during quiet tracking", async () => {
    const binPath = inject("telarBin");
    const { home, hubDir, hubCosSeat, hubCos, workerDir, workerCos, submit, showJson } =
      await federatedDelegated();

    // Closing worker/c-000002 completes tracker and delivers 1 durable delegation-completed wake
    const closed = await submit(workerDir, workerCos, "c-000002", {
      _tag: "CloseRequest",
      reason: "Done",
    });
    expect(closed.status, closed.stderr).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], hubDir, home)).status).toBe(0);
    expect(
      parseStatusView(await runTelar(binPath, ["status", "--json"], hubDir, home)).unreadSeats,
    ).toMatchObject([{ seat: hubCosSeat, messages: [{ case: "c-000003" }] }]);
    expect(await showJson(hubDir, hubCos)).toMatchObject({
      unread: [
        {
          kind: "delegation-completed",
          read: false,
          text: 'Delegation "Worker task" (worker/c-000002) completed: Continue next phase',
        },
      ],
    });
    expect((await runTelar(binPath, ["replay"], hubDir, home)).stdout).toContain("REPLAY_OK hub");
  });

  const preAwaitsOutcome = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = mkdtempSync(path.join(scratch, "pre-awaits-esc-"));
    const home = path.join(root, "home");
    const configDir = path.join(root, "inst");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
    };
    mkdirSync(home, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const teamOpts = {
      ...ACME_CONFIG,
      name: "esc-upcast",
      initialCases: [{ area: "web", title: "Release prep", question: "Track" }],
      seating: {
        roles: {
          user: { manual: true },
          "chief-of-staff": { manual: true },
          lead: { manual: true },
          architect: { manual: true },
        },
      },
    };
    const writeCfg = (transform: string) => {
      writeFileSync(
        path.join(configDir, "telar.config.ts"),
        `import { guild } from "../installation/installation.mjs";
const cfg = guild.config(${JSON.stringify(teamOpts, null, 2)});
${transform}
export default cfg;
`,
      );
    };

    // Retired ADR 0105 spec: escalation and consult carried `awaits` on case data.
    writeCfg(`
if (cfg.spec !== undefined) {
  const spec = cfg.spec as unknown as {
    protocols: Record<string, { upcaster?: string; engineManagedFields: Record<string, unknown> }>;
    schemas: Record<string, { fields: Record<string, unknown> }>;
  };
  for (const [name, data] of [["escalation", "escalation-data"], ["consult", "consult-data"]] as const) {
    const p = spec.protocols[name];
    const s = spec.schemas[data];
    if (p !== undefined && s !== undefined) {
      delete p.upcaster;
      s.fields["awaits"] = { schema: { kind: "array", item: { kind: "string", brand: "CaseRef" } } };
      p.engineManagedFields["awaits"] = { default: [], allowFromParentEffect: false };
    }
  }
}`);
    for (const cmd of [["update"], ["check"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }

    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const cosSeat = seatOf(status1, "chief-of-staff");
    const orderFile = path.join(root, "order.json");
    writeFileSync(
      orderFile,
      JSON.stringify({
        _tag: "Order",
        project: "storefront",
        title: "Ship checkout fix",
        doneWhen: "Tests pass",
        subtraction: "Remove old path",
        decisions: [],
      }),
    );
    const ordered = await runTelar(binPath, ["answer", "c-000002", orderFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `esc-upcast/${cosSeat}`,
    });
    expect(ordered.status, `${ordered.stdout}\n${ordered.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    return { root, home, configDir, xdgEnv, writeCfg };
  });

  it("opens a pre-0.30.0 outcome on an isolated scratch trail", async () => {
    await preAwaitsOutcome();
  });

  const preAwaitsEscalation = checkpoint(async () => {
    const binPath = inject("telarBin");
    const state = await preAwaitsOutcome();
    const { root, home, configDir, xdgEnv } = state;

    const status2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const archSeat = seatOf(status2, "architect");
    const designFile = path.join(root, "design.json");
    writeFileSync(
      designFile,
      JSON.stringify({
        _tag: "Design",
        summary: "Small change in storefront",
        removes: "Remove old path",
        plan: [{ title: "Fix checkout", estLines: 30 }],
        estimatedLines: 30,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Checkout keeps existing contract"],
        outOfScope: ["Unrelated billing routes"],
        decisions: [],
      }),
    );
    const designed = await runTelar(binPath, ["answer", "c-000003", designFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `esc-upcast/${archSeat}`,
    });
    expect(designed.status, `${designed.stdout}\n${designed.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    const status3 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const leadSeat = seatOf(status3, "lead");
    const escFile = path.join(root, "esc.json");
    writeFileSync(
      escFile,
      JSON.stringify({
        _tag: "LeadEscalation",
        area: "web",
        title: "Cutover window",
        doneWhen: "Cutover window decided",
        question: "Approve cutover window",
      }),
    );
    const escalated = await runTelar(binPath, ["answer", "c-000003", escFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `esc-upcast/${leadSeat}`,
    });
    expect(escalated.status, `${escalated.stdout}\n${escalated.stderr}`).toBe(0);

    return state;
  });

  it("opens an ADR 0105 escalation carrying retired awaits on an isolated scratch trail", async () => {
    await preAwaitsEscalation();
  });

  it("telar check prints PINNED for an escalation carrying retired awaits without the escalation upcaster", async () => {
    const binPath = inject("telarBin");
    const { home, configDir, xdgEnv, writeCfg } = await preAwaitsEscalation();

    writeCfg(`
if (cfg.spec !== undefined) {
  const esc = (cfg.spec as unknown as { protocols: Record<string, { upcaster?: string }> }).protocols["escalation"];
  if (esc !== undefined) delete esc.upcaster;
}`);
    const updated = await runTelar(binPath, ["update"], configDir, home, xdgEnv);
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    const checked = await runTelar(binPath, ["check"], configDir, home, xdgEnv);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).toMatch(/PINNED c-\d+ .*awaits: unknown field "awaits"/);
  });

  it("telar check prints zero PINNED lines once the escalation upcaster is declared and registered", async () => {
    const binPath = inject("telarBin");
    const { home, configDir, xdgEnv, writeCfg } = await preAwaitsEscalation();

    writeCfg("");
    const updated = await runTelar(binPath, ["update"], configDir, home, xdgEnv);
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    const checked = await runTelar(binPath, ["check"], configDir, home, xdgEnv);
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).not.toContain("PINNED");

    const adopted = await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv);
    expect(adopted.status, `${adopted.stdout}\n${adopted.stderr}`).toBe(0);
    const replayed = await runTelar(binPath, ["replay"], configDir, home, xdgEnv);
    expect(replayed.status, `${replayed.stdout}\n${replayed.stderr}`).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK esc-upcast");
  });

  it("notifies chief-of-staff as guild's stuck-case escalation target when an automated seat stalls", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(
      "host-stuck-target",
      [
        {
          project: "storefront",
          title: "Stuck escalation proof",
          doneWhen: "Checks green",
          subtraction: "None",
        },
      ],
      checkedRoot,
    );
    // Pass 1 spawns chief-of-staff and records the first wake failure on architect's unreachable remote;
    // Pass 2 repeats the same wake failure, transitioning architect to stuck and notifying chief-of-staff (telar#490).
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, `${pass1.stdout}\n${pass1.stderr}`).toBe(0);
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, `${pass2.stdout}\n${pass2.stderr}`).toBe(0);
    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], world.config, world.home, world.env),
    );
    const cosSeat = seatOf(status1, "chief-of-staff");
    const cosShow = await runTelar(binPath, ["show", "--json"], world.config, world.home, {
      ...world.env,
      TELAR_SEAT: `acme/${cosSeat}`,
    });
    expect(cosShow.status, cosShow.stderr).toBe(0);
    expect(cosShow.stdout).toContain("stuck-notice");
  });

  const displayBriefWorld = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = mkdtempSync(path.join(scratch, "guild-display-brief-"));
    const home = path.join(root, "home");
    const configDir = path.join(root, "team");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
    };
    mkdirSync(home, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
    writeFileSync(
      path.join(configDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";
export default guild.config({
  name: "display-brief",
  federation: true,
  areas: [{ id: "web" }],
  projects: [{
    id: "storefront",
    area: "web",
    kinds: ["service"],
    repos: [{ id: "storefront", remote: "https://github.com/acme/storefront.git", defaultBranch: "main", idealPath: "IDEAL.md", docsPath: "docs" }],
    doneWhen: "Checks pass",
    productionReady: false,
  }],
  initialCases: [{ area: "web", title: "CLI v3 rollout", question: "Ship display and briefs" }],
  seating: {
    roles: {
      user: { manual: true },
      "chief-of-staff": { manual: true },
      area: { manual: true },
      topic: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
      verifier: { manual: true },
    },
  },
});
`,
    );
    for (const cmd of [["update"], ["check"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }
    return { root, home, configDir, xdgEnv };
  });

  it("checks and hosts a federated guild config for protocol display and role briefs", async () => {
    await displayBriefWorld();
  });

  const displayBriefOrdered = checkpoint(async () => {
    const binPath = inject("telarBin");
    const state = await displayBriefWorld();
    const { root, home, configDir, xdgEnv } = state;

    const status1 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const cosSeat = seatOf(status1, "chief-of-staff");
    const orderFile = path.join(root, "order.json");
    writeFileSync(
      orderFile,
      JSON.stringify({
        _tag: "Order",
        project: "storefront",
        title: "Add protocol displays",
        doneWhen: "Every protocol renders its declared display",
        subtraction: "Remove fallback case titles",
        decisions: [
          {
            decision: "Conversation decision 1 oldest",
            why: "First recorded choice",
            evidence: [
              { kind: "file", id: "modules/protocols/lib/roles.ts", title: "Guild roles" },
            ],
          },
          {
            decision: "Conversation decision 2 second",
            why: "Second recorded choice",
            evidence: [],
          },
          {
            decision: "Conversation decision 3 third",
            why: "Third recorded choice",
            evidence: [],
          },
          {
            decision: "Conversation decision 4 newest",
            why: "Supersedes earlier choice for bounded display proof",
            evidence: [],
          },
        ],
      }),
    );
    const ordered = await runTelar(binPath, ["answer", "c-000002", orderFile], configDir, home, {
      ...xdgEnv,
      TELAR_SEAT: `display-brief/${cosSeat}`,
    });
    expect(ordered.status, `${ordered.stdout}\n${ordered.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    const status2 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const archSeat = seatOf(status2, "architect");
    return { ...state, cosSeat, archSeat };
  });

  it("opens an outcome with four conversation decisions on the scratch trail", async () => {
    await displayBriefOrdered();
  });

  it("renders declared protocol display and newest-first decisions in telar case", async () => {
    const binPath = inject("telarBin");
    const { home, configDir, xdgEnv, cosSeat, archSeat } = await displayBriefOrdered();
    const archEnv = { ...xdgEnv, TELAR_SEAT: `display-brief/${archSeat}` };

    const [caseOut, convCase, archShow] = await Promise.all([
      runTelar(binPath, ["case", "c-000003", "--color", "never", "--no-pager"], configDir, home, {
        ...archEnv,
      }),
      runTelar(binPath, ["case", "c-000002", "--color", "never", "--no-pager"], configDir, home, {
        ...xdgEnv,
        TELAR_SEAT: `display-brief/${cosSeat}`,
      }),
      runTelar(binPath, ["show", "--color", "never", "--no-pager"], configDir, home, archEnv),
    ]);

    expect(caseOut.status, `${caseOut.stdout}\n${caseOut.stderr}`).toBe(0);
    expect(caseOut.stdout).toContain("Add protocol displays");
    expect(caseOut.stdout).toContain("project area doneWhen subtraction");
    expect(caseOut.stdout).toContain("decisions:");

    expect(convCase.status, `${convCase.stdout}\n${convCase.stderr}`).toBe(0);
    expect(convCase.stdout).toContain("CLI v3 rollout");
    expect(convCase.stdout).toContain("Conversation decision 4 newest");
    expect(convCase.stdout).toContain("Conversation decision 3 third");
    expect(convCase.stdout).toContain("Conversation decision 2 second");
    expect(convCase.stdout).not.toContain("Conversation decision 1 oldest");

    expect(archShow.status, `${archShow.stdout}\n${archShow.stderr}`).toBe(0);
    expect(Buffer.byteLength(archShow.stdout, "utf8")).toBeLessThan(8192);
    expect(archShow.stdout).toContain("Add protocol displays");
    expect(archShow.stdout).not.toContain("outcome of c-000002");
  });

  it("surfaces the newest three decisions in a compact role brief once a case has four", async () => {
    const binPath = inject("telarBin");
    const { root, home, configDir, xdgEnv, archSeat } = await displayBriefOrdered();
    const archEnv = { ...xdgEnv, TELAR_SEAT: `display-brief/${archSeat}` };

    const designFile = path.join(root, "design.json");
    writeFileSync(
      designFile,
      JSON.stringify({
        _tag: "Design",
        summary: "Declare protocol display and role briefs",
        removes: "Remove fallback case titles",
        plan: [{ title: "Add display and briefs", estLines: 40 }],
        estimatedLines: 40,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Briefs stay under 8 KB per debt"],
        outOfScope: ["Unrelated runners"],
        decisions: [
          { decision: "Outcome decision 1 oldest", why: "Initial design note", evidence: [] },
          { decision: "Outcome decision 2 second", why: "Second design note", evidence: [] },
          { decision: "Outcome decision 3 third", why: "Third design note", evidence: [] },
          { decision: "Outcome decision 4 newest", why: "Latest design decision", evidence: [] },
        ],
      }),
    );
    const designed = await runTelar(binPath, ["answer", "c-000003", designFile], configDir, home, {
      ...archEnv,
    });
    expect(designed.status, `${designed.stdout}\n${designed.stderr}`).toBe(0);
    expect((await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv)).status).toBe(0);

    const status3 = parseStatusView(
      await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv),
    );
    const leadSeat = seatOf(status3, "lead");
    const leadShow = await runTelar(
      binPath,
      ["show", "--color", "never", "--no-pager"],
      configDir,
      home,
      { ...xdgEnv, TELAR_SEAT: `display-brief/${leadSeat}` },
    );
    expect(leadShow.status, `${leadShow.stdout}\n${leadShow.stderr}`).toBe(0);
    expect(Buffer.byteLength(leadShow.stdout, "utf8")).toBeLessThan(8192);
    expect(leadShow.stdout).toContain("Add protocol displays");
    expect(leadShow.stdout).toContain("Outcome decision 4 newest");
    expect(leadShow.stdout).toContain("Outcome decision 3 third");
    expect(leadShow.stdout).toContain("Outcome decision 2 second");
    expect(leadShow.stdout).not.toContain("Outcome decision 1 oldest");
  });

  // Live fake-GitHub proof of the 2026-12-09 PR replay using recorded real file metadata and
  // .gitattributes at each revision: #479, #483, #484, and split part #491 are refused into
  // size-refused before reading (even when #479 under-reports 112 prod lines), while #488 passes.
  const recordedPrByNumber = new Map(RECORDED_2026_12_09_PRS.map((f) => [f.number, f]));
  const recordedPrByHead = new Map(RECORDED_2026_12_09_PRS.map((f) => [f.headSha, f]));
  const recordedHeadOf = (prNum: number) => {
    const entry = recordedPrByNumber.get(prNum);
    if (entry === undefined) throw new Error(`missing fixture for PR #${String(prNum)}`);
    return entry.headSha;
  };
  let prodSizeServer: ReturnType<typeof createServer> | undefined;
  afterAll(async () => {
    if (prodSizeServer !== undefined && prodSizeServer.listening) {
      await new Promise<void>((resolve) => {
        prodSizeServer?.close(() => resolve());
      });
    }
  });

  const prodSizeReplayDesigned = checkpoint(async () => {
    const binPath = inject("telarBin");
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pullsMatch = /^\/repos\/acme\/api\/commits\/([^/]+)\/pulls$/.exec(url.pathname);
      if (pullsMatch !== null) {
        const head = pullsMatch[1] ?? "";
        const entry = recordedPrByHead.get(head);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify(
            entry === undefined
              ? []
              : [
                  {
                    number: entry.number,
                    head: { sha: entry.headSha },
                    base: { ref: entry.baseRef, sha: entry.baseSha },
                    state: "open",
                    html_url: `https://github.com/acme/api/pull/${String(entry.number)}`,
                  },
                ],
          ),
        );
        return;
      }
      const detailMatch = /^\/repos\/acme\/api\/pulls\/(\d+)$/.exec(url.pathname);
      if (detailMatch !== null) {
        const entry = recordedPrByNumber.get(Number(detailMatch[1]));
        if (entry !== undefined) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              number: entry.number,
              state: "open",
              head: { sha: entry.headSha },
              base: { ref: entry.baseRef, sha: entry.baseSha },
            }),
          );
          return;
        }
      }
      const filesMatch = /^\/repos\/acme\/api\/pulls\/(\d+)\/files$/.exec(url.pathname);
      if (filesMatch !== null) {
        const entry = recordedPrByNumber.get(Number(filesMatch[1]));
        if (entry !== undefined) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(entry.files));
          return;
        }
      }
      if (url.pathname === "/repos/acme/api/contents/.gitattributes") {
        const ref = url.searchParams.get("ref") ?? "";
        const entry = recordedPrByHead.get(ref);
        if (entry !== undefined && entry.gitattributes.length > 0) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              encoding: "base64",
              content: Buffer.from(entry.gitattributes, "utf8").toString("base64"),
            }),
          );
          return;
        }
      }
      res.writeHead(404);
      res.end();
    });
    prodSizeServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = server.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;

    const root = path.join(scratch, "host-prod-size-replay");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    const baseBundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
    const exportIdx = baseBundle.lastIndexOf("export{");
    const exportClause = baseBundle.slice(exportIdx);
    const callId = /([$\w]+)\s+as\s+call\b/.exec(exportClause)?.[1];
    const declareId = /([$\w]+)\s+as\s+declare\b/.exec(exportClause)?.[1];
    const guildId = /([$\w]+)\s+as\s+guild\b/.exec(exportClause)?.[1];
    const patchedBundle = `${baseBundle.slice(0, exportIdx)}
function __patchSpec(spec) {
  const out = JSON.parse(JSON.stringify(spec));
  const obs = out.checks["result.prod-size"]?.observe;
  if (obs && typeof obs.params === "object" && obs.params !== null) {
    obs.params.apiScheme = "http";
    obs.params.apiAuthority = ${JSON.stringify(authority)};
  }
  const guildGrant = out.roster.grants["guild"];
  if (guildGrant) {
    guildGrant.network.push({
      scheme: "http",
      authority: ${JSON.stringify(authority)},
      methods: ["GET"],
      pathPrefixes: ["/repos/"],
    });
  }
  return out;
}
const __call = (req) => {
  const res = ${callId ?? ""}(req);
  if (req && req.point === "install:spec" && res && res.type === "answer") {
    return { ...res, value: __patchSpec(res.value) };
  }
  return res;
};
const __guild = Object.freeze({
  ...${guildId ?? ""},
  config: (input) => {
    const cfg = ${guildId ?? ""}.config(input);
    return cfg && typeof cfg === "object" && "spec" in cfg && cfg.spec !== undefined
      ? { ...cfg, spec: __patchSpec(cfg.spec) }
      : cfg;
  },
});
export { __call as call, ${declareId ?? ""} as declare, __guild as guild };
`;
    writeFileSync(path.join(installDir, "local-installation.mjs"), patchedBundle, "utf8");

    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/local-installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "PR size checked against real diff",
      productionReady: false,
    },
  ],
  initialCases: [
    { project: "api-proj", title: "PR 479 replay", doneWhen: "Refused", subtraction: "Old 479" },
    { project: "api-proj", title: "PR 483 replay", doneWhen: "Refused", subtraction: "Old 483" },
    { project: "api-proj", title: "PR 484 replay", doneWhen: "Refused", subtraction: "Old 484" },
    { project: "api-proj", title: "PR 488 replay", doneWhen: "Passes", subtraction: "Old 488" },
    { project: "api-proj", title: "PR 491 split parent", doneWhen: "Part refused", subtraction: "Old 491" },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const showSeat = async (seat: string) => {
      const res = await runTelar(binPath, ["show", "--json", "--full"], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, res.stderr).toBe(0);
      const parsed: unknown = JSON.parse(res.stdout);
      if (!isJsonRecord(parsed)) throw new Error(`not a seat view: ${res.stdout}`);
      const rawCases = Array.isArray(parsed["cases"]) ? parsed["cases"] : [];
      const rawDebts = Array.isArray(parsed["debts"]) ? parsed["debts"] : [];
      const cases = rawCases.filter(isJsonRecord).map((c) => ({
        id: String(c["case"]),
        protocol: String(c["protocol"]),
        state: String(c["state"]),
        parent: typeof c["parent"] === "string" ? c["parent"] : null,
      }));
      const debts = rawDebts.filter(isJsonRecord).map((d) => ({
        case: String(d["case"]),
        shape: String(d["shape"]),
        waiting: d["waiting"] === true,
      }));
      return { cases, debts };
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    const designPayload = {
      _tag: "Design",
      decisions: [],
      summary: "Small targeted change",
      removes: "Legacy helper",
      plan: [{ title: "Apply change", estLines: 300 }],
      estimatedLines: 300,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    };
    for (const caseId of ["c-000002", "c-000003", "c-000004", "c-000005"] as const) {
      await answerJson(caseId, archSeat, `${caseId}-design`, designPayload);
    }
    await answerJson("c-000006", archSeat, "c6-large-design", {
      ...designPayload,
      summary: "Large multi-part feature exceeding 1000 lines",
      plan: [
        { title: "Part A", estLines: 650 },
        { title: "Part B", estLines: 550 },
      ],
      estimatedLines: 1200,
    });

    return {
      root,
      teamDir,
      home,
      archSeat,
      designPayload,
      hostOnce,
      statusJson,
      showSeat,
      answerJson,
    };
  });

  it("designs four root outcomes and one large split-parent design for the 2026-12-09 PR replay", async () => {
    await prodSizeReplayDesigned();
  });

  const prodSizeReplaySplit = checkpoint(async () => {
    const state = await prodSizeReplayDesigned();
    await state.hostOnce();
    const st2 = await state.statusJson();
    const leadSeat = seatOf(st2, "lead");
    const revSeat = seatOf(st2, "reviewer");
    const revView = await state.showSeat(revSeat);
    const designSizeCase = revView.cases.find((c) => c.parent === "c-000006")?.id ?? "";
    expect(designSizeCase).not.toBe("");
    await state.answerJson(designSizeCase, revSeat, "c6-judge-split", {
      option: "split",
      probability: 0.95,
      cost: 0.002,
      rationale: "Exceeds 1,000 production lines; split into stacked parts.",
      evidence: [
        {
          kind: "pull-request",
          id: "488",
          title: "Merged PR 488 of the same kind: 112 production lines",
        },
      ],
    });
    for (const caseId of ["c-000002", "c-000003", "c-000004", "c-000005"] as const) {
      await state.answerJson(caseId, leadSeat, `${caseId}-go`, { _tag: "Go", decisions: [] });
    }
    await state.hostOnce();
    await state.answerJson("c-000006", leadSeat, "c6-split", {
      _tag: "SplitPart",
      title: "PR 491 split part",
      doneWhen: "Part 491 refused on real prod diff",
      after: [],
      decisions: [],
    });
    return { ...state, leadSeat };
  });

  it("judges design-size with PR evidence and opens the split part for the 2026-12-09 PR replay", async () => {
    await prodSizeReplaySplit();
  });

  const prodSizeReplayPartReady = checkpoint(async () => {
    const state = await prodSizeReplaySplit();
    await state.hostOnce();
    const leadAfterSplit = await state.showSeat(state.leadSeat);
    const partCaseId =
      leadAfterSplit.cases.find((c) => c.protocol === "outcome" && c.parent === "c-000006")?.id ??
      "";
    expect(partCaseId).not.toBe("");
    await state.answerJson(partCaseId, state.archSeat, "part-design", state.designPayload);
    await state.hostOnce();
    await state.answerJson(partCaseId, state.leadSeat, "part-go", { _tag: "Go", decisions: [] });
    await state.hostOnce();
    return { ...state, partCaseId };
  });

  it("walks the split part to building alongside the four root outcomes", async () => {
    await prodSizeReplayPartReady();
  });

  const prodSizeReplayBuilt = checkpoint(async () => {
    const state = await prodSizeReplayPartReady();
    const st = await state.statusJson();
    const builders = st.seats.filter((s) => s.role === "builder");
    const builderByCase = new Map<string, string>();
    for (const s of builders) {
      const sv = await state.showSeat(s.seat);
      for (const d of sv.debts) {
        builderByCase.set(d.case, s.seat);
      }
    }

    const builtCases = [
      { caseId: "c-000002", head: recordedHeadOf(479), reportedProd: 112, reportedTotal: 112 },
      { caseId: "c-000003", head: recordedHeadOf(483), reportedProd: 300, reportedTotal: 600 },
      { caseId: "c-000004", head: recordedHeadOf(484), reportedProd: 300, reportedTotal: 1200 },
      { caseId: "c-000005", head: recordedHeadOf(488), reportedProd: 112, reportedTotal: 328 },
      {
        caseId: state.partCaseId,
        head: recordedHeadOf(491),
        reportedProd: 300,
        reportedTotal: 300,
      },
    ] as const;

    for (const entry of builtCases) {
      const bSeat = builderByCase.get(entry.caseId);
      if (bSeat === undefined) throw new Error(`no builder seated for ${entry.caseId}`);
      await state.answerJson(entry.caseId, bSeat, `${entry.caseId}-built`, {
        _tag: "Built",
        decisions: [],
        repo: "api",
        head: entry.head,
        prodChangedLines: entry.reportedProd,
        totalChangedLines: entry.reportedTotal,
        realStartCheck: { command: "just check", result: "passed" },
        removedLines: 5,
      });
    }

    await state.hostOnce();
    return state;
  });

  it("submits the 2026-12-09 Built answers and observes real PR production diffs via fake GitHub", async () => {
    await prodSizeReplayBuilt();
  });

  it("replays the 2026-12-09 PRs against fake GitHub: refuses #479, #483, #484 and split part #491 before reading and lets #488 enter reading", async () => {
    const state = await prodSizeReplayBuilt();

    const leadView = await state.showSeat(state.leadSeat);
    const stateByCase = new Map(leadView.cases.map((c) => [c.id, c.state]));
    expect(stateByCase.get("c-000002")).toBe("size-refused");
    expect(stateByCase.get("c-000003")).toBe("size-refused");
    expect(stateByCase.get("c-000004")).toBe("size-refused");
    expect(stateByCase.get(state.partCaseId)).toBe("size-refused");
    expect(stateByCase.get("c-000005")).toBe("reading");

    for (const refusedCase of ["c-000002", "c-000003", "c-000004", state.partCaseId] as const) {
      expect(
        leadView.cases.filter((c) => c.protocol === "reading" && c.parent === refusedCase),
      ).toEqual([]);
      expect(leadView.debts.some((d) => d.case === refusedCase && d.waiting)).toBe(true);
    }
    expect(
      leadView.cases.filter((c) => c.protocol === "reading" && c.parent === "c-000005"),
    ).toHaveLength(1);

    const trailPath = path.join(state.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rows = db.prepare("SELECT payload FROM facts WHERE kind = 'check-observed'").all();
    db.close();
    const observedByHead = new Map<
      string,
      {
        readonly ok: boolean;
        readonly readings?: Readonly<Record<string, unknown>>;
        readonly refs?: readonly { readonly kind: string; readonly id: string }[];
      }
    >();
    for (const row of rows) {
      const rawPayload = row["payload"];
      if (typeof rawPayload !== "string") continue;
      const parsed: unknown = JSON.parse(rawPayload);
      if (!isJsonRecord(parsed) || parsed["check"] !== "result.prod-size") continue;
      const args = isJsonRecord(parsed["args"]) ? parsed["args"] : undefined;
      const head = typeof args?.["head"] === "string" ? args["head"] : undefined;
      const evidence = isJsonRecord(parsed["evidence"]) ? parsed["evidence"] : undefined;
      if (head === undefined || typeof parsed["ok"] !== "boolean") continue;
      observedByHead.set(head, {
        ok: parsed["ok"],
        ...(isJsonRecord(evidence?.["readings"]) ? { readings: evidence["readings"] } : {}),
        ...(Array.isArray(evidence?.["refs"])
          ? {
              refs: evidence["refs"].filter(isJsonRecord).map((r) => ({
                kind: String(r["kind"]),
                id: String(r["id"]),
              })),
            }
          : {}),
      });
    }

    for (const [prNum, expectedProd, expectedFiles] of [
      [479, 3691, 25],
      [483, 3539, 36],
      [484, 3684, 37],
      [491, 4202, 22],
    ] as const) {
      const obs = observedByHead.get(recordedHeadOf(prNum));
      expect(obs?.ok, `PR #${String(prNum)}`).toBe(false);
      expect(obs?.readings?.["prodLines"]).toBe(expectedProd);
      expect(obs?.readings?.["prodFiles"]).toBe(expectedFiles);
      const refusal = obs?.refs?.find((r) => r.kind === "size-refusal");
      expect(refusal?.id).toContain(`PR #${String(prNum)}`);
      expect(refusal?.id).toContain("stacked parts");
    }
    const obs488 = observedByHead.get(recordedHeadOf(488));
    expect(obs488?.ok).toBe(true);
    expect(obs488?.readings?.["prodLines"]).toBe(112);
    expect(obs488?.readings?.["prodFiles"]).toBe(6);
  });

  let withdrawServer: ReturnType<typeof createServer> | undefined;
  afterAll(async () => {
    if (withdrawServer !== undefined && withdrawServer.listening) {
      await new Promise<void>((resolve) => {
        withdrawServer?.close(() => resolve());
      });
    }
  });

  const withdrawLiveOrdered = checkpoint(async () => {
    const binPath = inject("telarBin");
    const patchedPulls: { readonly number: number; readonly body: string }[] = [];
    const openPulls: {
      readonly number: number;
      readonly state: string;
      readonly merged_at: string | null;
      readonly head: {
        readonly sha: string;
        readonly ref: string;
        readonly repo?: { readonly full_name: string } | null;
      };
    }[] = [];

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/repos/acme/api/pulls") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(openPulls));
        return;
      }
      const patchMatch = /^\/repos\/acme\/api\/pulls\/(\d+)$/.exec(url.pathname);
      if (req.method === "PATCH" && patchMatch !== null) {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          const num = Number(patchMatch[1]);
          const body = Buffer.concat(chunks).toString("utf8");
          patchedPulls.push({ number: num, body });
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ number: num, state: "closed" }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    withdrawServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = server.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;

    const root = path.join(scratch, "host-withdraw-close-prs");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  grants: {
    githubApi: {
      scheme: "http",
      authority: ${JSON.stringify(authority)},
      methods: ["GET", "PATCH"],
      pathPrefixes: ["/repos/"],
    },
  },
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Checks green",
      productionReady: false,
    },
    {
      id: "other-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "other",
          remote: "git@github.com:acme/other.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Checks green",
      productionReady: false,
    },
  ],
  initialCases: [
    { area: "web", title: "Live withdraw topic", question: "Track withdraw and independent order" },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const showCases = async (seat: string) => {
      const res = await runTelar(binPath, ["show", "--json", "--full"], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, res.stderr).toBe(0);
      const parsed: unknown = JSON.parse(res.stdout);
      if (!isJsonRecord(parsed) || !Array.isArray(parsed["cases"])) {
        throw new Error(`unexpected show output: ${res.stdout}`);
      }
      return parsed["cases"].filter(isJsonRecord).map((c) => ({
        id: String(c["case"]),
        protocol: String(c["protocol"]),
        state: String(c["state"]),
        phase: String(c["phase"]),
        parent: typeof c["parent"] === "string" ? c["parent"] : null,
      }));
    };

    await hostOnce();
    const st0 = await statusJson();
    const cosSeat = seatOf(st0, "chief-of-staff");
    const convCase = (await showCases(cosSeat)).find((c) => c.protocol === "conversation");
    if (convCase === undefined) throw new Error("expected initial conversation case");

    await answerJson(convCase.id, cosSeat, "order-main", {
      _tag: "Order",
      project: "api-proj",
      title: "Outcome to withdraw",
      doneWhen: "Checks green",
      subtraction: "Remove old code",
      decisions: [],
    });
    await hostOnce();

    const outcomeCase = (await showCases(cosSeat)).find(
      (c) => c.protocol === "outcome" && c.parent === convCase.id,
    );
    if (outcomeCase === undefined) throw new Error("expected ordered outcome");
    const archSeat = seatOf(await statusJson(), "architect");

    return {
      binPath,
      teamDir,
      home,
      cosSeat,
      archSeat,
      convId: convCase.id,
      outcomeId: outcomeCase.id,
      openPulls,
      patchedPulls,
      hostOnce,
      statusJson,
      answerJson,
      showCases,
    };
  });

  const withdrawLiveBuilt = checkpoint(async () => {
    const ordered = await withdrawLiveOrdered();
    await ordered.answerJson(ordered.outcomeId, ordered.archSeat, "design", {
      _tag: "Design",
      summary: "Pure code move for live withdraw proof",
      removes: "Old file location",
      plan: [{ title: "Move module", estLines: 40 }],
      estimatedLines: 40,
      sizeReference: {
        pr: { kind: "pull-request", id: "100", title: "Similar small move" },
        prodLines: 40,
        sameKind: "Small file move",
      },
      changeKind: "move",
      invariants: ["Behavior unchanged"],
      outOfScope: [],
      decisions: [],
    });
    await ordered.hostOnce();
    const leadSeat = seatOf(await ordered.statusJson(), "lead");
    await ordered.answerJson(ordered.outcomeId, leadSeat, "go", { _tag: "Go", decisions: [] });
    await ordered.hostOnce();

    return { ...ordered, leadSeat };
  });

  const withdrawLiveReady = checkpoint(async () => {
    const base = await withdrawLiveBuilt();
    const builderSeat = seatOf(await base.statusJson(), "builder");
    const builtHead = "cafe0123456789abcdef0123456789abcdef0123";
    await base.answerJson(base.outcomeId, builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head: builtHead,
      prodChangedLines: 40,
      totalChangedLines: 40,
      removedLines: 20,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await base.hostOnce();

    await base.answerJson(base.outcomeId, base.leadSeat, "escalate", {
      _tag: "LeadEscalation",
      title: "Needs separate follow-up",
      doneWhen: "Chief decides",
      area: "web",
      question: "Order separate work?",
    });
    await base.hostOnce();

    const escCase = (await base.showCases(base.cosSeat)).find(
      (c) => c.protocol === "escalation" && c.parent === base.outcomeId,
    );
    if (escCase === undefined) throw new Error("expected open escalation");

    await base.answerJson(escCase.id, base.cosSeat, "order-independent", {
      _tag: "Order",
      project: "other-proj",
      title: "Independent follow-up",
      doneWhen: "Lands independently",
      subtraction: "Remove workaround",
      decisions: [],
    });
    await base.hostOnce();

    const cases = await base.showCases(base.cosSeat);
    const readingCase = cases.find((c) => c.protocol === "reading" && c.parent === base.outcomeId);
    const independentCase = cases.find(
      (c) => c.protocol === "outcome" && c.parent === base.convId && c.id !== base.outcomeId,
    );
    if (readingCase === undefined || independentCase === undefined) {
      throw new Error("expected reading and independent outcome under conversation");
    }

    return {
      ...base,
      builderSeat,
      builtHead,
      readingId: readingCase.id,
      escId: escCase.id,
      independentId: independentCase.id,
    };
  });

  it("orders a live outcome for withdraw proof", async () => {
    const state = await withdrawLiveOrdered();
    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.state).toBe("designing");
  });

  it("walks a live outcome to building before withdraw proof", async () => {
    const state = await withdrawLiveBuilt();
    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.state).toBe("building");
  });

  it("prepares a live outcome in reading with an escalation that ordered an independent outcome under conversation", async () => {
    const state = await withdrawLiveReady();
    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.state).toBe("reading");
    expect(byId.get(state.readingId)?.phase).toBe("open");
    expect(byId.get(state.escId)?.phase).toBe("open");
    expect(byId.get(state.independentId)?.parent).toBe(state.convId);
    expect(byId.get(state.independentId)?.phase).toBe("open");
  });

  it("withdraws the live outcome from reading, closes matching open PRs via action:run read view, and keeps the independent outcome open", async () => {
    const state = await withdrawLiveReady();
    state.openPulls.splice(
      0,
      state.openPulls.length,
      {
        number: 101,
        state: "open",
        merged_at: null,
        head: { sha: state.builtHead, ref: "feat/built-head", repo: { full_name: "acme/api" } },
      },
      {
        number: 102,
        state: "open",
        merged_at: null,
        head: {
          sha: "1111111111111111111111111111111111111111",
          ref: `proof/acme/${state.outcomeId}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 103,
        state: "open",
        merged_at: null,
        head: {
          sha: "2222222222222222222222222222222222222222",
          ref: `seat/acme/${state.builderSeat}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 104,
        state: "open",
        merged_at: null,
        head: {
          sha: "3333333333333333333333333333333333333333",
          ref: "feat/unrelated",
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 105,
        state: "open",
        merged_at: "2026-01-01T00:00:00Z",
        head: {
          sha: state.builtHead,
          ref: "feat/already-merged",
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 106,
        state: "open",
        merged_at: null,
        head: {
          sha: "4444444444444444444444444444444444444444",
          ref: `seat/other-inst/${state.builderSeat}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 107,
        state: "open",
        merged_at: null,
        head: {
          sha: "5555555555555555555555555555555555555555",
          ref: `seat/acme/${state.builderSeat}`,
          repo: { full_name: "fork-user/api" },
        },
      },
      {
        number: 108,
        state: "open",
        merged_at: null,
        head: {
          sha: "6666666666666666666666666666666666666666",
          ref: `proof/other-inst/${state.outcomeId}`,
          repo: { full_name: "acme/api" },
        },
      },
      {
        number: 109,
        state: "open",
        merged_at: null,
        head: {
          sha: "7777777777777777777777777777777777777777",
          ref: `proof/${state.outcomeId}`,
          repo: { full_name: "acme/api" },
        },
      },
    );

    const withdrawn = await runTelar(
      state.binPath,
      ["withdraw", state.outcomeId, "--reason", "Withdrawn live on host"],
      state.teamDir,
      state.home,
      { TELAR_SEAT: `acme/${state.cosSeat}` },
    );
    expect(withdrawn.status, `${withdrawn.stdout}\n${withdrawn.stderr}`).toBe(0);

    await state.hostOnce();

    expect(state.patchedPulls.map((p) => p.number)).toEqual([101, 103]);
    for (const p of state.patchedPulls) {
      expect(JSON.parse(p.body)).toEqual({ state: "closed" });
    }

    const byId = new Map((await state.showCases(state.cosSeat)).map((c) => [c.id, c]));
    expect(byId.get(state.outcomeId)?.phase).toBe("cancelled");
    expect(byId.get(state.readingId)?.phase).toBe("cancelled");
    expect(byId.get(state.escId)?.phase).toBe("cancelled");
    expect(byId.get(state.independentId)?.phase).toBe("open");
    expect(byId.get(state.independentId)?.state).toBe("designing");
    expect(byId.get(state.independentId)?.parent).toBe(state.convId);

    const trailPath = path.join(state.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const actions = db
      .prepare("SELECT payload FROM facts WHERE kind = 'action-completed'")
      .all()
      .map((r): unknown => JSON.parse(String(r["payload"])))
      .filter(isJsonRecord);
    db.close();
    expect(actions).toContainEqual(
      expect.objectContaining({
        action: "guild/action/github-close-outcome-prs/1",
        ok: true,
      }),
    );

    const replayed = await runTelar(state.binPath, ["replay"], state.teamDir, state.home);
    expect(replayed.status, replayed.stderr).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK");
  });
});

describe("live fake-GitHub release.published gate", () => {
  let releaseServer: ReturnType<typeof createServer> | undefined;

  afterAll(async () => {
    if (releaseServer !== undefined && releaseServer.listening) {
      await new Promise<void>((resolve) => {
        releaseServer?.close(() => resolve());
      });
    }
  });

  const releaseGateBuilt = checkpoint(async () => {
    const binPath = inject("telarBin");
    const head = "deadbeef1234";
    const mergeSha = "c".repeat(40);
    let published = false;
    let merged = false;

    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 11,
              state: merged ? "closed" : "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/11",
              merged_at: merged ? "2026-12-01T10:00:00Z" : null,
              merge_commit_sha: merged ? mergeSha : null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/11/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 20, deletions: 5, changes: 25 }]),
        );
        return;
      }
      if (
        url.pathname === `/repos/acme/api/commits/${head}/check-runs` ||
        url.pathname === `/repos/acme/api/commits/${mergeSha}/check-runs`
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            check_runs: [{ name: "build", status: "completed", conclusion: "success" }],
          }),
        );
        return;
      }
      if (
        url.pathname === `/repos/acme/api/commits/${head}/status` ||
        url.pathname === `/repos/acme/api/commits/${mergeSha}/status`
      ) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ statuses: [] }));
        return;
      }
      if (url.pathname === "/repos/acme/api/releases/latest") {
        if (!published) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(JSON.stringify({ message: "Not Found" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            tag_name: "v1.0.0",
            draft: false,
            prerelease: false,
            published_at: "2026-12-01T11:00:00Z",
            html_url: "https://github.com/acme/api/releases/tag/v1.0.0",
          }),
        );
        return;
      }
      if (url.pathname === `/repos/acme/api/compare/${mergeSha}...v1.0.0`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ status: "ahead", ahead_by: 1, behind_by: 0 }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    releaseServer = server;
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = server.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;

    const root = path.join(scratch, "host-release-gate");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    const baseBundle = readFileSync(path.join(INSTALL_DIR, "installation.mjs"), "utf8");
    const exportIdx = baseBundle.lastIndexOf("export{");
    const exportClause = baseBundle.slice(exportIdx);
    const callId = /([$\w]+)\s+as\s+call\b/.exec(exportClause)?.[1];
    const declareId = /([$\w]+)\s+as\s+declare\b/.exec(exportClause)?.[1];
    const guildId = /([$\w]+)\s+as\s+guild\b/.exec(exportClause)?.[1];
    const patchedBundle = `${baseBundle.slice(0, exportIdx)}
function __patchSpec(spec) {
  const out = JSON.parse(JSON.stringify(spec));
  for (const checkName of ["ci.green", "github.merged", "result.prod-size", "release.published"]) {
    const obs = out.checks[checkName]?.observe;
    if (obs && typeof obs.params === "object" && obs.params !== null) {
      obs.params.apiScheme = "http";
      obs.params.apiAuthority = ${JSON.stringify(authority)};
    }
  }
  for (const grantKey of ["telar.std", "guild"]) {
    const grant = out.roster.grants[grantKey];
    if (grant) {
      grant.network.push({
        scheme: "http",
        authority: ${JSON.stringify(authority)},
        methods: ["GET"],
        pathPrefixes: ["/repos/"],
      });
    }
  }
  return out;
}
const __call = (req) => {
  const res = ${callId ?? ""}(req);
  if (req && req.point === "install:spec" && res && res.type === "answer") {
    return { ...res, value: __patchSpec(res.value) };
  }
  return res;
};
const __guild = Object.freeze({
  ...${guildId ?? ""},
  config: (input) => {
    const cfg = ${guildId ?? ""}.config(input);
    return cfg && typeof cfg === "object" && "spec" in cfg && cfg.spec !== undefined
      ? { ...cfg, spec: __patchSpec(cfg.spec) }
      : cfg;
  },
});
export { __call as call, ${declareId ?? ""} as declare, __guild as guild };
`;
    writeFileSync(path.join(installDir, "local-installation.mjs"), patchedBundle, "utf8");
    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/local-installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Merged commit reaches a published release",
      productionReady: false,
    },
  ],
  initialCases: [
    { project: "api-proj", title: "Wait for release", doneWhen: "In release", subtraction: "Old" },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old code",
      plan: [{ title: "Apply change", estLines: 25 }],
      estimatedLines: 25,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior stays intact"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();
    const builderSeat = seatOf(await statusJson(), "builder");
    await answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head,
      prodChangedLines: 25,
      totalChangedLines: 25,
      removedLines: 5,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await hostOnce();
    return {
      binPath,
      teamDir,
      home,
      head,
      mergeSha,
      leadSeat,
      hostOnce,
      statusJson,
      answerJson,
      markMerged: () => {
        merged = true;
      },
      publishRelease: () => {
        published = true;
      },
    };
  });

  it("drives an outcome to Built against fake GitHub for the release gate", async () => {
    await releaseGateBuilt();
  });

  const releaseGateAccepted = checkpoint(async () => {
    const state = await releaseGateBuilt();
    const revSeat = seatOf(await state.statusJson(), "reviewer");
    await state.answerJson("c-000003", revSeat, "ready", {
      _tag: "Ready",
      findings: [],
      testFindings: [],
      priorResolutions: [],
    });
    await state.answerJson("c-000002", state.leadSeat, "accept", { _tag: "Accept", decisions: [] });
    await state.hostOnce();
    return state;
  });

  it("drives a built PR through reading and accept against fake GitHub for the release gate", async () => {
    await releaseGateAccepted();
  });

  const releaseGateWaiting = checkpoint(async () => {
    const state = await releaseGateAccepted();
    state.markMerged();
    await state.answerJson("c-000002", state.leadSeat, "merge", { _tag: "Merge", decisions: [] });
    // Pass 1 observes github.merged (-> main-checking); Pass 2 observes merge-commit ci.green (-> release-waiting);
    // Pass 3 observes release.published while only a prerelease exists (stays in release-waiting).
    await state.hostOnce();
    await state.hostOnce();
    await state.hostOnce();
    return state;
  });

  it("keeps a green merged outcome waiting in release-waiting with the unobservable reason shown", async () => {
    const state = await releaseGateWaiting();
    const caseOut = await runTelar(state.binPath, ["case", "c-000002"], state.teamDir, state.home);
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain("release-waiting");
    expect(caseOut.stdout).toContain("release.published");
  });

  it("advances from release-waiting to released and auto-closes once a published release contains the merge commit", async () => {
    const state = await releaseGateWaiting();
    state.publishRelease();
    await state.hostOnce();

    const closedCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(closedCase.status, closedCase.stderr).toBe(0);
    expect(closedCase.stdout).toContain("c-000002 outcome closed");
    expect(closedCase.stdout).toContain("release.published release v1.0.0");

    const trailPath = path.join(state.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    const rows = db.prepare("SELECT payload FROM facts WHERE kind = 'check-observed'").all();
    db.close();
    const releaseFact = rows
      .map((r) => (typeof r["payload"] === "string" ? (JSON.parse(r["payload"]) as unknown) : null))
      .find(
        (p): p is Record<string, unknown> => isJsonRecord(p) && p["check"] === "release.published",
      );
    expect(releaseFact).toBeDefined();
    expect(releaseFact?.["ok"]).toBe(true);
    expect(releaseFact?.["evidence"]).toEqual({
      at: "2026-12-01T11:00:00.000Z",
      refs: [
        { kind: "release", id: "v1.0.0", url: "https://github.com/acme/api/releases/tag/v1.0.0" },
        { kind: "commit", id: state.mergeSha },
      ],
    });
  });
});

describe("live fake-GitHub result.prod-size rate-limit recovery", () => {
  let sizeServer: ReturnType<typeof createServer> | undefined;

  afterAll(async () => {
    if (sizeServer !== undefined && sizeServer.listening) {
      await new Promise<void>((resolve) => {
        sizeServer?.close(() => resolve());
      });
    }
  });

  const sizeRateLimitBuilding = checkpoint(async () => {
    const binPath = inject("telarBin");
    const head = "deadbeef5678";
    let rateLimited = true;
    const srv = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (rateLimited) {
        res.writeHead(403, {
          "content-type": "application/json",
          "x-ratelimit-remaining": "0",
        });
        res.end(JSON.stringify({ message: "API rate limit exceeded for user ID 1." }));
        return;
      }
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 12,
              state: "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/12",
              merged_at: null,
              merge_commit_sha: null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/12/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 15, deletions: 5, changes: 20 }]),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Not Found" }));
    });
    sizeServer = srv;
    await new Promise<void>((resolve) => {
      srv.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = srv.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;
    const root = path.join(scratch, "host-size-rate-limit");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "acme",
  areas: [{ id: "web" }],
  grants: {
    githubApi: {
      scheme: "http",
      authority: ${JSON.stringify(authority)},
      methods: ["GET", "PATCH"],
      pathPrefixes: ["/repos/"],
    },
  },
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Size check recovers after rate limit",
      productionReady: false,
    },
  ],
  initialCases: [
    { project: "api-proj", title: "Recover size gate", doneWhen: "Reviewed", subtraction: "Old" },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], teamDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old code",
      plan: [{ title: "Apply change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Existing behavior stays intact"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();
    return {
      binPath,
      teamDir,
      home,
      head,
      leadSeat,
      hostOnce,
      statusJson,
      answerJson,
      clearRateLimit: () => {
        rateLimited = false;
      },
    };
  });

  it("drives an outcome to building against a rate-limited fake GitHub", async () => {
    await sizeRateLimitBuilding();
  });

  const sizeRateLimitRefused = checkpoint(async () => {
    const state = await sizeRateLimitBuilding();
    const builderSeat = seatOf(await state.statusJson(), "builder");
    await state.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head: state.head,
      prodChangedLines: 20,
      totalChangedLines: 20,
      removedLines: 5,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.hostOnce();
    return state;
  });

  it("moves result-sizing to size-refused with observer-error in telar case on a 403 rate limit", async () => {
    const state = await sizeRateLimitRefused();
    const blockedCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(blockedCase.status, blockedCase.stderr).toBe(0);
    expect(blockedCase.stdout).toContain("size-refused");
    expect(blockedCase.stdout).toContain("GITHUB_RATE_LIMITED");
  });

  it("recovers from size-refused to reading on RetrySize once the rate limit clears", async () => {
    const state = await sizeRateLimitRefused();
    state.clearRateLimit();
    await state.answerJson("c-000002", state.leadSeat, "retry-size", {
      _tag: "RetrySize",
      decisions: [],
    });
    await state.hostOnce();

    const recoveredCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(recoveredCase.status, recoveredCase.stderr).toBe(0);
    expect(recoveredCase.stdout).toContain("c-000002 outcome reading");
  });
});

describe("reading display title and upcast", () => {
  const readingTitleShaped = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "reading-title-live");
    const configDir = path.join(root, "acme");
    const home = path.join(root, "home");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const outcomeTitle = "Trim sha from reading title";
    const head = "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2";
    writeFileSync(
      path.join(configDir, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [
          {
            project: "storefront",
            title: outcomeTitle,
            doneWhen: "Reading titles omit the 40-char sha",
            subtraction: "Remove sha from reading title",
          },
        ],
        seating: {
          roles: {
            area: { manual: true },
            "chief-of-staff": { manual: true },
            user: { manual: true },
            lead: { manual: true },
            architect: { manual: true },
            builder: { manual: true },
            reviewer: { manual: true },
          },
        },
      }),
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], configDir, home);
    expect(updated.status, updated.stderr).toBe(0);

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], configDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], configDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], configDir, home, {
        TELAR_SEAT: `acme/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Remove sha from title",
      plan: [{ title: "Update title", estLines: 25 }],
      estimatedLines: 25,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Title omits sha"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();

    return { binPath, configDir, home, outcomeTitle, head, hostOnce, statusJson, answerJson };
  });

  it("shapes an outcome for the live reading title check", async () => {
    await readingTitleShaped();
  });

  const readingTitleOpened = checkpoint(async () => {
    const state = await readingTitleShaped();
    const builderSeat = seatOf(await state.statusJson(), "builder");
    await state.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: state.head,
      prodChangedLines: 25,
      totalChangedLines: 25,
      removedLines: 5,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.hostOnce();
    return state;
  });

  it("renders reading titles as <reader> reading of <case> · <title> without the 40-char sha across case, cases, status, and show", async () => {
    const state = await readingTitleOpened();
    const expectedTitle = `reviewer reading of c-000002 · ${state.outcomeTitle}`;

    const caseOut = await runTelar(
      state.binPath,
      ["case", "c-000003"],
      state.configDir,
      state.home,
    );
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain(expectedTitle);
    expect(caseOut.stdout).not.toContain(state.head);
    expect(caseOut.stdout).toMatch(/fields\s+outcome outcomeTitle\b.*\bhead\b/);

    const caseDataOut = await runTelar(
      state.binPath,
      ["case", "c-000003", "--data"],
      state.configDir,
      state.home,
    );
    expect(caseDataOut.status, caseDataOut.stderr).toBe(0);
    expect(caseDataOut.stdout).toContain(expectedTitle);
    const dataTitleLine =
      caseDataOut.stdout.split("\n").find((l) => l.includes(expectedTitle)) ?? "";
    expect(dataTitleLine).not.toContain(state.head);
    expect(caseDataOut.stdout).toContain(`head: ${state.head}`);

    const casesOut = await runTelar(state.binPath, ["cases"], state.configDir, state.home);
    expect(casesOut.status, casesOut.stderr).toBe(0);
    expect(casesOut.stdout).toContain(expectedTitle);
    expect(casesOut.stdout).not.toContain(state.head);

    const statusOut = await runTelar(state.binPath, ["status"], state.configDir, state.home);
    expect(statusOut.status, statusOut.stderr).toBe(0);
    expect(statusOut.stdout).toContain(expectedTitle);
    expect(statusOut.stdout).not.toContain(state.head);

    const revSeat = seatOf(await state.statusJson(), "reviewer");
    const showOut = await runTelar(state.binPath, ["show"], state.configDir, state.home, {
      TELAR_SEAT: `acme/${revSeat}`,
    });
    expect(showOut.status, showOut.stderr).toBe(0);
    expect(showOut.stdout).toContain(expectedTitle);
    const showTitleLine = showOut.stdout.split("\n").find((l) => l.includes(expectedTitle)) ?? "";
    expect(showTitleLine).not.toContain(state.head);
    expect(showOut.stdout).toContain(state.head);
  });

  const preReadingTitleShaped = checkpoint(async () => {
    const binPath = inject("telarBin");
    const root = path.join(scratch, "reading-upcast-live");
    const configDir = path.join(root, "team");
    const home = path.join(root, "home");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
    };
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });

    const head = "deadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
    const teamOpts = {
      ...ACME_CONFIG,
      name: "read-upcast",
      initialCases: [
        {
          project: "storefront",
          title: "Pre-upgrade outcome",
          doneWhen: "Upcasts cleanly",
          subtraction: "Old reading title",
        },
      ],
      seating: {
        roles: {
          area: { manual: true },
          "chief-of-staff": { manual: true },
          user: { manual: true },
          lead: { manual: true },
          architect: { manual: true },
          builder: { manual: true },
          reviewer: { manual: true },
        },
      },
    };
    const writeCfg = (transform: string) => {
      writeFileSync(
        path.join(configDir, "telar.config.ts"),
        `import { guild } from "../installation/installation.mjs";
const cfg = guild.config(${JSON.stringify(teamOpts, null, 2)});
${transform}
export default cfg;
`,
        "utf8",
      );
    };

    // Pre-upgrade spec: reading had no outcome/outcomeTitle fields and interpolated head in display.title.
    writeCfg(`
if (cfg.spec !== undefined) {
  const spec = cfg.spec as unknown as {
    protocols: Record<string, {
      upcaster?: string;
      display?: { title?: string; fields?: string[] };
      engineManagedFields: Record<string, unknown>;
      steps: Array<{ name: string; then: Array<{ kind: string; dataMap?: Record<string, unknown> }> }>;
    }>;
    schemas: Record<string, { fields: Record<string, unknown> }>;
  };
  const reading = spec.protocols["reading"];
  const readingSchema = spec.schemas["reading-data"];
  if (reading !== undefined && readingSchema !== undefined) {
    delete reading.upcaster;
    delete readingSchema.fields["outcome"];
    delete readingSchema.fields["outcomeTitle"];
    delete reading.engineManagedFields["outcome"];
    delete reading.engineManagedFields["outcomeTitle"];
    if (reading.display !== undefined) {
      reading.display.title = "{{reader}} reading on {{project}} ({{head}})";
      reading.display.fields = (reading.display.fields ?? []).filter((f) => f !== "outcome" && f !== "outcomeTitle");
    }
  }
  const outcome = spec.protocols["outcome"];
  if (outcome !== undefined) {
    for (const s of outcome.steps) {
      for (const eff of s.then) {
        if (eff.kind === "open-child" && eff.dataMap !== undefined) {
          delete eff.dataMap["outcome"];
          delete eff.dataMap["outcomeTitle"];
        }
      }
    }
  }
}`);

    for (const cmd of [["update"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], configDir, home, xdgEnv);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], configDir, home, {
        ...xdgEnv,
        TELAR_SEAT: `read-upcast/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    const archSeat = seatOf(await statusJson(), "architect");
    await answerJson("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Small change",
      removes: "Old path",
      plan: [{ title: "Apply change", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Clean upgrade"],
      outOfScope: [],
    });
    await hostOnce();
    const leadSeat = seatOf(await statusJson(), "lead");
    await answerJson("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    await hostOnce();

    return { binPath, configDir, home, xdgEnv, head, writeCfg, hostOnce, statusJson, answerJson };
  });

  it("shapes a pre-upgrade outcome before opening its legacy reading", async () => {
    await preReadingTitleShaped();
  });

  const preReadingTitleOpened = checkpoint(async () => {
    const state = await preReadingTitleShaped();
    const builderSeat = seatOf(await state.statusJson(), "builder");
    await state.answerJson("c-000002", builderSeat, "built", {
      _tag: "Built",
      decisions: [],
      repo: "storefront",
      head: state.head,
      prodChangedLines: 20,
      totalChangedLines: 20,
      removedLines: 4,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.hostOnce();
    return state;
  });

  it("opens a pre-upgrade reading without outcome/outcomeTitle", async () => {
    await preReadingTitleOpened();
  });

  it("upcasts a pre-upgrade open reading through guild/upcaster/reading/1 with zero PINNED lines and rendered title", async () => {
    const state = await preReadingTitleOpened();
    state.writeCfg("");

    const updated = await runTelar(
      state.binPath,
      ["update"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    const checked = await runTelar(
      state.binPath,
      ["check"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).not.toContain("PINNED");

    await state.hostOnce();
    const replayed = await runTelar(
      state.binPath,
      ["replay"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(replayed.status, `${replayed.stdout}\n${replayed.stderr}`).toBe(0);
    expect(replayed.stdout).toContain("REPLAY_OK read-upcast");

    const caseOut = await runTelar(
      state.binPath,
      ["case", "c-000003"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain("reviewer reading of c-000002 · storefront");
    expect(caseOut.stdout).not.toContain("{{");
  });
});

describe("live host repo-id admission gate", () => {
  let repoGateServer: ReturnType<typeof createServer> | undefined;

  afterAll(async () => {
    if (repoGateServer !== undefined && repoGateServer.listening) {
      await new Promise<void>((resolve) => {
        repoGateServer?.close(() => resolve());
      });
    }
  });

  const repoGateBuilding = checkpoint(async () => {
    const binPath = inject("telarBin");
    const head = "cafe01234567";
    let githubHits = 0;
    const srv = createServer((req, res) => {
      githubHits += 1;
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 42,
              state: "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/42",
              merged_at: null,
              merge_commit_sha: null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/42/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 12, deletions: 4, changes: 16 }]),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Not Found" }));
    });
    repoGateServer = srv;
    await new Promise<void>((resolve) => {
      srv.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = srv.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;
    const root = path.join(scratch, "host-repo-id-gate");
    const installDir = path.join(root, "installation");
    const teamDir = path.join(root, "acme-repo-gate");
    const home = path.join(root, "home");
    mkdirSync(teamDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, installDir, { recursive: true });

    writeFileSync(
      path.join(teamDir, "telar.config.ts"),
      `import { guild } from "../installation/installation.mjs";

export default guild.config({
  name: "acme-repo-gate",
  areas: [{ id: "web" }],
  grants: {
    githubApi: {
      scheme: "http",
      authority: ${JSON.stringify(authority)},
      methods: ["GET", "PATCH"],
      pathPrefixes: ["/repos/"],
    },
  },
  projects: [
    {
      id: "api-proj",
      area: "web",
      kinds: ["service"],
      repos: [
        {
          id: "api",
          remote: "git@github.com:acme/api.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
        {
          id: "worker",
          remote: "git@github.com:acme/worker.git",
          defaultBranch: "main",
          idealPath: "docs/ideal.md",
          ci: { _tag: "Checks", requiredChecks: ["build"] },
        },
      ],
      doneWhen: "Repo ids are admitted only from repos[].id",
      productionReady: false,
    },
  ],
  initialCases: [
    {
      project: "api-proj",
      title: "Admit repo id only",
      doneWhen: "Built admits configured repo id only",
      subtraction: "Removes free-text repo",
    },
  ],
  seating: {
    roles: {
      area: { manual: true },
      "chief-of-staff": { manual: true },
      user: { manual: true },
      lead: { manual: true },
      architect: { manual: true },
      builder: { manual: true },
      reviewer: { manual: true },
    },
  },
});
`,
      "utf8",
    );

    const updated = await runTelar(binPath, ["update"], teamDir, home);
    expect(updated.status, updated.stderr).toBe(0);
    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], teamDir, home);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const statusJson = async () => {
      const res = await runTelar(binPath, ["status", "--json"], teamDir, home);
      expect(res.status, res.stderr).toBe(0);
      return parseStatusView(res);
    };
    const submitRaw = async (
      caseId: string,
      seat: string,
      name: string,
      payload: object,
      extraArgs: readonly string[] = [],
    ) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      return runTelar(binPath, ["answer", caseId, p, ...extraArgs], teamDir, home, {
        TELAR_SEAT: `acme-repo-gate/${seat}`,
      });
    };

    await hostOnce();
    const archSeat = seatOf(await statusJson(), "architect");
    const designRes = await submitRaw("c-000002", archSeat, "design", {
      _tag: "Design",
      decisions: [],
      summary: "Narrow repo to enum",
      removes: "Free-text repo",
      plan: [{ title: "Apply enum", estLines: 20 }],
      estimatedLines: 20,
      sizeReference: HOST_SIZE_REFERENCE,
      changeKind: "same-shape",
      invariants: ["Built admits configured repo ids only"],
      outOfScope: [],
    });
    expect(designRes.status, `${designRes.stdout}\n${designRes.stderr}`).toBe(0);
    await hostOnce();

    const leadSeat = seatOf(await statusJson(), "lead");
    const goRes = await submitRaw("c-000002", leadSeat, "go", { _tag: "Go", decisions: [] });
    expect(goRes.status, `${goRes.stdout}\n${goRes.stderr}`).toBe(0);
    await hostOnce();

    const builderSeat = seatOf(await statusJson(), "builder");
    return {
      binPath,
      teamDir,
      home,
      head,
      builderSeat,
      hostOnce,
      submitRaw,
      githubHits: () => githubHits,
    };
  });

  it("drives an outcome to building for the live repo-id admission check", async () => {
    await repoGateBuilding();
  });

  it("refuses Built and AlreadyMet with owner/name or unknown repo naming the allowed ids and never runs result.prod-size", async () => {
    const state = await repoGateBuilding();
    const builtPayload = (repo: string) => ({
      _tag: "Built",
      decisions: [],
      repo,
      head: state.head,
      prodChangedLines: 16,
      totalChangedLines: 16,
      removedLines: 4,
      realStartCheck: { command: "just check", result: "passed" },
    });
    const alreadyMetPayload = (repo: string) => ({
      _tag: "AlreadyMet",
      repo,
      head: state.head,
      metBy: { kind: "commit", id: state.head, title: "Already on default branch" },
    });

    for (const [name, payload] of [
      ["built-owner-name", builtPayload("acme/api")],
      ["built-unknown", builtPayload("unknown-repo")],
      ["built-sentinel", builtPayload("unmapped:legacy-repo")],
      ["already-met-owner-name", alreadyMetPayload("acme/api")],
      ["already-met-unknown", alreadyMetPayload("unknown-repo")],
      ["already-met-sentinel", alreadyMetPayload("unmapped:legacy-repo")],
    ] as const) {
      const dryRun = await state.submitRaw("c-000002", state.builderSeat, `${name}-dry`, payload, [
        "--dry-run",
      ]);
      expect(dryRun.status, `${name} dry-run should fail`).not.toBe(0);
      const dryOut = `${dryRun.stdout}\n${dryRun.stderr}`;
      expect(dryOut, name).toContain("api");
      expect(dryOut, name).toContain("worker");

      const live = await state.submitRaw("c-000002", state.builderSeat, name, payload);
      expect(live.status, `${name} submit should fail`).not.toBe(0);
      const liveOut = `${live.stdout}\n${live.stderr}`;
      expect(liveOut, name).toContain("api");
      expect(liveOut, name).toContain("worker");
    }

    await state.hostOnce();
    expect(state.githubHits()).toBe(0);

    const caseOut = await runTelar(state.binPath, ["case", "c-000002"], state.teamDir, state.home);
    expect(caseOut.status, caseOut.stderr).toBe(0);
    expect(caseOut.stdout).toContain("c-000002 outcome building");
    expect(caseOut.stdout).not.toContain("INVALID_OBSERVER_PARAMS");
  });

  it("admits Built with a configured repos[].id and advances cleanly through result.prod-size to reading", async () => {
    const state = await repoGateBuilding();
    const builtRes = await state.submitRaw("c-000002", state.builderSeat, "built-valid", {
      _tag: "Built",
      decisions: [],
      repo: "api",
      head: state.head,
      prodChangedLines: 16,
      totalChangedLines: 16,
      removedLines: 4,
      realStartCheck: { command: "just check", result: "passed" },
    });
    expect(builtRes.status, `${builtRes.stdout}\n${builtRes.stderr}`).toBe(0);

    const sizingCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(sizingCase.status, sizingCase.stderr).toBe(0);
    expect(sizingCase.stdout).toContain("c-000002 outcome result-sizing");

    await state.hostOnce();
    expect(state.githubHits()).toBeGreaterThan(0);

    const readingCase = await runTelar(
      state.binPath,
      ["case", "c-000002"],
      state.teamDir,
      state.home,
    );
    expect(readingCase.status, readingCase.stderr).toBe(0);
    expect(readingCase.stdout).toContain("c-000002 outcome reading");
    expect(readingCase.stdout).not.toContain("INVALID_OBSERVER_PARAMS");
  });

  const legacyOwnerNameInitialized = checkpoint(async () => {
    const binPath = inject("telarBin");
    const head = "beef98765432";
    const srv = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === `/repos/acme/api/commits/${head}/pulls`) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([
            {
              number: 43,
              state: "open",
              head: { sha: head },
              base: { ref: "main", sha: "base000" },
              html_url: "https://github.com/acme/api/pull/43",
              merged_at: null,
              merge_commit_sha: null,
            },
          ]),
        );
        return;
      }
      if (url.pathname === "/repos/acme/api/pulls/43/files") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify([{ filename: "src/app.ts", additions: 10, deletions: 2, changes: 12 }]),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: "Not Found" }));
    });
    await new Promise<void>((resolve) => {
      srv.listen(0, "127.0.0.1", () => resolve());
    });
    const rawAddress = srv.address();
    if (rawAddress === null || typeof rawAddress === "string") {
      throw new Error("expected TCP server address");
    }
    const authority = `127.0.0.1:${String(rawAddress.port)}`;
    const root = path.join(scratch, "host-repo-id-upcast");
    const installDir = path.join(root, "installation");
    const configDir = path.join(root, "repo-upcast");
    const home = path.join(root, "home");
    const xdgEnv = {
      XDG_CONFIG_HOME: path.join(root, "xdg-config"),
      XDG_STATE_HOME: path.join(root, "xdg-state"),
      XDG_DATA_HOME: path.join(root, "xdg-data"),
    };
    mkdirSync(installDir, { recursive: true });
    mkdirSync(configDir, { recursive: true });
    mkdirSync(home, { recursive: true });

    // Start from the unmodified v0.44.0 release bundle when git history has the tag; fall back to
    // patching the current bundle's spec to pre-upgrade free-text repo on shallow CI checkouts.
    let prevBundleSource: string | undefined;
    try {
      prevBundleSource = execFileSync("git", ["show", "v0.44.0:installation/installation.mjs"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch {
      prevBundleSource = undefined;
    }
    if (prevBundleSource !== undefined) {
      writeFileSync(path.join(installDir, "installation.mjs"), prevBundleSource, "utf8");
    } else {
      cpSync(INSTALL_DIR, installDir, { recursive: true });
    }

    const teamOpts = {
      name: "repo-upcast",
      areas: [{ id: "web" }],
      grants: {
        githubApi: {
          scheme: "http",
          authority,
          methods: ["GET", "PATCH"],
          pathPrefixes: ["/repos/"],
        },
      },
      projects: [
        {
          id: "api-proj",
          area: "web",
          kinds: ["service"],
          repos: [
            {
              id: "api",
              remote: "git@github.com:acme/api.git",
              defaultBranch: "main",
              idealPath: "docs/ideal.md",
              ci: { _tag: "Checks", requiredChecks: ["build"] },
            },
          ],
          doneWhen: "Legacy owner/name outcomes upcast cleanly",
          productionReady: false,
        },
      ],
      initialCases: [
        {
          project: "api-proj",
          title: "Legacy owner/name in result-sizing",
          doneWhen: "Upcasts to configured repo id with zero PINNED lines",
          subtraction: "Free-text repo",
        },
        {
          project: "api-proj",
          title: "Legacy unmapped repo in result-sizing",
          doneWhen: "Adopts without passing size gate and lands on lead in size-refused",
          subtraction: "Free-text repo",
        },
      ],
      seating: {
        roles: {
          area: { manual: true },
          "chief-of-staff": { manual: true },
          user: { manual: true },
          lead: { manual: true },
          architect: { manual: true },
          builder: { manual: true },
          reviewer: { manual: true },
        },
      },
    };
    const writeCfg = (transform: string) => {
      writeFileSync(
        path.join(configDir, "telar.config.ts"),
        `import { guild } from "../installation/installation.mjs";
const cfg = guild.config(${JSON.stringify(teamOpts, null, 2)});
${transform}
export default cfg;
`,
        "utf8",
      );
    };

    if (prevBundleSource !== undefined) {
      writeCfg("");
    } else {
      // Shallow checkout fallback: pre-upgrade spec accepted free-text repo everywhere.
      writeCfg(`
if (cfg.spec !== undefined) {
  const spec = cfg.spec as unknown as {
    schemas: Record<string, {
      fields?: Record<string, { optional?: boolean; schema: unknown }>;
      variants?: Record<string, { fields: Record<string, { schema: unknown }> }>;
    }>;
  };
  const freeText = { kind: "string", nonEmpty: true, audience: "agent", description: "Repository" };
  const buildResult = spec.schemas["outcome-build-result"];
  if (buildResult?.variants !== undefined) {
    for (const v of ["Built", "AlreadyMet"]) {
      if (buildResult.variants[v]?.fields["repo"] !== undefined) {
        buildResult.variants[v].fields["repo"].schema = freeText;
      }
    }
  }
  const outcomeData = spec.schemas["outcome-data"];
  if (outcomeData?.fields?.["repo"] !== undefined) {
    outcomeData.fields["repo"] = { optional: true, schema: { kind: "string", nonEmpty: true } };
  }
  for (const name of ["repo-head-check", "repo-head-release-check", "repo-head-prod-size-check", "repo-head-ci-check"]) {
    const s = spec.schemas[name];
    if (s?.fields?.["repo"] !== undefined) {
      s.fields["repo"].schema = { kind: "string", nonEmpty: true };
    }
  }
}`);
    }

    for (const cmd of [["update"], ["host", "--once"]] as const) {
      const res = await runTelar(binPath, cmd, configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    }

    const hostOnce = async () => {
      const res = await runTelar(binPath, ["host", "--once"], configDir, home, xdgEnv);
      expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    };
    const waitingSeat = async (caseId: string) => {
      const res = await runTelar(binPath, ["case", caseId], configDir, home, xdgEnv);
      expect(res.status, res.stderr).toBe(0);
      const match = /waiting on\s+\S+\s+(s-\d+)/.exec(res.stdout);
      if (match?.[1] === undefined) {
        throw new Error(`No waiting seat on ${caseId}:\n${res.stdout}`);
      }
      return match[1];
    };
    const answerJson = async (caseId: string, seat: string, name: string, payload: object) => {
      const p = path.join(root, `${name}.json`);
      writeFileSync(p, JSON.stringify(payload), "utf8");
      const res = await runTelar(binPath, ["answer", caseId, p], configDir, home, {
        ...xdgEnv,
        TELAR_SEAT: `repo-upcast/${seat}`,
      });
      expect(res.status, `${name}: ${res.stdout}\n${res.stderr}`).toBe(0);
    };

    const archSeat = await waitingSeat("c-000002");
    for (const caseId of ["c-000002", "c-000003"] as const) {
      await answerJson(caseId, archSeat, `design-${caseId}`, {
        _tag: "Design",
        decisions: [],
        summary: "Pre-upgrade outcome",
        removes: "Old path",
        plan: [{ title: "Apply change", estLines: 12 }],
        estimatedLines: 12,
        sizeReference: HOST_SIZE_REFERENCE,
        changeKind: "same-shape",
        invariants: ["Clean upgrade"],
        outOfScope: [],
      });
    }
    await hostOnce();

    return {
      binPath,
      installDir,
      configDir,
      home,
      xdgEnv,
      head,
      srv,
      writeCfg,
      hostOnce,
      waitingSeat,
      answerJson,
    };
  });

  it("designs pre-upgrade outcomes under the legacy free-text repo schema", async () => {
    await legacyOwnerNameInitialized();
  });

  const legacyOwnerNameShaped = checkpoint(async () => {
    const state = await legacyOwnerNameInitialized();
    const leadSeat = await state.waitingSeat("c-000002");
    for (const caseId of ["c-000002", "c-000003"] as const) {
      await state.answerJson(caseId, leadSeat, `go-${caseId}`, {
        _tag: "Go",
        decisions: [],
      });
    }
    await state.hostOnce();
    return state;
  });

  it("shapes pre-upgrade outcomes before submitting legacy non-id repos", async () => {
    await legacyOwnerNameShaped();
  });

  const legacyOwnerNameReady = checkpoint(async () => {
    const state = await legacyOwnerNameShaped();
    // Both outcomes enter result-sizing with legacy non-id repos before adopting the narrowed spec:
    // c-000002 carries configured owner/name "acme/api"; c-000003 carries unmapped "other/unknown".
    await state.answerJson("c-000002", await state.waitingSeat("c-000002"), "built-owner-name", {
      _tag: "Built",
      decisions: [],
      repo: "acme/api",
      head: state.head,
      prodChangedLines: 12,
      totalChangedLines: 12,
      removedLines: 2,
      realStartCheck: { command: "just check", result: "passed" },
    });
    await state.answerJson("c-000003", await state.waitingSeat("c-000003"), "built-unmapped", {
      _tag: "Built",
      decisions: [],
      repo: "other/unknown",
      head: state.head,
      prodChangedLines: 12,
      totalChangedLines: 12,
      removedLines: 2,
      realStartCheck: { command: "just check", result: "passed" },
    });
    return state;
  });

  it("stages both mapped and unmapped legacy outcomes in result-sizing before adoption", async () => {
    const state = await legacyOwnerNameReady();
    for (const [caseId, repo] of [
      ["c-000002", "acme/api"],
      ["c-000003", "other/unknown"],
    ] as const) {
      const sizingBefore = await runTelar(
        state.binPath,
        ["case", caseId, "--data"],
        state.configDir,
        state.home,
        state.xdgEnv,
      );
      expect(sizingBefore.status, sizingBefore.stderr).toBe(0);
      expect(sizingBefore.stdout).toContain(`${caseId} outcome result-sizing`);
      expect(sizingBefore.stdout).toContain(`repo: ${repo}`);
    }
  });

  const legacyOwnerNameAdopted = checkpoint(async () => {
    const state = await legacyOwnerNameReady();
    cpSync(INSTALL_DIR, state.installDir, { recursive: true });
    state.writeCfg("");
    const updated = await runTelar(
      state.binPath,
      ["update"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(updated.status, `${updated.stdout}\n${updated.stderr}`).toBe(0);
    expect(updated.stdout).not.toContain("PINNED");
    expect(updated.stdout).toContain("MOVE c-000002");
    expect(updated.stdout).toContain("MOVE c-000003");
    expect(updated.stdout).toContain("upcast guild/upcaster/outcome/1");

    const checked = await runTelar(
      state.binPath,
      ["check"],
      state.configDir,
      state.home,
      state.xdgEnv,
    );
    expect(checked.status, `${checked.stdout}\n${checked.stderr}`).toBe(0);
    expect(checked.stdout).not.toContain("PINNED");
    return state;
  });

  it("adopts both mapped and unmapped result-sizing outcomes via guild/upcaster/outcome/1 with zero PINNED lines", async () => {
    await legacyOwnerNameAdopted();
  });

  it("advances mapped owner/name to reading, moves unmapped repo to size-refused with MISSING_REPO_ID for lead recovery, and replays cleanly", async () => {
    const state = await legacyOwnerNameAdopted();
    try {
      await state.hostOnce();

      const readingAfter = await runTelar(
        state.binPath,
        ["case", "c-000002", "--data"],
        state.configDir,
        state.home,
        state.xdgEnv,
      );
      expect(readingAfter.status, readingAfter.stderr).toBe(0);
      expect(readingAfter.stdout).toContain("c-000002 outcome reading");
      expect(readingAfter.stdout).toContain("repo: api");

      const refusedAfter = await runTelar(
        state.binPath,
        ["case", "c-000003"],
        state.configDir,
        state.home,
        state.xdgEnv,
      );
      expect(refusedAfter.status, refusedAfter.stderr).toBe(0);
      expect(refusedAfter.stdout).toContain("c-000003 outcome size-refused");
      expect(refusedAfter.stdout).toContain("observer-error MISSING_REPO_ID");
      expect(refusedAfter.stdout).toContain("allowed: api");
      expect(refusedAfter.stdout).toContain("owes outcome-lead-answer");

      const replayed = await runTelar(
        state.binPath,
        ["replay"],
        state.configDir,
        state.home,
        state.xdgEnv,
      );
      expect(replayed.status, `${replayed.stdout}\n${replayed.stderr}`).toBe(0);
      expect(replayed.stdout).toContain("REPLAY_OK repo-upcast");
    } finally {
      await new Promise<void>((resolve) => {
        state.srv.close(() => resolve());
      });
    }
  });
});
