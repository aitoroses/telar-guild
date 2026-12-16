import * as Schema from "effect/Schema";
import { execFile, execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { FAKE_ACP_RUNTIME } from "./fake-acp.ts";
import { git } from "./host-harness.ts";

const ENV_ACP_SCRIPT = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const seat = process.env.TELAR_SEAT ?? "";
const envSnapshot = () => ({
  cargoTargetDir: process.env.CARGO_TARGET_DIR ?? null,
  cargoBuildDir: process.env.CARGO_BUILD_BUILD_DIR ?? null,
  customFlag: process.env.CUSTOM_FLAG ?? null,
});
const log = (entry) =>
  appendFileSync(
    cfg.log,
    JSON.stringify({
      seat,
      cwd: process.cwd(),
      account: process.env.TELAR_ACCOUNT ?? null,
      ...envSnapshot(),
      ...entry,
    }) + "\\n",
  );
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === "") continue;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (msg.method === "session/new" || msg.method === "session/load") {
    const session = msg.params?.sessionId ?? cfg.sessionId ?? "sess-" + seat.replace(/[^A-Za-z0-9]+/g, "-");
    log({ event: msg.method, session });
    send({ id: msg.id, result: { sessionId: session, models: { currentModelId: "model-a" } } });
  } else if (msg.method === "session/prompt") {
    const text = msg.params.prompt.map((block) => block.text ?? "").join("");
    log({ event: "prompt", session: msg.params.sessionId, text });
    if (
      process.env.SIMULATE_429 === "1" ||
      (cfg.limitedAccount !== undefined && process.env.TELAR_ACCOUNT === cfg.limitedAccount)
    ) {
      send({ id: msg.id, error: { code: 429, message: "usage limit" } });
      continue;
    }
    if (cfg.workerScript !== undefined) {
      execFileSync(process.execPath, [cfg.workerScript, cfg.workerArg ?? ""], {
        cwd: process.cwd(),
        env: { ...process.env, TELAR_PROMPT_TEXT: text },
        stdio: "inherit",
      });
    }
    if (cfg.answer !== undefined && !existsSync(cfg.answerFile)) {
      writeFileSync(cfg.answerFile, JSON.stringify(cfg.answer));
      execFileSync(process.env.TELAR_BIN, ["answer", cfg.answerCase, cfg.answerFile]);
    }
    send({ id: msg.id, result: { stopReason: "end_turn", usage: { inputTokens: 100, outputTokens: 20 } } });
  }
}
`;

export interface RecordedAcpEvent {
  readonly event: string;
  readonly seat: string;
  readonly cwd: string;
  readonly account: string | null;
  readonly cargoTargetDir: string | null;
  readonly cargoBuildDir: string | null;
  readonly customFlag: string | null;
  readonly session: string;
  readonly text?: string | undefined;
}

export interface EnvAcpOptions {
  readonly answerCase?: string;
  readonly answer?: object;
  readonly limitedAccount?: string;
  readonly sessionId?: string;
  readonly workerScript?: string;
  readonly workerArg?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly resumeCmd?: readonly string[];
}

export interface EnvAcp {
  readonly executable: string;
  readonly cfgFile: string;
  readonly log: string;
  readonly profile: (
    account?: string,
    extraEnv?: Readonly<Record<string, string>>,
  ) => {
    readonly runtime: typeof FAKE_ACP_RUNTIME;
    readonly account: string;
    readonly cfg: {
      readonly executable: string;
      readonly args: readonly [string];
      readonly env?: Readonly<Record<string, string>>;
      readonly resumeCmd?: readonly string[];
      readonly pricing: Readonly<
        Record<string, { readonly input: number; readonly output: number }>
      >;
    };
  };
}

export function writeEnvAcp(
  binDir: string,
  log: string,
  options: EnvAcpOptions = {},
  name = "env-acp",
): EnvAcp {
  const executable = path.join(binDir, name);
  writeFileSync(executable, `#!${process.execPath}\n${ENV_ACP_SCRIPT}`, "utf8");
  chmodSync(executable, 0o755);
  const cfgFile = path.join(binDir, `${name}.json`);
  writeFileSync(
    cfgFile,
    JSON.stringify({
      log,
      ...(options.sessionId !== undefined ? { sessionId: options.sessionId } : {}),
      ...(options.limitedAccount !== undefined ? { limitedAccount: options.limitedAccount } : {}),
      ...(options.workerScript !== undefined ? { workerScript: options.workerScript } : {}),
      ...(options.workerArg !== undefined ? { workerArg: options.workerArg } : {}),
      ...(options.answer !== undefined
        ? {
            answer: options.answer,
            answerCase: options.answerCase,
            answerFile: path.join(binDir, `${name}-answer.json`),
          }
        : {}),
    }),
    "utf8",
  );
  return {
    executable,
    cfgFile,
    log,
    profile: (account = "acct-fake", extraEnv?: Readonly<Record<string, string>>) => ({
      runtime: FAKE_ACP_RUNTIME,
      account,
      cfg: {
        executable,
        args: [cfgFile] as const,
        ...(options.env !== undefined || extraEnv !== undefined
          ? { env: { ...options.env, ...extraEnv } }
          : {}),
        ...(options.resumeCmd !== undefined ? { resumeCmd: [...options.resumeCmd] } : {}),
        pricing: { "model-a": { input: 3, output: 15 } },
      },
    }),
  };
}

