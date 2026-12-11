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
import { afterAll, expect } from "vitest";
import {
  REBUILD_INSTALLATION_CMD,
  renderInstallationModule,
} from "../../scripts/build-installation.ts";
import { seatOfRole, type HostStatusView } from "./trail-seats.ts";

export const REPO_ROOT: string = path.resolve(import.meta.dirname, "../..");

// A test split at its checkpoints reaches each earlier part through checkpoint(). A full run times
// each part in its own test, and a later test run alone (vitest -t) runs the earlier parts first.
export function checkpoint<T>(run: () => Promise<T>): () => Promise<T> {
  let ran: Promise<T> | undefined;
  return () => (ran ??= run());
}

export const INSTALL_DIR: string = path.join(REPO_ROOT, "installation");
export const HOST_SIZE_REFERENCE = {
  pr: { kind: "pull-request", id: "488", title: "Merged PR 488 of the same kind" },
  prodLines: 112,
  sameKind: "Same kind of change within existing module boundaries",
} as const;

// The trail's fsyncs wait behind the CI job's writeback (one host --once took 1.15 s wall
// against 0.45 s CPU). tmpfs has no writeback, as in grants-effects (guild#120).
export const SCRATCH: string = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();

export function createHostScratch(prefix = "guild-telar-host-"): string {
  const dir = mkdtempSync(path.join(SCRATCH, prefix));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// One bundle per worker: rolldown takes hundreds of ms per render on CI.
let rendered: Promise<string> | undefined;
const expectedInstallationModule = (): Promise<string> => (rendered ??= renderInstallationModule());

export async function assertInstallationFresh(installDir: string): Promise<void> {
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

export interface TelarRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly home: string;
  readonly env?: Readonly<Record<string, string>>;
}

export function runTelar(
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
export function refusalOf(
  run: TelarRun,
): { readonly message: string; readonly code: string } | undefined {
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

export function runGuideVerify(binPath: string, extraArgs: readonly string[]): Promise<TelarRun> {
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
export const ACME_CONFIG = {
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
export const idleCompactionRouting = (
  role: string,
): {
  readonly accounts: readonly [
    {
      readonly id: "claude-1";
      readonly provider: "acp-claude";
      readonly cap: 0.9;
      readonly cacheTtlMs: 60_000;
    },
  ];
  readonly routing: readonly [
    {
      readonly match: { readonly role: string };
      readonly prefer: { readonly account: "claude-1" };
    },
  ];
} => ({
  accounts: [{ id: "claude-1", provider: "acp-claude", cap: 0.9, cacheTtlMs: 60_000 }] as const,
  routing: [{ match: { role }, prefer: { account: "claude-1" } }] as const,
});

export function teamConfigSource(config: object): string {
  return `import { guild } from "../installation/installation.mjs";

export default guild.config(${JSON.stringify(config, null, 2)});
`;
}

export const KICKOFF = {
  area: "web",
  title: "Getting started",
  question: "What should we ship first?",
};

export function isJsonRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function stuckCases(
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

export function seatOf(view: HostStatusView, role: string): string {
  return seatOfRole(view.seats, role);
}

export interface TellCall {
  readonly header: string;
  readonly prompt: string;
}

export function tellCalls(logSlice: string): readonly TellCall[] {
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

export interface OpeningWorld {
  readonly root: string;
  readonly config: string;
  readonly home: string;
  readonly binDir: string;
  readonly logFile: string;
  readonly stateFile: string;
  readonly listFile: string;
  readonly env: { readonly PATH: string };
  readonly writeConfig: (cases: readonly object[]) => void;
}

// An outside team config next to a copy of the bundle, seated by a bb that only answers spawn.
// `from` is a world already checked: telar.lock pins only the imports, so a copy stays checked
// whatever openings its config lists.
export function openingWorld(
  scratch: string,
  tag: string,
  openings: readonly object[],
  from?: string,
  seating?: object,
): OpeningWorld {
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

export async function buildCheckedRoot(binPath: string, scratch: string): Promise<string> {
  const world = openingWorld(scratch, "checked", [KICKOFF]);
  const updated = await runTelar(binPath, ["update"], world.config, world.home);
  if (updated.status !== 0) {
    throw new Error(`checkedRoot update failed: ${updated.stdout}\n${updated.stderr}`);
  }
  const checked = await runTelar(binPath, ["check"], world.config, world.home);
  if (checked.status !== 0 || !checked.stdout.includes("CHECKED acme (2 scenarios, replay ok,")) {
    throw new Error(`checkedRoot check failed: ${checked.stdout}\n${checked.stderr}`);
  }
  return world.root;
}
