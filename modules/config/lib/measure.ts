import * as Result from "effect/Result";
import { isAdmittedRepo, type AdmittedRepo } from "./admit.ts";
import type { MeasureEvaluationError, MeasureId, MeasureReading } from "./schema.ts";

export function evaluateMeasure(
  repo: AdmittedRepo,
  mId: MeasureId,
  rawAmount: number | null,
  unit: string,
): Result.Result<MeasureReading, MeasureEvaluationError> {
  if (!isAdmittedRepo(repo)) {
    throw new TypeError("Expected an AdmittedRepo produced by admitGuildConfig");
  }
  const decl = repo.data.measures.find((m) => m.id === mId);
  if (decl === undefined) {
    if (rawAmount === null) {
      return Result.succeed({
        _tag: "NotApplicable",
        reason: `Measure "${mId}" is not declared for repo "${repo.data.id}"`,
      });
    }
    return Result.fail({
      code: "UndeclaredMeasureForRepo",
      repoId: repo.data.id,
      measureId: mId,
      message: `Measure "${mId}" is not declared for repo "${repo.data.id}" (got ${String(rawAmount)}); absent measures must be n/a, never zero`,
    });
  }

  const producerRecipe = repo.data.recipes[decl.producer];
  if (producerRecipe["_tag"] === "NotApplicable") {
    if (rawAmount === null) {
      return Result.succeed({
        _tag: "NotApplicable",
        reason: `Producer "${decl.producer}" is not applicable for repo "${repo.data.id}": ${producerRecipe.reason}`,
      });
    }
    return Result.fail({
      code: "ProducerNotApplicableForRepo",
      repoId: repo.data.id,
      measureId: mId,
      message: `Producer "${decl.producer}" for measure "${mId}" is not applicable for repo "${repo.data.id}" (got ${String(rawAmount)}); absent measures must be n/a, never zero`,
    });
  }

  if (rawAmount === null || !Number.isFinite(rawAmount)) {
    return Result.fail({
      code: "MissingValueForDeclaredMeasure",
      repoId: repo.data.id,
      measureId: mId,
      message: `Declared measure "${mId}" on repo "${repo.data.id}" requires a finite numeric value (got ${String(rawAmount)})`,
    });
  }

  if (unit !== decl.unit) {
    return Result.fail({
      code: "UnitMismatchForMeasure",
      repoId: repo.data.id,
      measureId: mId,
      message: `Measure "${mId}" on repo "${repo.data.id}" expects unit "${decl.unit}", got "${unit}"`,
    });
  }

  return Result.succeed({
    _tag: "Value",
    amount: rawAmount === 0 ? 0 : rawAmount,
    unit,
  });
}
