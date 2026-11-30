import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { RepoRecipesSchema, testConfig, testConfigInput } from "../../config/index.ts";
import { buildConfigScenarios, configScenarioPack, stepById } from "../index.ts";
import { REPO_ROOT, telar } from "./telar.ts";

describe("config scenarios through the guild installation's input:guild.config-check", () => {
  it("fails a config scenario UNSUPPORTED when run without the guild installation", () => {
    const [first] = buildConfigScenarios();
    expect(first).toBeDefined();
    if (first === undefined) return;
    const dir = mkdtempSync(path.join(tmpdir(), "telar-config-generated-"));
    try {
      const file = path.join(dir, first.fileName);
      writeFileSync(file, JSON.stringify(first.scenario));
      const withoutPlugin = telar(["scenario", "run", file], REPO_ROOT);
      expect(withoutPlugin.exitCode).toBe(2);
      expect(withoutPlugin.stderr).toContain("UNSUPPORTED");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs configScenarioPack(testConfig()) green and fails on broken team configs in pinned telar", () => {
    const passingPack = configScenarioPack(testConfig());
    expect(passingPack.length).toBeGreaterThanOrEqual(1);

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
      const okRun = telar(["scenario", "run", ...okFiles]);
      expect(okRun.exitCode, okRun.stderr).toBe(0);

      const badFile = path.join(dir, "bad.scenario.json");
      writeFileSync(badFile, JSON.stringify(failingPack[0]));
      const badRun = telar(["scenario", "run", badFile]);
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
      const run = telar(["scenario", "run", probeFile]);
      expect(run.exitCode).not.toBe(0);
      expect(run.stderr).toContain("extensions.guild.resolved-repo");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
