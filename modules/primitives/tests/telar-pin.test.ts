import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  loadTelarPin,
  resolvePinnedTelarBin,
  resolvePinnedTelarCheckout,
  TelarBinError,
  type TelarBinErrorCode,
} from "../index.ts";

const PIN_COMMIT = "1".repeat(40);
const OTHER_COMMIT = "2".repeat(40);
const TARGET = "x86_64-unknown-linux-musl";
const LINUX = { platform: "linux", arch: "x64" } as const;
const GIT_CFG = [
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@t",
  "-c",
  "commit.gpgSign=false",
  "-c",
  "tag.gpgSign=false",
];
const MODULE = path.resolve(import.meta.dirname, "../index.ts");

// A fake gh: `release download` copies from FAKE_RELEASE, and `attestation verify` succeeds only
// for FAKE_ATTESTED_COMMIT through release.yml. Every call's arguments are appended to FAKE_LOG.
const FAKE_GH = `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
if [ "$1 $2" = "release download" ]; then
  while [ $# -gt 0 ]; do case "$1" in --pattern) pattern=$2; shift;; --dir) dir=$2; shift;; esac; shift; done
  sleep "\${FAKE_DELAY:-0}"
  cp "$FAKE_RELEASE/$pattern" "$dir/$pattern"
  exit $?
fi
if [ "$1 $2" = "attestation verify" ]; then
  case "$*" in *"--source-digest $FAKE_ATTESTED_COMMIT --signer-workflow aitoroses/telar/.github/workflows/release.yml"*) exit 0;; esac
  echo "no attestation matched" >&2
  exit 1
fi
exit 2
`;

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fakeRelease(version = "0.1.0") {
  const root = mkdtempSync(path.join(tmpdir(), "telar-pin-"));
  dirs.push(root);
  const release = path.join(root, "release");
  const build = path.join(root, "build");
  mkdirSync(release);
  mkdirSync(build);
  writeFileSync(path.join(build, "telar"), `#!/bin/sh\necho "telar ${version}"\n`);
  chmodSync(path.join(build, "telar"), 0o755);
  const tarball = path.join(release, `telar-${TARGET}.tar.gz`);
  spawnSync("tar", ["-czf", tarball, "-C", build, "telar"]);
  const sha = createHash("sha256").update(readFileSync(tarball)).digest("hex");
  const gh = path.join(root, "gh");
  writeFileSync(gh, FAKE_GH);
  chmodSync(gh, 0o755);
  const log = path.join(root, "gh.log");
  writeFileSync(log, "");
  const writePin = (assetSha: string) =>
    writeFileSync(
      path.join(root, "telar-pin.json"),
      JSON.stringify({
        repo: "aitoroses/telar",
        version: "0.1.0",
        tag: "v0.1.0",
        commit: PIN_COMMIT,
        assets: {
          "aarch64-apple-darwin": "0".repeat(64),
          [TARGET]: assetSha,
          "aarch64-unknown-linux-musl": "0".repeat(64),
        },
      }),
    );
  writePin(sha);
  const env = {
    PATH: process.env["PATH"],
    FAKE_LOG: log,
    FAKE_RELEASE: release,
    FAKE_ATTESTED_COMMIT: PIN_COMMIT,
  };
  const resolve = (extra?: Readonly<Record<string, string>>) =>
    resolvePinnedTelarBin({ repoRoot: root, gh, env: { ...env, ...extra }, ...LINUX });
  const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
  const cacheDir = path.join(root, ".telar", "release", "0.1.0", TARGET, sha);
  return { root, gh, env, resolve, calls, writePin, cacheDir };
}

function codeOf(fn: () => unknown): TelarBinErrorCode | undefined {
  try {
    fn();
  } catch (e: unknown) {
    if (e instanceof TelarBinError) return e.code;
    throw e;
  }
  return undefined;
}

