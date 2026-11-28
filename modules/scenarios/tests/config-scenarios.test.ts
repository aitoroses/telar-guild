import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig, testConfigInput } from "../../config/index.ts";
import {
  configScenarioPack,
  invokeTelar,
  resolvePinnedTelarBin,
  validateScenarioAgainstPublishedSchema,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const PLUGIN_ARGS = [
  "--plugin",
  "guild",
  "--exec",
  process.execPath,
  "--arg",
  "scripts/guild-config-plugin.ts",
  "--",
] as const;

describe("T4 config scenarios through pinned telar stdio v1 hook with plugin-free replay", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("passes all 6 scenarios/config/ files with mandatory plugin-free replay and fails UNSUPPORTED without --plugin", () => {
    const configDir = path.join(REPO_ROOT, "scenarios", "config");
    const files = readdirSync(configDir)
      .filter((name) => name.endsWith(".scenario.json"))
      .toSorted()
      .map((name) => path.join(configDir, name));
    expect(files).toHaveLength(6);

    const check = invokeTelar(bin, ["check", "scenario", ...files], { cwd: REPO_ROOT });
    expect(check.exitCode, check.stderr).toBe(0);

    const run = invokeTelar(bin, ["scenario", "run", ...PLUGIN_ARGS, ...files], {
      cwd: REPO_ROOT,
    });
    expect(run.exitCode, run.stderr).toBe(0);
    expect(run.stdout).toContain("config/multi-repo-project");
    expect(run.stdout).toContain("config/composable-kinds");
    expect(run.stdout).toContain("config/measure-na-never-zero");
    expect(run.stdout).toContain("config/area-grouping");
    expect(run.stdout).toContain("config/invalid-multi-error");
    expect(run.stdout).toContain("config/team-config-pack");

    const withoutPlugin = invokeTelar(bin, ["scenario", "run", files[0] ?? ""], {
      cwd: REPO_ROOT,
    });
    expect(withoutPlugin.exitCode).toBe(2);
    expect(withoutPlugin.stderr).toContain("UNSUPPORTED");
  });

  it("runs configScenarioPack(testConfig()) green and fails on broken team configs in pinned telar", () => {
    const passingPack = configScenarioPack(testConfig());
    expect(passingPack.length).toBeGreaterThanOrEqual(1);
    for (const sc of passingPack) {
      expect(() => validateScenarioAgainstPublishedSchema(sc)).not.toThrow();
    }

    const brokenRaw = {
      ...testConfigInput(),
      accounts: [{ id: "bad", provider: "provider-a", secretRef: "env:K", cap: 1.5 }],
    };
    const failingPack = configScenarioPack(brokenRaw);
    expect(failingPack).toHaveLength(1);

    const dir = mkdtempSync(path.join(tmpdir(), "telar-config-pack-"));
    try {
      const okFiles = passingPack.map((sc, i) => {
        const p = path.join(dir, `ok-${i}.scenario.json`);
        writeFileSync(p, JSON.stringify(sc));
        return p;
      });
      const okRun = invokeTelar(bin, ["scenario", "run", ...PLUGIN_ARGS, ...okFiles], {
        cwd: REPO_ROOT,
      });
      expect(okRun.exitCode, okRun.stderr).toBe(0);

      const badFile = path.join(dir, "bad.scenario.json");
      writeFileSync(badFile, JSON.stringify(failingPack[0]));
      const badRun = invokeTelar(bin, ["scenario", "run", ...PLUGIN_ARGS, badFile], {
        cwd: REPO_ROOT,
      });
      expect(badRun.exitCode).not.toBe(0);
      expect(badRun.stderr).toContain("guild.config-errors");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
