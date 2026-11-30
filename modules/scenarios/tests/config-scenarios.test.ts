import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { RepoRecipesSchema, testConfig, testConfigInput } from "../../config/index.ts";
import { validateAgainstPublishedSchema } from "../../protocols/index.ts";
import {
  buildConfigScenarios,
  configScenarioPack,
  invokeTelar,
  resolvePinnedTelarBin,
  stepById,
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

  it("passes all generated config scenarios with mandatory plugin-free replay and fails UNSUPPORTED without --plugin", () => {
    const generated = buildConfigScenarios();
    expect(generated).toHaveLength(5);
    const dir = mkdtempSync(path.join(tmpdir(), "telar-config-generated-"));
    try {
      const files = generated.map((item) => {
        const file = path.join(dir, item.fileName);
        writeFileSync(file, JSON.stringify(item.scenario));
        return file;
      });
      const run = invokeTelar(bin, ["scenario", "run", ...PLUGIN_ARGS, ...files], {
        cwd: REPO_ROOT,
      });
      expect(run.exitCode, run.stderr).toBe(0);
      expect(run.stdout).toContain("config/multi-repo-project");
      expect(run.stdout).toContain("config/composable-kinds");
      expect(run.stdout).toContain("config/measure-na-never-zero");
      expect(run.stdout).toContain("config/area-grouping");
      expect(run.stdout).toContain("config/invalid-multi-error");

      const withoutPlugin = invokeTelar(bin, ["scenario", "run", files[0] ?? ""], {
        cwd: REPO_ROOT,
      });
      expect(withoutPlugin.exitCode).toBe(2);
      expect(withoutPlugin.stderr).toContain("UNSUPPORTED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs configScenarioPack(testConfig()) green and fails on broken team configs in pinned telar", () => {
    const passingPack = configScenarioPack(testConfig());
    expect(passingPack.length).toBeGreaterThanOrEqual(1);
    for (const sc of passingPack) {
      expect(() =>
        validateAgainstPublishedSchema("telar.scenario.v1.schema.json", sc),
      ).not.toThrow();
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
    const story48 = buildConfigScenarios().find(
      (item) => item.scenario.id === "config/multi-repo-project",
    )?.scenario;
    expect(story48).toBeDefined();
    if (story48 === undefined) return;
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
    const decoded = Schema.decodeUnknownSync(Scenario48Schema)(story48);
    const apiRecipes = stepById(decoded, "resolve-api-service").expect.extensions[
      "guild.resolved-repo"
    ].recipes;
    const libRecipes = stepById(decoded, "resolve-shared-lib").expect.extensions[
      "guild.resolved-repo"
    ].recipes;
    expect(apiRecipes).not.toEqual(libRecipes);

    const dir = mkdtempSync(path.join(tmpdir(), "telar-f6-probe-"));
    try {
      const originalText = JSON.stringify(story48);
      const mutatedText = originalText.replace(
        '"command":"just api-build"',
        '"command":"wrong-build"',
      );
      expect(mutatedText).not.toBe(originalText);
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