const RecordedAcpEventSchema = Schema.fromJsonString(
  Schema.Struct({
    event: Schema.String,
    seat: Schema.String,
    cwd: Schema.String,
    account: Schema.NullOr(Schema.String),
    cargoTargetDir: Schema.NullOr(Schema.String),
    cargoBuildDir: Schema.NullOr(Schema.String),
    customFlag: Schema.NullOr(Schema.String),
    session: Schema.String,
    text: Schema.optional(Schema.String),
  }),
);
const decodeRecordedEvent = Schema.decodeUnknownSync(RecordedAcpEventSchema);

export function readRecordedAcpEvents(logFile: string): readonly RecordedAcpEvent[] {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => decodeRecordedEvent(line));
}

/**
 * Resolves the canonical assigned measured storage base (`TMPDIR`, or CI `RUNNER_TEMP`).
 * Never falls back to `/tmp`. Throws when no assigned base is an existing absolute directory.
 */
export function resolveAssignedMeasuredBase(
  env: Readonly<Record<string, string | undefined>>,
): string {
  const candidate =
    env["TMPDIR"] !== undefined && env["TMPDIR"].length > 0 ? env["TMPDIR"] : env["RUNNER_TEMP"];
  if (candidate === undefined || candidate.length === 0 || !path.isAbsolute(candidate)) {
    throw new Error(
      "no assigned measured storage: set TMPDIR or RUNNER_TEMP to an absolute directory",
    );
  }
  if (!existsSync(candidate) || !statSync(candidate).isDirectory()) {
    throw new Error(`assigned measured storage does not exist or is not a directory: ${candidate}`);
  }
  return realpathSync(candidate);
}

/**
 * Resolves the assigned measured fixture directory without falling back to `/tmp`.
 * Always resolves the assigned base independently (`TMPDIR` or `RUNNER_TEMP`) first; when
 * `CARGO_FIXTURE_DIR` is set, requires its canonical realpath to sit inside that assigned base.
 */
export function resolveMeasuredFixtureBase(env: Readonly<Record<string, string | undefined>>): {
  readonly assignedBase: string;
  readonly fixtureDir: string;
} {
  const assignedBase = resolveAssignedMeasuredBase(env);
  const override = env["CARGO_FIXTURE_DIR"];
  if (override === undefined || override.length === 0) {
    return { assignedBase, fixtureDir: assignedBase };
  }
  if (!path.isAbsolute(override)) {
    throw new Error(
      `no assigned measured storage: CARGO_FIXTURE_DIR must be an absolute directory inside ${assignedBase}`,
    );
  }
  if (!existsSync(override) || !statSync(override).isDirectory()) {
    throw new Error(`CARGO_FIXTURE_DIR does not exist or is not a directory: ${override}`);
  }
  const canonicalOverride = realpathSync(override);
  if (
    canonicalOverride !== assignedBase &&
    !canonicalOverride.startsWith(`${assignedBase}${path.sep}`)
  ) {
    throw new Error(
      `CARGO_FIXTURE_DIR (${canonicalOverride}) escapes assigned measured storage (${assignedBase})`,
    );
  }
  return { assignedBase, fixtureDir: canonicalOverride };
}

