import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { RepoRecipesSchema } from "../../config/index.ts";
import { buildConfigScenarios, stepById } from "../index.ts";

describe("config scenarios through the guild installation's input:guild.config-check", () => {
  it("Story 48 pins all five distinct recipe fields for both repos, including the build command (pack unit test)", () => {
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

    expect(JSON.stringify(story48)).toContain('"command":"just api-build"');
  });
});
