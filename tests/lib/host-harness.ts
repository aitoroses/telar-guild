import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, expect } from "vitest";
import {
  REBUILD_INSTALLATION_CMD,
  renderInstallationModule,
} from "../../scripts/build-installation.ts";
import { writeFakeAcp, type FakeAcp } from "./fake-acp.ts";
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

export const GIT_TEST_ENV: Readonly<Record<string, string>> = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Guild Test",
  GIT_AUTHOR_EMAIL: "guild@example.com",
  GIT_COMMITTER_NAME: "Guild Test",
  GIT_COMMITTER_EMAIL: "guild@example.com",
};

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: { ...process.env, ...GIT_TEST_ENV },
    encoding: "utf8",
  }).trim();
}

/** A local repository on `main` with one empty commit, for a project seat's worktree. */
export function initOrigin(dir: string): string {
  if (existsSync(path.join(dir, ".git"))) return dir;
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "commit", "-q", "--allow-empty", "-m", "initial");
  return dir;
}

/** Every role a guild configuration's work needs, seated manual, so `telar check` admits it. */
export const MANUAL_ROLES: Readonly<Record<string, { readonly manual: true }>> = Object.fromEntries(
  ["user", "chief-of-staff", "lead", "architect", "builder", "verifier", "reviewer"].map((role) => [
    role,
    { manual: true } as const,
  ]),
);

const AUTOMATED_ROLES = [
  "area",
  "area-architect",
  "topic",
  "lead",
  "builder",
  "verifier",
  "reviewer",
  "architect",
] as const;

/** Every automated role on the fake ACP agent's profile, chief-of-staff live; `roles` overrides a role. */
export function acpSeating(
  acp: FakeAcp,
  roles: Readonly<Record<string, object>> = {},
): { readonly roles: Readonly<Record<string, object>> } {
  const turn = { mode: "turn", profile: acp.profile() };
  return {
    roles: {
      "chief-of-staff": { mode: "live", profile: acp.profile() },
      ...Object.fromEntries(AUTOMATED_ROLES.map((role) => [role, turn])),
      ...roles,
    },
  };
}

type AcmeProject = (typeof ACME_CONFIG.projects)[0];
type AcmeRepo = Omit<AcmeProject["repos"][0], "remote"> & { readonly remote: string };

/** ACME_CONFIG with its storefront repo on a local `origin`. */
export function acmeConfig(origin: string): Omit<typeof ACME_CONFIG, "projects"> & {
  readonly projects: readonly [
    Omit<AcmeProject, "repos"> & { readonly repos: readonly [AcmeRepo] },
  ];
} {
  const [project] = ACME_CONFIG.projects;
  return {
    ...ACME_CONFIG,
    projects: [{ ...project, repos: [{ ...project.repos[0], remote: origin }] }],
  };
}

export interface OpeningWorld {
  readonly root: string;
  readonly config: string;
  readonly home: string;
  readonly binDir: string;
  readonly origin: string;
  readonly acp: FakeAcp;
  readonly env: { readonly PATH: string };
  readonly writeConfig: (cases: readonly object[]) => void;
}

// An outside team config next to a copy of the bundle, every automated role seated on a fake ACP
// agent that logs its sessions and prompts. `seating` overrides roles of that seating. `from` is a
// world already checked: telar.lock pins only the imports, so a copy stays checked whatever
// openings its config lists.
export function openingWorld(
  scratch: string,
  tag: string,
  openings: readonly object[],
  from?: string,
  seating?: Readonly<Record<string, object>>,
): OpeningWorld {
  const root = path.join(scratch, tag);
  const config = path.join(root, "acme");
  const home = path.join(root, "home");
  const binDir = path.join(root, "bin");
  if (from === undefined) {
    mkdirSync(config, { recursive: true });
    mkdirSync(home, { recursive: true });
    cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
  } else {
    cpSync(from, root, { recursive: true });
  }
  mkdirSync(binDir, { recursive: true });
  const origin = initOrigin(path.join(root, "origin"));
  const acp = writeFakeAcp(binDir, path.join(root, "acp.jsonl"));
  const gitBin = path.join(root, "git-bin");
  const tools = existsSync(gitBin) ? [binDir, gitBin] : [binDir];
  const env = { PATH: [...tools, "/usr/bin", "/bin"].join(":") };
  const writeConfig = (cases: readonly object[]): void => {
    writeFileSync(
      path.join(config, "telar.config.ts"),
      teamConfigSource({
        ...acmeConfig(origin),
        initialCases: cases,
        seating: acpSeating(acp, seating),
      }),
    );
  };
  writeConfig(openings);
  return { root, config, home, binDir, origin, acp, env, writeConfig };
}

export async function buildCheckedRoot(binPath: string, scratch: string): Promise<string> {
  const world = openingWorld(scratch, "checked", [KICKOFF]);
  if (process.platform === "darwin") {
    // Resolve the system launcher once. Keep each world's fake tools ahead of Git.
    const realGit = execFileSync("/usr/bin/xcrun", ["--find", "git"], {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin" },
    }).trim();
    const tools = path.join(world.root, "git-bin");
    mkdirSync(tools);
    symlinkSync(realGit, path.join(tools, "git"));
  }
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
