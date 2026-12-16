import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { inject } from "vitest";
import { parseStatusView } from "./trail-seats.ts";
import {
  isJsonRecord,
  openingWorld,
  runTelar,
  seatOf,
  teamConfigSource,
  type OpeningWorld,
  type TelarRun,
} from "./host-harness.ts";

type Json = Readonly<Record<string, unknown>>;

// An ACP agent that never pays its debt. Each prompt takes the next entry of cfg.turns (the last
// repeats): it may first connect to a Unix socket and wait until the test closes it, or wait for
// session/cancel.
const FAKE_ACP = `
import { appendFileSync, readFileSync } from "node:fs";
import { connect } from "node:net";
import { createInterface } from "node:readline";
const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
const log = (entry) => appendFileSync(cfg.log, JSON.stringify(entry) + "\\n");
let prompts = 0;
let cancelled = () => {};
createInterface({ input: process.stdin }).on("line", async (line) => {
  if (line.trim() === "") return;
  const msg = JSON.parse(line);
  log({ method: msg.method, sessionId: msg.params?.sessionId, cwd: process.cwd() });
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (msg.method === "session/new" || msg.method === "session/load") {
    if (cfg.failSession) send({ id: msg.id, error: { code: -32000, message: "no session" } });
    else send({ id: msg.id, result: { sessionId: cfg.sessionId, models: { currentModelId: "model-a" } } });
  } else if (msg.method === "session/cancel") {
    cancelled();
  } else if (msg.method === "session/prompt") {
    const turn = cfg.turns[Math.min(prompts, cfg.turns.length - 1)];
    prompts += 1;
    const stop = turn.waitForCancel ? new Promise((resolve) => { cancelled = resolve; }) : undefined;
    if (turn.socket) {
      await new Promise((resolve) => connect(turn.socket).on("close", resolve).on("error", resolve).write("prompted\\n"));
    }
    if (stop) await stop;
    send({ id: msg.id, result: { stopReason: stop ? "cancelled" : "end_turn", usage: turn.usage } });
  }
});
`;

// The native program telar attach runs. It logs how it was started, appends one priced
// transcript row after the hold's attach time, and may kill telar or wait on a Unix socket.
const FAKE_RESUME = `
import { appendFileSync, closeSync, mkdirSync, readFileSync } from "node:fs";
import { connect } from "node:net";
const [cfgPath, ...argv] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
appendFileSync(cfg.log, JSON.stringify({ argv, cwd: process.cwd(), pid: process.pid, seat: process.env.TELAR_SEAT ?? "", flag: process.env.FAKE_FLAG ?? "" }) + "\\n");
const hold = JSON.parse(readFileSync(cfg.holdFile, "utf8"));
mkdirSync(cfg.transcriptDir, { recursive: true });
const row = { atMs: hold.attachedAtMs + 1, model: "model-a", usage: { input_tokens: 2000, output_tokens: 300 } };
appendFileSync(cfg.transcriptDir + "/" + argv[argv.length - 1] + ".jsonl", JSON.stringify(row) + "\\n");
if (cfg.killParent) {
  process.kill(process.ppid, "SIGKILL");
  closeSync(1);
  closeSync(2);
}
if (cfg.socket) {
  await new Promise((resolve) => connect(cfg.socket).on("close", resolve).on("error", resolve).write("attached\\n"));
}
process.exit(0);
`;

export interface AcpTurn {
  readonly socket?: string;
  readonly waitForCancel?: boolean;
  readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
}

export interface AttachWorldOptions {
  readonly tag: string;
  /** Repos of the architect's project; 0 seats the chief of staff, who has no project. */
  readonly repos: 0 | 1 | 2;
  readonly turns?: readonly AcpTurn[];
  readonly resume?: Json;
  readonly cfg?: Json;
  readonly surfaces?: Json;
  readonly roleSurface?: string;
  readonly failSession?: boolean;
}

export interface AttachWorld {
  readonly world: OpeningWorld;
  readonly role: string;
  readonly caseId: string;
  readonly sessionId: string;
  readonly acpLog: string;
  readonly resumeLog: string;
  readonly holdFile: (seat: string) => string;
  readonly transcriptDir: string;
  readonly workspaces: string;
  readonly telar: (args: readonly string[]) => Promise<TelarRun>;
  readonly seat: () => Promise<string>;
  readonly writeResume: (extra: Json) => Promise<string>;
}

