import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  TelarBinError,
  invokeTelar,
  parseTelarPin,
  resolvePinnedTelarBin,
  resolvePinnedTelarDesignDir,
  type PinnedTelarBin,
  type TelarPin,
} from "../index.ts";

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
  const binPath = path.join(dir, "target", "release", "telar");
  mkdirSync(path.dirname(binPath), { recursive: true });
  writeFileSync(binPath, `#!/bin/sh\nprintf "${versionOutput}\\n"\n`);
  chmodSync(binPath, 0o755);
  return { commit: git(["rev-parse", "HEAD"]), binPath };
}

describe("TelarPinSchema, PinnedTelarBin, and commit-pin enforcement (F1/T1)", () => {
  it("resolves the repo-pinned telar binary to an absolute path and locates pinned design dir", () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    expect(path.isAbsolute(bin.binPath)).toBe(true);
    expect(invokeTelar(bin, ["--version"]).stdout.trim()).toBe(`telar ${bin.pin.version}`);
    expect(path.isAbsolute(resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT }))).toBe(true);
    type PlainPinCopy = { readonly binPath: string; readonly pin: TelarPin };
    const isPlainAssignable: PlainPinCopy extends PinnedTelarBin ? true : false = false;
    expect(isPlainAssignable).toBe(false);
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

  it("refuses missing binary, directory path, same-version standalone double, wrong-commit checkout, and version mismatch", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-pin-test-"));
    try {
      const pinnedCommit = "78921c711134af631c73330fc0e41ee1672e73ed";
      const pinPath = path.join(dir, "telar-pin.json");
      writeFileSync(
        pinPath,
        JSON.stringify({ repo: "aitoroses/telar", commit: pinnedCommit, version: "0.1.0" }),
      );
      expect(() => resolvePinnedTelarBin({ pinPath, binPath: path.join(dir, "missing") })).toThrow(
        /not found/,
      );
      expect(() => resolvePinnedTelarBin({ pinPath, binPath: dir })).toThrow(/not found/);

      const standalone = path.join(dir, "version-only");
      writeFileSync(standalone, '#!/bin/sh\nprintf "telar 0.1.0\\n"\n');
      chmodSync(standalone, 0o755);
      expect(() => resolvePinnedTelarBin({ pinPath, binPath: standalone })).toThrow(TelarBinError);

      const wrongCommit = initFakeCheckout(path.join(dir, "wrong-commit"), "telar 0.1.0");
      expect(wrongCommit.commit).not.toBe(pinnedCommit);
      expect(() => resolvePinnedTelarBin({ pinPath, binPath: wrongCommit.binPath })).toThrow(
        /commit mismatch/i,
      );

      const badVer = initFakeCheckout(path.join(dir, "bad-ver"), "telar 9.9.9");
      const matchingPin = path.join(dir, "matching-pin.json");
      writeFileSync(
        matchingPin,
        JSON.stringify({ repo: "aitoroses/telar", commit: badVer.commit, version: "0.1.0" }),
      );
      expect(() =>
        resolvePinnedTelarBin({ pinPath: matchingPin, binPath: badVer.binPath }),
      ).toThrow(/failed version check/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