const CARGO_TOML = `[package]
name = "cargo-proof-demo"
version = "0.1.0"
edition = "2021"

[profile.dev]
debug = 0
incremental = false
codegen-units = 1

[profile.test]
debug = 0
incremental = false
codegen-units = 1
`;

const CARGO_LOCK = `# This file is automatically @generated by Cargo.
# It is not intended for manual editing.
version = 4

[[package]]
name = "cargo-proof-demo"
version = "0.1.0"
`;

function rustMainSource(revLabel: string): string {
  return `fn rev_label() -> &'static str {
    ${JSON.stringify(revLabel)}
}

fn main() {
    println!("{}", rev_label());
}

#[cfg(test)]
mod tests {
    use super::rev_label;

    #[test]
    fn reports_expected_revision() {
        assert_eq!(rev_label(), ${JSON.stringify(revLabel)});
    }
}
`;
}

export interface RustFixtureRevs {
  readonly origin: string;
  readonly revA: string;
  readonly revB: string;
}

/** Creates a zero-dependency Rust fixture git repo with two commits (`rev-A` on main, `rev-B` on rev-b). */
export function initRustFixtureOrigin(dir: string): RustFixtureRevs {
  mkdirSync(path.join(dir, "src"), { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "Cargo.toml"), CARGO_TOML, "utf8");
  writeFileSync(path.join(dir, "Cargo.lock"), CARGO_LOCK, "utf8");
  writeFileSync(path.join(dir, "src", "main.rs"), rustMainSource("rev-A"), "utf8");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "rev-A");
  const revA = git(dir, "rev-parse", "HEAD");

  git(dir, "checkout", "-q", "-b", "rev-b");
  writeFileSync(path.join(dir, "src", "main.rs"), rustMainSource("rev-B"), "utf8");
  git(dir, "add", "src/main.rs");
  git(dir, "commit", "-q", "-m", "rev-B");
  const revB = git(dir, "rev-parse", "HEAD");

  git(dir, "checkout", "-q", "main");
  return { origin: dir, revA, revB };
}

/** Resolves the real toolchain directory containing `cargo` and `rustc` (bypassing shims that depend on $HOME). */
function cargoBinDir(): string {
  try {
    const direct = execFileSync("rustup", ["which", "cargo"], { encoding: "utf8" }).trim();
    if (direct.length > 0 && existsSync(direct)) return path.dirname(direct);
  } catch {
    // Fall back to PATH lookup when rustup is not installed (e.g. distro cargo)
  }
  const cargoPath = execFileSync("which", ["cargo"], { encoding: "utf8" }).trim();
  return path.dirname(cargoPath);
}

// The two build proofs share a compiler, never their target or build directories.
export async function prepareRustToolchain(): Promise<string> {
  const { fixtureDir } = resolveMeasuredFixtureBase(process.env);
  const cargoDir = cargoBinDir();
  const rustc = path.join(cargoDir, "rustc");
  const run = promisify(execFile);
  const dir = mkdtempSync(path.join(fixtureDir, "cargo-probe-"));
  const options = { cwd: dir, env: { PATH: cargoDir + ":/usr/bin:/bin", TMPDIR: dir } };
  console.time("Cargo proof toolchain");
  try {
    await run(rustc, ["--version"], options);
    console.timeLog("Cargo proof toolchain", "compiler available");
    const src = path.join(dir, "main.rs");
    // Include libtest in the one probe so neither seat pays its first link at the barrier.
    writeFileSync(src, "#[test] fn probe() {}\n", "utf8");
    await run(
      rustc,
      [
        "--test",
        "--emit=metadata,link",
        "-C",
        "debuginfo=0",
        "-C",
        "codegen-units=1",
        src,
        "--out-dir",
        dir,
      ],
      options,
    );
    return cargoDir;
  } finally {
    console.timeEnd("Cargo proof toolchain");
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Sums regular-file bytes under `dir` without following symlinks (matching telar disk scan). */
export function sumTreeBytes(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  const walk = (current: string): void => {
    const stat = lstatSync(current);
    if (stat.isSymbolicLink()) return;
    if (stat.isFile()) {
      total += stat.size;
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of readdirSync(current)) {
        walk(path.join(current, entry));
      }
    }
  };
  walk(dir);
  return total;
}