const MANUAL = { manual: true } as const;
const ROLES = [
  "area",
  "chief-of-staff",
  "lead",
  "builder",
  "user",
  "architect",
  "verifier",
  "reviewer",
] as const;
export const TURN_USAGE = { inputTokens: 1000, outputTokens: 200 } as const;

function gitOrigin(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Guild Test",
    GIT_AUTHOR_EMAIL: "guild@example.com",
    GIT_COMMITTER_NAME: "Guild Test",
    GIT_COMMITTER_EMAIL: "guild@example.com",
  };
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env });
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], { cwd: dir, env });
}

function writeExe(file: string, body: string): void {
  writeFileSync(file, `#!${process.execPath}\n${body}`);
  chmodSync(file, 0o755);
}

function teamConfig(
  world: OpeningWorld,
  o: AttachWorldOptions,
  role: string,
  profile: Json,
): string {
  const repos = Array.from({ length: Math.max(o.repos, 1) }, (_, i) =>
    i === 0 ? "storefront" : `storefront-${i}`,
  );
  return teamConfigSource({
    name: "acme",
    areas: [{ id: "web" }],
    projects: [
      {
        id: "storefront",
        area: "web",
        kinds: ["service"],
        repos: repos.map((id) => ({
          id,
          remote: path.join(world.root, "origins", id),
          defaultBranch: "main",
          idealPath: id,
          ci: { _tag: "NotApplicable", reason: "local test repo" },
        })),
        doneWhen: "the checkout flow passes its tests",
        productionReady: false,
      },
    ],
    ...(o.repos === 0
      ? {}
      : {
          initialCases: [
            {
              project: "storefront",
              title: "Ship ACP proof",
              doneWhen: "The architect designs on the ACP runtime",
              subtraction: "Remove stale config.",
            },
          ],
        }),
    ...(o.surfaces !== undefined ? { surfaces: o.surfaces } : {}),
    seating: {
      roles: {
        ...Object.fromEntries(ROLES.filter((r) => r !== role).map((r) => [r, MANUAL])),
        [role]: {
          mode: "turn",
          profile,
          ...(o.roleSurface !== undefined ? { surface: o.roleSurface } : {}),
        },
      },
    },
  });
}

/**
 * A built guild installation with one role on guild/runtime/acp/1, before its first host pass.
 * Its ACP agent never pays, so the role keeps its debt and its session.
 */
export function prepareAttachWorld(scratch: string, o: AttachWorldOptions): AttachWorld {
  const binPath = inject("telarBin");
  const world = openingWorld(scratch, o.tag, [], inject("checkedRoot"));
  for (let i = 0; i < o.repos; i++) {
    gitOrigin(path.join(world.root, "origins", i === 0 ? "storefront" : `storefront-${i}`));
  }
  const sessionId = `sess-${o.tag}`;
  const acpLog = path.join(world.root, "acp.jsonl");
  const resumeLog = path.join(world.root, "resume.jsonl");
  const transcriptDir = path.join(world.root, "transcripts");
  const acpCfg = path.join(world.root, "fake-acp.json");
  const resumeCfg = path.join(world.root, "fake-resume.json");
  const turns = o.turns ?? [{ usage: TURN_USAGE }];
  writeFileSync(
    acpCfg,
    JSON.stringify({ log: acpLog, sessionId, failSession: o.failSession === true, turns }),
  );
  const fakeAcp = path.join(world.binDir, "fake-acp");
  writeExe(fakeAcp, FAKE_ACP);
  const resumeExe = path.join(world.binDir, "fake-resume");
  writeExe(resumeExe, FAKE_RESUME);
  const role = o.repos === 0 ? "chief-of-staff" : "architect";
  const profile = {
    runtime: "guild/runtime/acp/1",
    account: "acct-arch",
    cfg: {
      executable: fakeAcp,
      args: [acpCfg],
      env: { FAKE_FLAG: "kept" },
      resumeCmd: [resumeExe, resumeCfg, "--resume", "{session}"],
      transcriptDir,
      pricing: { "model-a": { input: 2, output: 10 } },
      ...o.cfg,
    },
  };
  writeFileSync(path.join(world.config, "telar.config.ts"), teamConfig(world, o, role, profile));
  const state = path.join(world.home, ".local/state/telar/acme");
  const holdFile = (seat: string): string => path.join(state, "holds", `${seat}.json`);
  const telar = (args: readonly string[]): Promise<TelarRun> =>
    runTelar(binPath, args, world.config, world.home, world.env);
  const seat = async (): Promise<string> =>
    seatOf(parseStatusView(await telar(["status", "--json"])), role);
  return {
    world,
    role,
    caseId: o.repos === 0 ? "c-000001" : "c-000002",
    sessionId,
    acpLog,
    resumeLog,
    holdFile,
    transcriptDir,
    workspaces: path.join(state, "roots/workspaces"),
    telar,
    seat,
    writeResume: async (extra) => {
      const id = await seat();
      const held = holdFile(id);
      writeFileSync(
        resumeCfg,
        JSON.stringify({ log: resumeLog, holdFile: held, transcriptDir, ...extra }),
      );
      return id;
    },
  };
}