describe("resolvePinnedTelarBin (ADR 0041: the verified release asset)", () => {
  it("downloads, checks the sha256, verifies the attestation at the pinned commit, then reuses the cache", () => {
    const r = fakeRelease();
    const { binPath } = r.resolve();
    expect(binPath).toBe(path.join(r.cacheDir, "telar"));
    const [download, verify, ...rest] = r.calls();
    expect(download).toMatch(
      new RegExp(
        `^release download v0\\.1\\.0 --repo aitoroses/telar --pattern telar-${TARGET}\\.tar\\.gz --dir `,
      ),
    );
    expect(verify).toContain(
      `--repo aitoroses/telar --source-digest ${PIN_COMMIT} --signer-workflow aitoroses/telar/.github/workflows/release.yml --deny-self-hosted-runners`,
    );
    expect(rest).toEqual([]);
    r.resolve();
    expect(r.calls()).toHaveLength(2);
  });

  it("downloads and verifies again when the pin names another asset at the same version", () => {
    const r = fakeRelease();
    const first = r.resolve().binPath;
    const build = path.join(r.root, "build");
    writeFileSync(path.join(build, "telar"), '#!/bin/sh\necho "telar 0.1.0"\n# rebuilt\n');
    const tarball = path.join(r.root, "release", `telar-${TARGET}.tar.gz`);
    spawnSync("tar", ["-czf", tarball, "-C", build, "telar"]);
    r.writePin(createHash("sha256").update(readFileSync(tarball)).digest("hex"));
    const second = r.resolve().binPath;
    expect(second).not.toBe(first);
    expect(r.calls()).toHaveLength(4);
    expect(readFileSync(second, "utf8")).toContain("# rebuilt");
  });

  it("refuses a tarball whose sha256 is not the pin's, and caches nothing", () => {
    const r = fakeRelease();
    r.writePin("f".repeat(64));
    expect(codeOf(() => r.resolve())).toBe("ASSET_SHA_MISMATCH");
    expect(existsSync(r.cacheDir)).toBe(false);
  });

  it("refuses an asset attested for another commit, and caches nothing", () => {
    const r = fakeRelease();
    expect(codeOf(() => r.resolve({ FAKE_ATTESTED_COMMIT: OTHER_COMMIT }))).toBe(
      "ATTESTATION_FAILED",
    );
    expect(existsSync(r.cacheDir)).toBe(false);
  });

  it("refuses a target telar does not publish", () => {
    const r = fakeRelease();
    const code = codeOf(() =>
      resolvePinnedTelarBin({
        repoRoot: r.root,
        gh: r.gh,
        env: r.env,
        platform: "win32",
        arch: "x64",
      }),
    );
    expect(code).toBe("UNSUPPORTED_TARGET");
  });

  it("refuses a binary that reports another version", () => {
    const r = fakeRelease("0.0.9");
    expect(codeOf(() => r.resolve())).toBe("VERSION_MISMATCH");
  });

  it("refuses a cached binary changed after it was verified", () => {
    const r = fakeRelease();
    const { binPath } = r.resolve();
    writeFileSync(binPath, '#!/bin/sh\necho "telar 0.1.0"\n# tampered\n');
    expect(codeOf(() => r.resolve())).toBe("BINARY_CHANGED");
  });

  it("takes TELAR_BIN outside CI and refuses it in CI", () => {
    const r = fakeRelease();
    const devBin = path.join(r.root, "dev-telar");
    writeFileSync(devBin, "");
    expect(r.resolve({ TELAR_BIN: devBin }).binPath).toBe(devBin);
    expect(r.calls()).toEqual([]);
    expect(codeOf(() => r.resolve({ TELAR_BIN: devBin, CI: "true" }))).toBe("UNTRUSTED_BINARY");
  });

  it("gives two concurrent first resolves the same complete, verified binary", async () => {
    const r = fakeRelease();
    const script = `import { resolvePinnedTelarBin } from ${JSON.stringify(MODULE)};
process.stdout.write(resolvePinnedTelarBin(${JSON.stringify({ repoRoot: r.root, gh: r.gh, ...LINUX })}).binPath);`;
    const once = () =>
      new Promise<{ readonly code: number | null; readonly out: string }>((done) => {
        const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
          env: { ...r.env, FAKE_DELAY: "0.3" },
        });
        let out = "";
        child.stdout.on("data", (d: Buffer) => (out += d.toString()));
        child.on("close", (code) => done({ code, out }));
      });
    const results = await Promise.all([once(), once()]);
    expect(results).toEqual([
      { code: 0, out: path.join(r.cacheDir, "telar") },
      { code: 0, out: path.join(r.cacheDir, "telar") },
    ]);
    expect(
      spawnSync(path.join(r.cacheDir, "telar"), ["--version"], { encoding: "utf8" }).stdout,
    ).toBe("telar 0.1.0\n");
  });
});

function tagRepo(tagAt: "pinned" | "other") {
  const r = fakeRelease();
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  const repo = path.join(r.root, "telar-src");
  const git = (...args: string[]) =>
    spawnSync("git", ["-C", repo, ...GIT_CFG, ...args], { encoding: "utf8" }).stdout.trim();
  mkdirSync(path.join(repo, "docs", "design"), { recursive: true });
  mkdirSync(path.join(repo, "scripts"));
  mkdirSync(path.join(repo, ".github", "workflows"), { recursive: true });
  mkdirSync(path.join(repo, "crates"));
  writeFileSync(path.join(repo, "docs", "design", "v.json"), "{}\n");
  writeFileSync(path.join(repo, "scripts", "ci-lint.sh"), "exit 0\n");
  writeFileSync(path.join(repo, ".github", "workflows", "release-pr.yml"), "name: x\n");
  writeFileSync(path.join(repo, "crates", "big.rs"), "\n");
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "one");
  const first = git("rev-parse", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "two");
  const second = git("rev-parse", "HEAD");
  git("tag", "v0.1.0", tagAt === "pinned" ? first : second);
  const pin = loadTelarPin(path.join(r.root, "telar-pin.json"));
  writeFileSync(path.join(r.root, "telar-pin.json"), JSON.stringify({ ...pin, commit: first }));
  return { r, source: `file://${repo}` };
}

describe("resolvePinnedTelarCheckout (the pinned tag's sources)", () => {
  it("fetches only scripts/, docs/design/ and .github/workflows/ of the tag that points at the pinned commit", () => {
    const { r, source } = tagRepo("pinned");
    const { checkoutDir } = resolvePinnedTelarCheckout({ repoRoot: r.root, source });
    expect(existsSync(path.join(checkoutDir, "docs", "design", "v.json"))).toBe(true);
    expect(existsSync(path.join(checkoutDir, "scripts", "ci-lint.sh"))).toBe(true);
    expect(existsSync(path.join(checkoutDir, ".github", "workflows", "release-pr.yml"))).toBe(true);
    expect(existsSync(path.join(checkoutDir, "crates"))).toBe(false);
  });

  it("refuses a tag that moved off the pinned commit", () => {
    const { r, source } = tagRepo("other");
    expect(codeOf(() => resolvePinnedTelarCheckout({ repoRoot: r.root, source }))).toBe(
      "TAG_MOVED",
    );
  });
});
