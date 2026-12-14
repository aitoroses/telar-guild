import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  checkGuildConfig,
  composeProjectDraft,
  kindId,
  projectId,
  repoId,
  testConfigInput,
} from "../index.ts";

function singleProjectConfig(cargoProofCache?: unknown) {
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

describe("projects[].cargoProofCache admission", () => {
  it("cargoProofCache true is admitted through composeProjectDraft, admitGuildConfig, and checkGuildConfig", () => {
    const composed = composeProjectDraft({
      id: projectId("rust-cli"),
      area: areaId("core"),
      kinds: [kindId("cli")],
      repos: [
        {
          id: repoId("rust-cli"),
          remote: "git@github.com:acme/rust-cli.git",
          defaultBranch: "main",
        },
      ],
      doneWhen: "Checks pass",
      productionReady: false,
      cargoProofCache: true,
    });
    expect(Result.isSuccess(composed)).toBe(true);
    if (Result.isFailure(composed)) return;
    expect(composed.success.cargoProofCache).toBe(true);

    const raw = singleProjectConfig(true);
    const admitted = admitGuildConfig(raw);
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;
    const project = admitted.success.projects[0];
    expect(project?.data.cargoProofCache).toBe(true);

    const checked = checkGuildConfig({
      stepIndex: 0,
      scenarioConfig: raw,
      input: {
        kind: "guild.config-check",
        resolveFor: {
          projectId: project?.data.id ?? projectId("demo-app"),
          repoId: project?.data.repos[0].id ?? repoId("demo-repo"),
        },
      },
    });
    expect(Result.isSuccess(checked)).toBe(true);
    if (Result.isSuccess(checked)) {
      expect(checked.success.extensions["guild.resolved-project"]).toMatchObject({
        cargoProofCache: true,
      });
    }
  });

  it("cargoProofCache absent or false stays off cleanly", () => {
    const absent = admitGuildConfig(singleProjectConfig());
    const explicitFalse = admitGuildConfig(singleProjectConfig(false));
    expect(Result.isSuccess(absent)).toBe(true);
    expect(Result.isSuccess(explicitFalse)).toBe(true);
    if (Result.isFailure(absent) || Result.isFailure(explicitFalse)) return;

    expect(absent.success.projects[0]?.data.cargoProofCache).toBeUndefined();
    expect(explicitFalse.success.projects[0]?.data.cargoProofCache).toBe(false);
  });

  it("cargoProofCache rejects non-boolean values in admitGuildConfig", () => {
    for (const invalid of ["true", 1, null, {}, []]) {
      const res = admitGuildConfig(singleProjectConfig(invalid));
      expect(Result.isFailure(res), JSON.stringify(invalid)).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure).toContainEqual(
          expect.objectContaining({
            stage: "schema",
            path: ["projects", 0, "cargoProofCache"],
            code: "InvalidType",
          }),
        );
      }
    }
  });
});
