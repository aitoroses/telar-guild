import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  TelarBinError,
  invokeTelar,
  parseTelarPin,
  resolvePinnedTelarBin,
  type PinnedTelarBin,
  type TelarPin,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

describe("TelarPinSchema and PinnedTelarBin", () => {
  it("resolves the repo-pinned telar binary and verifies telar --version", () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const res = invokeTelar(bin, ["--version"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe(`telar ${bin.pin.version}`);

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
    expect(() => parseTelarPin({ ...valid, extra: true })).toThrow(TelarBinError);
    expect(() => parseTelarPin({ ...valid, commit: "not-a-sha" })).toThrow(TelarBinError);
    expect(() => parseTelarPin({ ...valid, version: "" })).toThrow(TelarBinError);
  });

  it("fails hard on missing binary or version mismatch", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-pin-test-"));
    try {
      const pinPath = path.join(dir, "telar-pin.json");
      writeFileSync(
        pinPath,
        JSON.stringify({
          repo: "aitoroses/telar",
          commit: "78921c711134af631c73330fc0e41ee1672e73ed",
          version: "0.1.0",
        }),
      );
      expect(() =>
        resolvePinnedTelarBin({ pinPath, binPath: path.join(dir, "does-not-exist") }),
      ).toThrow(/not found/);

      const fakeBin = path.join(dir, "fake-telar");
      writeFileSync(fakeBin, '#!/bin/sh\necho "telar 9.9.9"\n');
      chmodSync(fakeBin, 0o755);
      expect(() => resolvePinnedTelarBin({ pinPath, binPath: fakeBin })).toThrow(
        /failed version check/,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