/** {@link prepareAttachWorld} after its first host pass, with the resume program configured. */
export async function attachWorld(scratch: string, o: AttachWorldOptions): Promise<AttachWorld> {
  const w = prepareAttachWorld(scratch, o);
  const pass = await w.telar(["host", "--once"]);
  if (pass.status !== 0) throw new Error(`first host pass failed: ${pass.stdout}\n${pass.stderr}`);
  await w.writeResume(o.resume ?? {});
  return w;
}

export function jsonLines(file: string): readonly Json[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line): unknown => JSON.parse(line))
    .filter(isJsonRecord);
}

export function trailFile(w: Pick<AttachWorld, "world">): string {
  return path.join(w.world.home, ".local/share/telar/acme/trail.sqlite");
}

/** Payloads of one fact kind on the instance's trail, oldest first. */
export function trailPayloads(w: Pick<AttachWorld, "world">, kind: string): readonly Json[] {
  const db = new DatabaseSync(trailFile(w), { readOnly: true });
  try {
    return db
      .prepare("SELECT payload FROM facts WHERE kind = ? ORDER BY seq ASC")
      .all(kind)
      .map((row): unknown => JSON.parse(String(row["payload"])))
      .filter(isJsonRecord);
  } finally {
    db.close();
  }
}

/** The surface the seat's latest seat-bound fact holds it on, if any. */
export function heldOn(w: Pick<AttachWorld, "world">, seat: string): string | undefined {
  const bound = trailPayloads(w, "seat-bound").filter((p) => p["seat_id"] === seat);
  const holder = bound.at(-1)?.["holder"];
  const held = isJsonRecord(holder) ? holder["held"] : undefined;
  return typeof held === "string" ? held : undefined;
}

/** Every directory under the workspaces root, two levels deep. */
export function workspaceDirs(w: Pick<AttachWorld, "workspaces">): readonly string[] {
  if (!existsSync(w.workspaces)) return [];
  return readdirSync(w.workspaces).flatMap((seat) => [
    seat,
    ...readdirSync(path.join(w.workspaces, seat)).map((repo) => `${seat}/${repo}`),
  ]);
}

export function acpMethods(w: Pick<AttachWorld, "acpLog">): readonly string[] {
  return jsonLines(w.acpLog).map((e) => {
    const [method, session] = [e["method"], e["sessionId"]];
    return typeof session === "string" ? `${String(method)} ${session}` : String(method);
  });
}

/** A Unix socket the fake programs connect to; closing a connection lets that program go on. */
export async function gate(dir: string): Promise<{
  readonly path: string;
  readonly next: () => Promise<Socket>;
  readonly close: () => void;
}> {
  const sock = path.join(dir, "gate.sock");
  const waiting: ((s: Socket) => void)[] = [];
  const arrived: Socket[] = [];
  const server = createServer((s) => {
    s.once("data", () => {
      const w = waiting.shift();
      if (w !== undefined) w(s);
      else arrived.push(s);
    });
  });
  await new Promise<void>((resolve) => server.listen(sock, resolve));
  return {
    path: sock,
    next: () =>
      new Promise((resolve) => {
        const s = arrived.shift();
        if (s !== undefined) resolve(s);
        else waiting.push(resolve);
      }),
    close: () => server.close(),
  };
}
