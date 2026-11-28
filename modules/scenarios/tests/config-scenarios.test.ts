import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { RepoRecipesSchema, testConfig, testConfigInput } from "../../config/index.ts";
import {
  configScenarioPack,
  invokeTelar,
  resolvePinnedTelarBin,
  stepById,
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

  it("Story 48 asserts all five distinct recipe fields for both repos and fails on non-check regressions (F6)", () => {
    const scenarioPath = path.join(
      REPO_ROOT,
      "scenarios",
      "config",
      "01-multi-repo-project.scenario.json",
    );
    const StepSchema = Schema.Struct({
      note: Schema.String,
      expect: Schema.Struct({
        extensions: Schema.Struct({
          "guild.resolved-repo": Schema.Struct({ recipes: RepoRecipesSchema }),
        }),
      }),
    });
    const Scenario48Schema = Schema.Struct({
      config: Schema.Struct({
        projects: Schema.NonEmptyArray(
          Schema.Struct({
            repos: Schema.NonEmptyArray(Schema.Record(Schema.String, Schema.Unknown)),
          }),
        ),
      }),
      steps: Schema.NonEmptyArray(StepSchema),
    });
    const rawDoc: unknown = JSON.parse(readFileSync(scenarioPath, "utf8"));
    const decoded = Schema.decodeUnknownSync(Scenario48Schema)(rawDoc);
    const apiRecipes = stepById(decoded, "resolve-api-service").expect.extensions[
      "guild.resolved-repo"
    ].recipes;
    const libRecipes = stepById(decoded, "resolve-shared-lib").expect.extensions[
      "guild.resolved-repo"
    ].recipes;
    expect(apiRecipes).not.toEqual(libRecipes);

    const dir = mkdtempSync(path.join(tmpdir(), "telar-f6-probe-"));
    try {
      copyFileSync(
        path.join(REPO_ROOT, "scenarios", "config", "spec.json"),
        path.join(dir, "spec.json"),
      );
      const mutatedText = readFileSync(scenarioPath, "utf8").replace(
        '"command": "just api-build"',
        '"command": "wrong-build"',
      );
      expect(mutatedText).not.toBe(readFileSync(scenarioPath, "utf8"));
      const probeFile = path.join(dir, "48-mutated.scenario.json");
      writeFileSync(probeFile, mutatedText);
      const run = invokeTelar(bin, ["scenario", "run", ...PLUGIN_ARGS, probeFile], {
        cwd: REPO_ROOT,
      });
      expect(run.exitCode).not.toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
