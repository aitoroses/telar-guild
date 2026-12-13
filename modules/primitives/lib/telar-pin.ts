import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const defaultRoot = (): string => path.resolve(import.meta.dirname, "../../..");
const COMMIT_RE = /^[0-9a-f]{40}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

/** The release targets telar publishes, keyed by `${process.platform}-${process.arch}`. */
export const TELAR_TARGETS = {
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
} as const;
export type TelarTarget = (typeof TELAR_TARGETS)[keyof typeof TELAR_TARGETS];

const Sha256 = Schema.String.pipe(Schema.check(Schema.isPattern(SHA256_RE)));

export const TelarPinSchema: Schema.Struct<{
  readonly repo: typeof Schema.NonEmptyString;
  readonly version: typeof Schema.NonEmptyString;
  readonly tag: typeof Schema.NonEmptyString;
  readonly commit: Schema.String;
  readonly assets: Schema.Struct<{
    readonly "aarch64-apple-darwin": Schema.String;
    readonly "x86_64-unknown-linux-musl": Schema.String;
    readonly "aarch64-unknown-linux-musl": Schema.String;
  }>;
}> = Schema.Struct({
  repo: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
  tag: Schema.NonEmptyString,
  commit: Schema.String.pipe(Schema.check(Schema.isPattern(COMMIT_RE))),
  assets: Schema.Struct({
    "aarch64-apple-darwin": Sha256,
    "x86_64-unknown-linux-musl": Sha256,
    "aarch64-unknown-linux-musl": Sha256,
  }),
});
export type TelarPin = typeof TelarPinSchema.Type;
export type TelarBinErrorCode =
  | "INVALID_PIN"
  | "UNTRUSTED_BINARY"
  | "UNSUPPORTED_TARGET"
  | "DOWNLOAD_FAILED"
  | "ASSET_SHA_MISMATCH"
  | "ATTESTATION_FAILED"
  | "BINARY_CHANGED"
  | "MISSING_CHECKOUT"
  | "TAG_MOVED"
  | "COMMIT_MISMATCH"
  | "VERSION_MISMATCH"
  | "MISSING_DESIGN";

