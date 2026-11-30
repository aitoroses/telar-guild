import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  TelarBinError,
  parseTelarPin,
  resolvePinnedTelarCheckout,
  resolvePinnedTelarDesignDir,
  type TelarPin,
} from "../../primitives/index.ts";
import { invokeTelar, resolvePinnedTelarBin, type PinnedTelarBin } from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function initFakeCheckout(dir: string, versionOutput: string): { commit: string; binPath: string } {
  mkdirSync(dir, { recursive: true });
  const env = {
    ...process.env,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@e.co",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@e.co",
  };
  const git = (args: readonly string[]): string => {
    const r = spawnSync("git", [...args], { cwd: dir, encoding: "utf8", env });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  git(["init", "-q"]);
  writeFileSync(path.join(dir, "Cargo.toml"), "[workspace]\n");
  git(["add", "Cargo.toml"]);
  git(["commit", "-q", "-m", "init"]);
  const binPath = path.join(dir, "target", "debug", "telar");
  mkdirSync(path.dirname(binPath), { recursive: true });
  writeFileSync(binPath, `#!/bin/sh\nprintf "${versionOutput}\\n"\n`);
  chmodSync(binPath, 0o755);
  return { commit: git(["rev-parse", "HEAD"]), binPath };
}

function runChecked(cmd: string, args: readonly string[], cwd: string): void {
  const r = spawnSync(cmd, [...args], { cwd, encoding: "utf8" });
  if (r.error !== undefined) throw r.error;
  if (r.status !== 0) {
    throw new Error(
      `${cmd} ${args.join(" ")} failed (${String(r.status)}):\n${r.stdout}\n${r.stderr}`,
    );
  }
}

function collectFiles(root: string, rel = ""): readonly string[] {
  const dir = rel === "" ? root : path.join(root, rel);
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).toSorted((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      out.push(...collectFiles(root, childRel));
    } else {
      out.push(childRel);
    }
  }
  return out;
}

function assertUnpackedTarballsMatch(
  expectedDir: string,
  actualDir: string,
  pin: TelarPin,
  vendoredRel: string,
): void {
  const expectedFiles = collectFiles(expectedDir);
  const actualFiles = collectFiles(actualDir);
  const expectedSet = new Set(expectedFiles);
  const actualSet = new Set(actualFiles);
  const diffs: string[] = [];
  for (const file of expectedFiles) {
    if (!actualSet.has(file)) {
      diffs.push(`missing in vendored tarball: ${file}`);
    } else {
      const a = readFileSync(path.join(expectedDir, file));
      const b = readFileSync(path.join(actualDir, file));
      if (!a.equals(b)) diffs.push(`content differs: ${file}`);
    }
  }
  for (const file of actualFiles) {
    if (!expectedSet.has(file)) diffs.push(`extra in vendored tarball: ${file}`);
  }
  if (diffs.length > 0) {
    const short = pin.commit.slice(0, 7);
    const bumpCmd =
      `(cd .telar/pins/${pin.commit}/packages/telar && pnpm install --frozen-lockfile && pnpm build && pnpm pack --pack-destination /tmp) && ` +
      `cp /tmp/telar-${pin.version}.tgz vendor/telar-spec-${short}.tgz && pnpm install`;
    throw new Error(
      `Vendored tarball ${vendoredRel} does not match packages/telar at ${pin.commit}.\n` +
        `Differences:\n  - ${diffs.join("\n  - ")}\n` +
        `Rebuild and bump both together:\n  ${bumpCmd}`,
    );
  }
}

