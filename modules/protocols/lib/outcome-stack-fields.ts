import {
  engine,
  guide,
  t,
  type Brand,
  type EngineFieldDef,
  type FieldRef,
  type StructType,
  type TypeDef,
} from "telar/spec";
import { ENGINEERING_TEXT_MAX, engineeringText } from "telar/std";
import type { Decision } from "../../messages/index.ts";
import { decisionsField, someDecisions } from "./decisions.ts";

type MainCheckAt = "head" | "merge-commit";
type MergeMode = "ordinary" | "stacked";

const fullCommitSha = (description: string): TypeDef<Brand<string, "Head">> =>
  t.string({
    nonEmpty: true,
    brand: "Head",
    audience: "agent",
    description,
  });

interface StackReconcileLeadVariants {
  readonly ReconcileStack: StructType<{
    readonly finalHead: TypeDef<Brand<string, "Head">>;
    readonly squash: TypeDef<Brand<string, "Head">>;
    readonly decisions: TypeDef<readonly [Decision, ...Decision[]]>;
  }>;
  readonly CancelReconcileStack: StructType<{
    readonly reason: TypeDef<string>;
    readonly decisions: TypeDef<readonly Decision[]>;
  }>;
}

export const stackReconcileLeadVariants: StackReconcileLeadVariants = {
  ReconcileStack: t.struct(
    {
      finalHead: fullCommitSha(
        "Full 40-character hexadecimal SHA of the final stacked PR head whose ordered parents are [reviewedHead, basePredecessor] and whose tree equals the reviewed head",
      ),
      squash: fullCommitSha(
        "Full 40-character hexadecimal SHA of the single-parent squash commit on the configured base branch whose parent is basePredecessor and whose tree equals the reviewed head",
      ),
      decisions: someDecisions,
    },
    {
      guide: guide`Reconcile an existing merge-requested outcome after a verified no-content stacked PR merge without changing the reviewed head. Supply the full 40-character final PR head SHA, the full 40-character squash commit SHA on the default branch, and a recorded decision citing the evidence. Never use this for content changes, rebases, force-pushes, or unrelated trees.`,
    },
  ),
  CancelReconcileStack: t.struct(
    {
      reason: engineeringText(
        ENGINEERING_TEXT_MAX,
        "Why the pending stacked-merge reconciliation request is cancelled back to merge-requested",
      ),
      decisions: decisionsField,
    },
    {
      guide: guide`Cancel a pending or CI-failed stacked-merge reconciliation request back to merge-requested, clearing the candidate SHAs while keeping the audit trail.`,
    },
  ),
};

interface StackReconcileEscalationVariants {
  readonly GrantExtraStackReconcile: StructType<{
    readonly finalHead: TypeDef<Brand<string, "Head">>;
    readonly squash: TypeDef<Brand<string, "Head">>;
    readonly decisions: TypeDef<readonly [Decision, ...Decision[]]>;
  }>;
}

export const stackReconcileEscalationVariants: StackReconcileEscalationVariants = {
  GrantExtraStackReconcile: t.struct(
    {
      finalHead: fullCommitSha(
        "Full 40-character hexadecimal SHA of the final stacked PR head whose ordered parents are [reviewedHead, basePredecessor] and whose tree equals the reviewed head",
      ),
      squash: fullCommitSha(
        "Full 40-character hexadecimal SHA of the single-parent squash commit on the configured base branch whose parent is basePredecessor and whose tree equals the reviewed head",
      ),
      decisions: someDecisions,
    },
    {
      guide: guide`Only when escalatedFrom is "merge-requested", the stack-reconciles bound was reached, and extraStackReconcileUsed is "none" (one-shot). Resume verified stacked-merge reconciliation directly into stack-verifying on the same outcome without bypassing any graph, CI, or release check.`,
    },
  ),
};

export interface OutcomeStackFields {
  readonly originalPrNumber: FieldRef<"originalPrNumber", string>;
  readonly originalPrUrl: FieldRef<"originalPrUrl", string>;
  readonly originalPrHead: FieldRef<"originalPrHead", string>;
  readonly originalPrFact: FieldRef<"originalPrFact", string>;
  readonly originalPrRound: FieldRef<"originalPrRound", string>;
  readonly originalPrDiagnostic: FieldRef<"originalPrDiagnostic", string>;
  readonly stackRequest: FieldRef<"stackRequest", string>;
  readonly stackFinalHead: FieldRef<"stackFinalHead", string>;
  readonly stackSquash: FieldRef<"stackSquash", string>;
  readonly extraStackReconcileUsed: FieldRef<"extraStackReconcileUsed", string>;
  readonly mainTarget: FieldRef<"mainTarget", string>;
  readonly mainAt: FieldRef<"mainAt", MainCheckAt>;
  readonly mergeMode: FieldRef<"mergeMode", MergeMode>;
}

interface OutcomeStackFieldDecls {
  readonly originalPrNumber: EngineFieldDef<TypeDef<string>>;
  readonly originalPrUrl: EngineFieldDef<TypeDef<string>>;
  readonly originalPrHead: EngineFieldDef<TypeDef<string>>;
  readonly originalPrFact: EngineFieldDef<TypeDef<string>>;
  readonly originalPrRound: EngineFieldDef<TypeDef<string>>;
  readonly originalPrDiagnostic: EngineFieldDef<TypeDef<string>>;
  readonly stackRequest: EngineFieldDef<TypeDef<string>>;
  readonly stackFinalHead: EngineFieldDef<TypeDef<string>>;
  readonly stackSquash: EngineFieldDef<TypeDef<string>>;
  readonly extraStackReconcileUsed: EngineFieldDef<TypeDef<string>>;
  readonly mainTarget: EngineFieldDef<TypeDef<string>>;
  readonly mainAt: EngineFieldDef<TypeDef<MainCheckAt>>;
  readonly mergeMode: EngineFieldDef<TypeDef<MergeMode>>;
}

export const outcomeStackFieldDecls: OutcomeStackFieldDecls = {
  originalPrNumber: engine(t.string(), { default: "none" }),
  originalPrUrl: engine(t.string(), { default: "none" }),
  originalPrHead: engine(t.string(), { default: "none" }),
  originalPrFact: engine(t.string(), { default: "none" }),
  originalPrRound: engine(t.string(), { default: "none" }),
  originalPrDiagnostic: engine(t.string(), { default: "" }),
  stackRequest: engine(t.string(), { default: "" }),
  stackFinalHead: engine(t.string(), { default: "" }),
  stackSquash: engine(t.string(), { default: "" }),
  extraStackReconcileUsed: engine(t.string(), { default: "none" }),
  mainTarget: engine(t.string(), { default: "" }),
  mainAt: engine(t.enum(["head", "merge-commit"]), { default: "merge-commit" }),
  mergeMode: engine(t.enum(["ordinary", "stacked"]), { default: "ordinary" }),
};