export class TelarBinError extends Error {
  override readonly name: string = "TelarBinError";
  readonly code: TelarBinErrorCode;
  constructor(code: TelarBinErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type ResolveTelarOptions = {
  readonly pinPath?: string;
  readonly repoRoot?: string;
  /** The `gh` executable; tests pass a fake one. */
  readonly gh?: string;
  /** The git URL to fetch the pinned tag from; tests pass a local repo. */
  readonly source?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly platform?: string;
  readonly arch?: string;
};

const decodePin = Schema.decodeUnknownResult(TelarPinSchema);

export function parseTelarPin(raw: unknown): TelarPin {
  const r = decodePin(raw, { onExcessProperty: "error" });
  if (Result.isFailure(r)) throw new TelarBinError("INVALID_PIN", r.failure.message);
  return r.success;
}

export function loadTelarPin(pinPath: string): TelarPin {
  try {
    return parseTelarPin(JSON.parse(readFileSync(pinPath, "utf8")));
  } catch (e: unknown) {
    if (e instanceof TelarBinError) throw e;
    throw new TelarBinError("INVALID_PIN", `Failed to load ${pinPath}: ${String(e)}`);
  }
}

const isDir = (p: string): boolean => existsSync(p) && statSync(p).isDirectory();
const sha256Of = (file: string): string =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const run = (
  cmd: string,
  args: readonly string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): { readonly ok: boolean; readonly out: string } => {
  const r = spawnSync(cmd, [...args], {
    cwd,
    encoding: "utf8",
    env: { ...env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const ok = r.error === undefined && r.status === 0;
  return { ok, out: ok ? r.stdout.trim() : (r.error?.message ?? r.stderr.trim()) };
};
const git = (cwd: string, args: readonly string[]): string | undefined => {
  const r = run("git", args, cwd, process.env);
  return r.ok ? r.out : undefined;
};

function rootOf(options?: ResolveTelarOptions): string {
  const cwdPin = existsSync(path.join(process.cwd(), "telar-pin.json"));
  return path.resolve(options?.repoRoot ?? (cwdPin ? process.cwd() : defaultRoot()));
}

function loadPinFor(root: string, options?: ResolveTelarOptions): TelarPin {
  return loadTelarPin(options?.pinPath ?? path.join(root, "telar-pin.json"));
}

// Shallow, sparse fetch of the pin's tag: only scripts/, docs/design/ and .github/workflows/ are read from source.
function fetchTag(dir: string, source: string, pin: TelarPin): "ok" | "moved" | "failed" {
  const steps = [
    ["init", "-q"],
    ["sparse-checkout", "set", "scripts", "docs/design", ".github/workflows"],
    ["fetch", "-q", "--depth", "1", source, `refs/tags/${pin.tag}`],
  ] as const;
  for (const step of steps) if (git(dir, step) === undefined) return "failed";
  if (git(dir, ["rev-parse", "FETCH_HEAD^{commit}"]) !== pin.commit) return "moved";
  const checkout = ["-c", "advice.detachedHead=false", "checkout", "-q", "--detach", "FETCH_HEAD"];
  return git(dir, checkout) === undefined ? "failed" : "ok";
}

function materializeTag(root: string, pin: TelarPin, source: string | undefined): string {
  const srcDir = path.join(root, ".telar", "src");
  const dest = path.join(srcDir, pin.commit);
  if (isDir(dest)) return dest;
  mkdirSync(srcDir, { recursive: true });
  const url = source ?? `https://github.com/${pin.repo}.git`;
  const staging = mkdtempSync(path.join(srcDir, ".fetch-"));
  const fetched = fetchTag(staging, url, pin);
  if (fetched !== "ok") {
    rmSync(staging, { recursive: true, force: true });
    throw fetched === "moved"
      ? new TelarBinError(
          "TAG_MOVED",
          `${pin.repo} tag ${pin.tag} no longer points at the pinned commit ${pin.commit} (${url})`,
        )
      : new TelarBinError(
          "MISSING_CHECKOUT",
          `Could not fetch ${pin.repo} tag ${pin.tag} from ${url}`,
        );
  }
  try {
    renameSync(staging, dest);
  } catch (e: unknown) {
    rmSync(staging, { recursive: true, force: true });
    if (!isDir(dest)) throw e;
  }
  return dest;
}

/** The pinned tag's sources (scripts/, docs/design/ and .github/workflows/ only), checked against the pinned commit. */
export function resolvePinnedTelarCheckout(options?: ResolveTelarOptions): {
  readonly checkoutDir: string;
  readonly pin: TelarPin;
} {
  const root = rootOf(options);
  const pin = loadPinFor(root, options);
  const checkoutDir = realpathSync(materializeTag(root, pin, options?.source));
  const [top, head, dirty] = [
    git(checkoutDir, ["rev-parse", "--show-toplevel"]),
    git(checkoutDir, ["rev-parse", "HEAD"]),
    git(checkoutDir, ["status", "--porcelain", "--untracked-files=no"]),
  ];
  if (!top || realpathSync(top) !== checkoutDir || head !== pin.commit || dirty !== "") {
    throw new TelarBinError(
      "COMMIT_MISMATCH",
      `Checkout ${checkoutDir} commit mismatch (expected clean ${pin.commit}, got ${head ?? "unknown"})`,
    );
  }
  return { checkoutDir, pin };
}

export function resolvePinnedTelarDesignDir(options?: ResolveTelarOptions): string {
  const { checkoutDir, pin } = resolvePinnedTelarCheckout(options);
  const dir = path.join(checkoutDir, "docs", "design");
  if (!isDir(dir)) throw new TelarBinError("MISSING_DESIGN", `Missing ${dir} for ${pin.tag}`);
  return realpathSync(dir);
}

const isTargetKey = (key: string): key is keyof typeof TELAR_TARGETS =>
  Object.hasOwn(TELAR_TARGETS, key);

function targetFor(platform: string, arch: string): TelarTarget {
  const key = `${platform}-${arch}`;
  if (isTargetKey(key)) return TELAR_TARGETS[key];
  throw new TelarBinError(
    "UNSUPPORTED_TARGET",
    `telar publishes no binary for ${key} (published: ${Object.keys(TELAR_TARGETS).join(", ")}); build telar yourself and set TELAR_BIN to it`,
  );
}

const RECORD = "telar.sha256";

// Download, check and verify the release tarball, extract it beside the cache entry, then
// rename it into place: a reader sees either no entry or a complete, verified one.
function downloadVerified(
  cacheDir: string,
  pin: TelarPin,
  target: TelarTarget,
  gh: string,
  env: NodeJS.ProcessEnv,
): void {
  const parent = path.dirname(cacheDir);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(path.join(parent, ".fetch-"));
  try {
    const asset = `telar-${target}.tar.gz`;
    const download = run(
      gh,
      ["release", "download", pin.tag, "--repo", pin.repo, "--pattern", asset, "--dir", staging],
      staging,
      env,
    );
    const tarball = path.join(staging, asset);
    if (!download.ok || !existsSync(tarball)) {
      throw new TelarBinError(
        "DOWNLOAD_FAILED",
        `gh release download ${pin.tag} ${asset}: ${download.out}`,
      );
    }
    const actual = sha256Of(tarball);
    if (actual !== pin.assets[target]) {
      throw new TelarBinError(
        "ASSET_SHA_MISMATCH",
        `${asset} sha256 ${actual} does not match the pin's ${pin.assets[target]}`,
      );
    }
    const verify = run(
      gh,
      [
        "attestation",
        "verify",
        tarball,
        "--repo",
        pin.repo,
        "--source-digest",
        pin.commit,
        "--signer-workflow",
        `${pin.repo}/.github/workflows/release.yml`,
        "--deny-self-hosted-runners",
      ],
      staging,
      env,
    );
    if (!verify.ok) {
      throw new TelarBinError(
        "ATTESTATION_FAILED",
        `${asset} has no attestation from ${pin.repo}'s release.yml at ${pin.commit}: ${verify.out}`,
      );
    }
    const extract = run("tar", ["-xzf", tarball, "-C", staging, "telar"], staging, env);
    const bin = path.join(staging, "telar");
    if (!extract.ok || !existsSync(bin)) {
      throw new TelarBinError("DOWNLOAD_FAILED", `${asset} holds no telar binary: ${extract.out}`);
    }
    rmSync(tarball);
    writeFileSync(path.join(staging, RECORD), `${sha256Of(bin)}\n`);
    try {
      renameSync(staging, cacheDir);
    } catch (e: unknown) {
      if (!isDir(cacheDir)) throw e;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * The telar binary to run. Gates run the release asset whose sha256 is pinned and whose build
 * attestation comes from telar's release.yml at the pinned commit (ADR 0041). Outside CI,
 * TELAR_BIN points at a developer's own telar build instead.
 */
export function resolvePinnedTelarBin(options?: ResolveTelarOptions): {
  readonly binPath: string;
  readonly pin: TelarPin;
} {
  const env = options?.env ?? process.env;
  const root = rootOf(options);
  const pin = loadPinFor(root, options);
  const devBin = env["TELAR_BIN"];
  if (devBin !== undefined && devBin.length > 0) {
    if (env["CI"] !== undefined && env["CI"] !== "" && env["CI"] !== "false") {
      throw new TelarBinError(
        "UNTRUSTED_BINARY",
        `TELAR_BIN (${devBin}) is not accepted in CI; gates run the verified release asset of ${pin.repo} ${pin.tag}`,
      );
    }
    const binPath = path.resolve(root, devBin);
    if (!existsSync(binPath))
      throw new TelarBinError("UNTRUSTED_BINARY", `TELAR_BIN ${binPath} does not exist`);
    return { binPath, pin };
  }
  const target = targetFor(options?.platform ?? process.platform, options?.arch ?? process.arch);
  // Keyed by the pinned asset sha256: a pin that names another asset never reuses this binary.
  const cacheDir = path.join(root, ".telar", "release", pin.version, target, pin.assets[target]);
  const binPath = path.join(cacheDir, "telar");
  if (!existsSync(binPath)) downloadVerified(cacheDir, pin, target, options?.gh ?? "gh", env);
  const recorded = readFileSync(path.join(cacheDir, RECORD), "utf8").trim();
  if (sha256Of(binPath) !== recorded) {
    throw new TelarBinError(
      "BINARY_CHANGED",
      `${binPath} changed after it was verified; delete ${cacheDir} to download and verify it again`,
    );
  }
  const probe = run(binPath, ["--version"], root, env);
  const expected = `telar ${pin.version}`;
  if (!probe.ok || probe.out !== expected) {
    throw new TelarBinError(
      "VERSION_MISMATCH",
      `telar binary at ${binPath} failed version check: expected ${JSON.stringify(expected)}, got ${JSON.stringify(probe.out)}`,
    );
  }
  return { binPath, pin };
}
