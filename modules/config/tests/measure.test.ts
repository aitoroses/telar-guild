import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import {
  admitGuildConfig,
  areaId,
  evaluateMeasure,
  getAdmittedRepo,
  kindId,
  measureId,
  projectId,
  repoId,
  testConfigInput,
  type AdmittedRepo,
  type MeasureDecl,
} from "../index.ts";

describe("evaluateMeasure derived n/a, never zero (Story 50, F4, F11)", () => {
  const base = testConfigInput({
    projects: [
      {
        id: projectId("mixed"),
        area: areaId("core"),
        kinds: [kindId("service")],
        doneWhen: "done",
        productionReady: true,
        repos: [
          {
            id: repoId("service-repo"),
            remote: "git@example.invalid:org/svc.git",
            defaultBranch: "main",
            idealPath: "docs/svc.md",
            measures: [{ id: measureId("lint-warnings"), producer: "lint", unit: "warnings" }],
          },
          {
            id: repoId("docs-repo"),
            remote: "git@example.invalid:org/docs.git",
            defaultBranch: "main",
            idealPath: "docs/docs.md",
            recipes: {
              check: { _tag: "Command", command: "just check" },
              build: { _tag: "NotApplicable", reason: "docs has no build" },
              lint: { _tag: "Command", command: "just lint" },
              typecheck: { _tag: "NotApplicable", reason: "docs has no typecheck" },
              test: { _tag: "NotApplicable", reason: "docs has no test" },
            },
            productionCheck: { _tag: "NotProductionReady", reason: "docs" },
            measures: [{ id: measureId("build-duration"), producer: "build", unit: "ms" }],
          },
        ],
      },
    ],
  });

  const admittedRes = admitGuildConfig(base);
  if (Result.isFailure(admittedRes)) throw new Error("fixture must admit");
  const cfg = admittedRes.success;
  const svcRepo = getAdmittedRepo(cfg, projectId("mixed"), repoId("service-repo"));
  const docsRepo = getAdmittedRepo(cfg, projectId("mixed"), repoId("docs-repo"));
  if (svcRepo === undefined || docsRepo === undefined) throw new Error("repos missing");

  it("maps absent/not-applicable measures with null to NotApplicable and rejects 0", () => {
    const undeclaredNull = evaluateMeasure(docsRepo, measureId("lint-warnings"), null, "warnings");
    expect(Result.isSuccess(undeclaredNull)).toBe(true);
    if (Result.isSuccess(undeclaredNull)) {
      expect(undeclaredNull.success["_tag"]).toBe("NotApplicable");
    }

    const undeclaredZero = evaluateMeasure(docsRepo, measureId("lint-warnings"), 0, "warnings");
    expect(Result.isFailure(undeclaredZero)).toBe(true);
    if (Result.isFailure(undeclaredZero)) {
      expect(undeclaredZero.failure.code).toBe("UndeclaredMeasureForRepo");
    }

    const producerNaNull = evaluateMeasure(docsRepo, measureId("build-duration"), null, "ms");
    expect(Result.isSuccess(producerNaNull)).toBe(true);
    if (Result.isSuccess(producerNaNull)) {
      expect(producerNaNull.success["_tag"]).toBe("NotApplicable");
    }

    const producerNaZero = evaluateMeasure(docsRepo, measureId("build-duration"), 0, "ms");
    expect(Result.isFailure(producerNaZero)).toBe(true);
    if (Result.isFailure(producerNaZero)) {
      expect(producerNaZero.failure.code).toBe("ProducerNotApplicableForRepo");
    }
  });

  it("accepts 0 for declared active measures and rejects null, non-finite numbers, and unit mismatches", () => {
    const validZero = evaluateMeasure(svcRepo, measureId("lint-warnings"), 0, "warnings");
    expect(Result.isSuccess(validZero)).toBe(true);
    if (Result.isSuccess(validZero)) {
      expect(validZero.success).toEqual({ _tag: "Value", amount: 0, unit: "warnings" });
    }

    for (const badAmount of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const res = evaluateMeasure(svcRepo, measureId("lint-warnings"), badAmount, "warnings");
      expect(Result.isFailure(res)).toBe(true);
      if (Result.isFailure(res)) {
        expect(res.failure.code).toBe("MissingValueForDeclaredMeasure");
      }
    }

    const badUnit = evaluateMeasure(svcRepo, measureId("lint-warnings"), 3, "errors");
    expect(Result.isFailure(badUnit)).toBe(true);
    if (Result.isFailure(badUnit)) {
      expect(badUnit.failure.code).toBe("UnitMismatchForMeasure");
    }
  });

  it("rejects fresh unbranded objects, spread copies, and post-admission mutations (F4, F16)", () => {
    type FreshRepo = { readonly data: typeof svcRepo.data };
    type SpreadRepoCopy = { readonly [K in keyof AdmittedRepo]: AdmittedRepo[K] } & {
      readonly data: typeof svcRepo.data;
    };
    type SpreadRepoMeasures = { readonly [K in keyof AdmittedRepo]: AdmittedRepo[K] } & {
      readonly measures: readonly MeasureDecl[];
    };
    // @ts-expect-error fresh unbranded object is not assignable to AdmittedRepo
    const freshNotAdmitted: FreshRepo extends AdmittedRepo ? true : false = true;
    // @ts-expect-error spread-and-replace copy loses ES private field and is not assignable to AdmittedRepo
    const spreadDataNotAdmitted: SpreadRepoCopy extends AdmittedRepo ? true : false = true;
    // @ts-expect-error spread copy with overridden measures is not assignable to AdmittedRepo
    const spreadMeasuresNotAdmitted: SpreadRepoMeasures extends AdmittedRepo ? true : false = true;
    expect([freshNotAdmitted, spreadDataNotAdmitted, spreadMeasuresNotAdmitted]).toEqual([
      true,
      true,
      true,
    ]);

    const repoProto: unknown = Object.getPrototypeOf(svcRepo);
    const repoCtor: unknown =
      typeof repoProto === "object" && repoProto !== null
        ? Reflect.get(repoProto, "constructor")
        : undefined;
    const directFakeRepo: unknown =
      typeof repoCtor === "function" ? Reflect.construct(repoCtor, [svcRepo.data]) : undefined;
    const runtimeCopies: readonly unknown[] = [
      { data: svcRepo.data },
      Object.assign({}, svcRepo, { data: { ...svcRepo.data, measures: [] } }),
      Object.assign({}, svcRepo, { measures: [] }),
      directFakeRepo,
    ];
    for (const forged of runtimeCopies) {
      expect(() => {
        Reflect.apply(evaluateMeasure, undefined, [
          forged,
          measureId("lint-warnings"),
          0,
          "warnings",
        ]);
      }).toThrow(TypeError);
    }

    // @ts-expect-error F4: repo.data cannot be assigned to a writable type
    const writable: { measures: MeasureDecl[] } = svcRepo.data;
    expect(writable).toBeDefined();
    expect(() => {
      Object.assign(svcRepo.data, { measures: [] });
    }).toThrow(TypeError);
    const afterAttempt = evaluateMeasure(svcRepo, measureId("lint-warnings"), 0, "warnings");
    expect(Result.isSuccess(afterAttempt)).toBe(true);
  });
});
