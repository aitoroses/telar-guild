import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import { admitGuildConfig, testConfigInput } from "../../config/index.ts";
import { guildInstallation } from "../index.ts";

function singleProjectConfig(cargoProofCache?: boolean) {
  const base = testConfigInput();
  const project = base.projects[0];
  if (project === undefined) throw new Error("missing base project");
  return {
    ...base,
    projects: [
      {
        ...project,
        ...(cargoProofCache !== undefined ? { cargoProofCache } : {}),
      },
    ],
  };
}

describe("projects[].cargoProofCache guildRules projection", () => {
  it("projects cargoProofCache true into guildRules and leaves absent/false byte-identical", () => {
    const optedIn = admitGuildConfig(singleProjectConfig(true));
    const absent = admitGuildConfig(singleProjectConfig());
    const explicitFalse = admitGuildConfig(singleProjectConfig(false));
    expect(Result.isSuccess(optedIn)).toBe(true);
    expect(Result.isSuccess(absent)).toBe(true);
    expect(Result.isSuccess(explicitFalse)).toBe(true);
    if (Result.isFailure(optedIn) || Result.isFailure(absent) || Result.isFailure(explicitFalse)) {
      return;
    }

    const rules = guildInstallation(optedIn.success).rules;
    const projects =
      Predicate.isObject(rules) && Predicate.isObject(rules["projects"])
        ? rules["projects"]
        : undefined;
    const projectKey = optedIn.success.projects[0]?.data.id ?? "";
    const entry = projects !== undefined ? Reflect.get(projects, projectKey) : undefined;
    expect(Predicate.isObject(entry) ? Reflect.get(entry, "cargoProofCache") : undefined).toBe(
      true,
    );

    const absentRulesJson = JSON.stringify(guildInstallation(absent.success).rules);
    const falseRulesJson = JSON.stringify(guildInstallation(explicitFalse.success).rules);
    expect(falseRulesJson).toBe(absentRulesJson);
    expect(absentRulesJson).not.toContain("cargoProofCache");
  });
});