describe("Pinned telar build-from-checkout resolver and no-cache design dir (F1/F10)", () => {
  it("builds telar via cargo build --locked in the pinned checkout and locates design dir", () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    expect(path.isAbsolute(bin.binPath)).toBe(true);
    expect(invokeTelar(bin, ["--version"]).stdout.trim()).toBe(`telar ${bin.pin.version}`);
    expect(path.isAbsolute(resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }))).toBe(true);
    type PlainPinCopy = { readonly binPath: string; readonly pin: TelarPin };
    const isPlainAssignable: PlainPinCopy extends PinnedTelarBin ? true : false = false;
    expect(isPlainAssignable).toBe(false);
  });

  it("proves the vendored telar tarball matches packages/telar at telar-pin.json and refuses tampering", () => {
    const { checkoutDir, pin } = resolvePinnedTelarCheckout({ repoRoot: REPO_ROOT });
    const short = pin.commit.slice(0, 7);
    const vendoredRel = `vendor/telar-spec-${short}.tgz`;
    const vendoredAbs = path.join(REPO_ROOT, vendoredRel);
    const work = mkdtempSync(path.join(tmpdir(), "telar-tarball-check-"));
    try {
      const pkgCopy = path.join(work, "pkg");
      const packOut = path.join(work, "out");
      const expectedDir = path.join(work, "expected");
      const actualDir = path.join(work, "actual");
      const tamperedDir = path.join(work, "tampered");
      mkdirSync(packOut, { recursive: true });
      mkdirSync(expectedDir, { recursive: true });
      mkdirSync(actualDir, { recursive: true });
      mkdirSync(tamperedDir, { recursive: true });

      cpSync(path.join(checkoutDir, "packages", "telar"), pkgCopy, {
        recursive: true,
        filter: (src) => {
          const base = path.basename(src);
          return base !== "node_modules" && base !== "dist";
        },
      });
      runChecked("pnpm", ["install", "--frozen-lockfile", "--ignore-scripts"], pkgCopy);
      runChecked("pnpm", ["build"], pkgCopy);
      runChecked("pnpm", ["pack", "--pack-destination", packOut], pkgCopy);

      const packedTarball = path.join(packOut, `telar-${pin.version}.tgz`);
      runChecked("tar", ["-xzf", packedTarball, "-C", expectedDir], work);
      runChecked("tar", ["-xzf", vendoredAbs, "-C", actualDir], work);
      assertUnpackedTarballsMatch(expectedDir, actualDir, pin, vendoredRel);

      // Tampering with a file under the same filename must be refused with the bump command.
      cpSync(actualDir, tamperedDir, { recursive: true });
      const specJs = path.join(tamperedDir, "package", "dist", "spec.js");
      writeFileSync(specJs, `${readFileSync(specJs, "utf8")}\n// tampered\n`);
      const tamperedTarball = path.join(work, `telar-spec-${short}.tgz`);
      runChecked("tar", ["-czf", tamperedTarball, "-C", tamperedDir, "package"], work);
      const unpackedTampered = path.join(work, "unpacked-tampered");
      mkdirSync(unpackedTampered, { recursive: true });
      runChecked("tar", ["-xzf", tamperedTarball, "-C", unpackedTampered], work);
      expect(() =>
        assertUnpackedTarballsMatch(expectedDir, unpackedTampered, pin, vendoredRel),
      ).toThrow(/package\/dist\/spec\.js[\s\S]*pnpm pack/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }, 60_000);

  it("keeps the resolved binary executable while other processes resolve it again", async () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const surface = pathToFileURL(path.join(REPO_ROOT, "modules/scenarios/index.ts")).href;
    const resolver = [
      `import { resolvePinnedTelarBin } from ${JSON.stringify(surface)};`,
      `for (let i = 0; i < 4; i += 1) resolvePinnedTelarBin({ repoRoot: ${JSON.stringify(REPO_ROOT)} });`,
    ].join("\n");
    const watcher = [
      `import { accessSync, constants, existsSync } from "node:fs";`,
      `while (!existsSync(process.argv[1])) accessSync(${JSON.stringify(bin.binPath)}, constants.X_OK);`,
    ].join("\n");
    const dir = mkdtempSync(path.join(tmpdir(), "telar-bin-race-"));
    const done = path.join(dir, "done");
    const run = (source: string, args: readonly string[]) =>
      new Promise<{ readonly code: number | null; readonly stderr: string }>((resolve) => {
        const proc = spawn(process.execPath, ["--input-type=module", "-e", source, ...args], {
          cwd: REPO_ROOT,
          stdio: ["ignore", "ignore", "pipe"],
        });
        let stderr = "";
        proc.stderr.on("data", (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        proc.on("close", (code) => resolve({ code, stderr }));
      });
    try {
      const watching = run(watcher, [done]);
      const resolvers = await Promise.all(Array.from({ length: 2 }, () => run(resolver, [])));
      writeFileSync(done, "");
      for (const result of [...resolvers, await watching]) {
        expect(result.code, result.stderr).toBe(0);
      }
      expect(invokeTelar(bin, ["--version"]).stdout.trim()).toBe(`telar ${bin.pin.version}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("materializes its own checkout at the pin when the sibling clone has moved on", () => {
    const parent = mkdtempSync(path.join(tmpdir(), "telar-materialize-"));
    try {
      const root = path.join(parent, "guild");
      mkdirSync(root);
      const source = path.join(parent, "telar");
      const pinned = initFakeCheckout(source, "telar 0.1.0").commit;
      writeFileSync(path.join(source, "Cargo.toml"), "[workspace]\nmembers = []\n");
      const git = (args: readonly string[]): string =>
        spawnSync("git", ["-C", source, ...args], {
          encoding: "utf8",
          env: { ...process.env, GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@e.co" },
        }).stdout.trim();
      git(["-c", "user.name=t", "-c", "user.email=t@e.co", "commit", "-qam", "moved"]);
      const moved = git(["rev-parse", "HEAD"]);
      expect(moved).not.toBe(pinned);
      writeFileSync(
        path.join(root, "telar-pin.json"),
        JSON.stringify({ repo: "aitoroses/telar", commit: pinned, version: "0.1.0" }),
      );
      const first = resolvePinnedTelarCheckout({ repoRoot: root });
      const second = resolvePinnedTelarCheckout({ repoRoot: root });
      expect(first.checkoutDir.startsWith(realpathSync(path.join(root, ".telar")))).toBe(true);
      expect(second.checkoutDir).toBe(first.checkoutDir);
      expect(
        spawnSync("git", ["-C", first.checkoutDir, "rev-parse", "HEAD"], {
          encoding: "utf8",
        }).stdout.trim(),
      ).toBe(pinned);
      expect(git(["rev-parse", "HEAD"])).toBe(moved);
      expect(git(["worktree", "list", "--porcelain"]).match(/^worktree /gm)?.length).toBe(1);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });

  it("rejects malformed or extra-key telar-pin.json payloads", () => {
    const valid = {
      repo: "aitoroses/telar",
      commit: "78921c711134af631c73330fc0e41ee1672e73ed",
      version: "0.1.0",
    };
    expect(parseTelarPin(valid)).toEqual(valid);
    for (const bad of [
      { ...valid, extra: true },
      { ...valid, commit: "bad" },
      { ...valid, version: "" },
    ]) {
      expect(() => parseTelarPin(bad)).toThrow(TelarBinError);
    }
  });

  it("refuses TELAR_BIN, pre-existing target doubles, wrong/dirty checkouts (F1), and design caches (F10)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-pin-test-"));
    const prevTelarBin = process.env["TELAR_BIN"];
    const prevAllowProtocol = process.env["GIT_ALLOW_PROTOCOL"];
    try {
      const { checkoutDir, pin } = resolvePinnedTelarCheckout({ repoRoot: REPO_ROOT });
      const pinPath = path.join(dir, "telar-pin.json");
      writeFileSync(pinPath, JSON.stringify(pin));

      // F1: TELAR_BIN pointing to a standalone or target/ version-only double is always refused
      const fakeDouble = path.join(dir, "version-only");
      writeFileSync(fakeDouble, '#!/bin/sh\nprintf "telar 0.1.0\\n"\n');
      chmodSync(fakeDouble, 0o755);
      process.env["TELAR_BIN"] = fakeDouble;
      expect(() => resolvePinnedTelarBin({ repoRoot: REPO_ROOT })).toThrow(/TELAR_BIN/);
      delete process.env["TELAR_BIN"];

      // F1: checkout with matching HEAD but fake Cargo.toml + fake target/debug/telar fails cargo build --locked
      const fakeRepo = initFakeCheckout(path.join(dir, "fake-repo"), "telar 0.1.0");
      const fakePinPath = path.join(dir, "fake-pin.json");
      writeFileSync(fakePinPath, JSON.stringify({ ...pin, commit: fakeRepo.commit }));
      expect(() =>
        resolvePinnedTelarBin({ pinPath: fakePinPath, checkoutDir: path.join(dir, "fake-repo") }),
      ).toThrow(/cargo build --locked/);

      // Wrong commit checkout refused
      expect(() =>
        resolvePinnedTelarBin({ pinPath, checkoutDir: path.join(dir, "fake-repo") }),
      ).toThrow(/commit mismatch/i);

      // Missing checkout refused
      expect(() =>
        resolvePinnedTelarBin({ pinPath, checkoutDir: path.join(dir, "missing") }),
      ).toThrow(/Checkout missing/);

      // Dirty tracked file in a pinned checkout clone refused (F1/F10)
      const dirtyClone = path.join(dir, "dirty-engine");
      const cloned = spawnSync(
        "git",
        ["clone", "-q", "--shared", "--no-checkout", checkoutDir, dirtyClone],
        {
          encoding: "utf8",
        },
      );
      expect(cloned.status).toBe(0);
      expect(
        spawnSync("git", ["-C", dirtyClone, "checkout", "-q", "--detach", pin.commit]).status,
      ).toBe(0);
      writeFileSync(path.join(dirtyClone, "docs", "design", "telar.spec.v1.schema.json"), "{}");
      expect(() => resolvePinnedTelarDesignDir({ pinPath, checkoutDir: dirtyClone })).toThrow(
        /commit mismatch/i,
      );

      // F10: .telar/design + .telar/manifest.json cache without a pinned checkout is never accepted
      const cacheRoot = path.join(dir, "cache");
      mkdirSync(path.join(cacheRoot, ".telar", "design"), { recursive: true });
      mkdirSync(path.join(cacheRoot, ".telar", "bin"), { recursive: true });
      writeFileSync(path.join(cacheRoot, "telar-pin.json"), JSON.stringify(pin));
      writeFileSync(path.join(cacheRoot, ".telar", "bin", "telar"), readFileSync(fakeDouble));
      const binSha256 = createHash("sha256").update(readFileSync(fakeDouble)).digest("hex");
      writeFileSync(
        path.join(cacheRoot, ".telar", "manifest.json"),
        JSON.stringify({ repo: pin.repo, commit: pin.commit, binSha256 }),
      );
      writeFileSync(path.join(cacheRoot, ".telar", "design", "telar.spec.v1.schema.json"), "{}");
      process.env["GIT_ALLOW_PROTOCOL"] = "file";
      expect(() => resolvePinnedTelarDesignDir({ repoRoot: cacheRoot })).toThrow(
        /Checkout missing/,
      );
    } finally {
      if (prevAllowProtocol === undefined) delete process.env["GIT_ALLOW_PROTOCOL"];
      else process.env["GIT_ALLOW_PROTOCOL"] = prevAllowProtocol;
      if (prevTelarBin === undefined) delete process.env["TELAR_BIN"];
      else process.env["TELAR_BIN"] = prevTelarBin;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
