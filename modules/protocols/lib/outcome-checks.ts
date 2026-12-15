import {
  contract,
  guide,
  t,
  type AnyTypeDef,
  type Check,
  type OptionalType,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import { guildCheck, type GatePromotion } from "./checks.ts";
import type { OutcomeConfigProjection } from "./outcome-contracts.ts";

const text = t.string({ nonEmpty: true });
const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });
const lines = t.int({
  min: 0,
  audience: "agent",
  description: "Non-negative total diff lines (additions + deletions)",
});

function repoIdType(repoIds: readonly string[], description: string): TypeDef<string> {
  const [first, ...rest] = repoIds;
  return first === undefined
    ? agentText(description)
    : t.enum([first, ...rest], { description, audience: "agent" });
}

type HeadCheck<Key extends string> = StructContract<
  string,
  { readonly [K in Key | "head"]: TypeDef<string> }
>;

type MergedCheck = StructContract<
  string,
  {
    readonly repo: TypeDef<string>;
    readonly head: TypeDef<string>;
    readonly reconcilePrNumber: OptionalType<TypeDef<string>>;
    readonly reconcilePrUrl: OptionalType<TypeDef<string>>;
    readonly reconcilePrHead: OptionalType<TypeDef<string>>;
    readonly reconcilePrFact: OptionalType<TypeDef<string>>;
    readonly reconcileRound: OptionalType<TypeDef<string>>;
    readonly reconcileRequest: OptionalType<TypeDef<string>>;
    readonly reconcileFinalHead: OptionalType<TypeDef<string>>;
    readonly reconcileSquash: OptionalType<TypeDef<string>>;
  }
>;

type CiHeadCheck = StructContract<
  string,
  {
    readonly repo: TypeDef<string>;
    readonly head: TypeDef<string>;
    readonly after: TypeDef<string>;
    readonly at: TypeDef<"head" | "merge-commit">;
  }
>;

type ProdSizeCheck = StructContract<
  string,
  {
    readonly repo: TypeDef<string>;
    readonly head: TypeDef<string>;
    readonly maxLines: TypeDef<number>;
    readonly attempt: TypeDef<string>;
  }
>;

type ReleasePublishedCheck = StructContract<
  string,
  {
    readonly repo: TypeDef<string>;
    readonly head: TypeDef<string>;
    readonly attempt: TypeDef<string>;
    readonly squash: OptionalType<TypeDef<string>>;
  }
>;

const projectHead = contract("project-head-check", { project: text, head: text });

export interface OutcomeChecks {
  readonly ciGreen: Check<"ci.green", CiHeadCheck>;
  readonly githubMerged: Check<"github.merged", MergedCheck>;
  readonly releasePublished: Check<"release.published", ReleasePublishedCheck>;
  readonly resultDiff: Check<"result.diff", HeadCheck<"repo">>;
  readonly resultProdSize: Check<"result.prod-size", ProdSizeCheck>;
  readonly productionSeen: Check<"production.seen", HeadCheck<"project">>;
  readonly noRegression: Check<"health.no-regression", HeadCheck<"repo">>;
}

function buildOutcomeCheckContracts(repo: TypeDef<string>) {
  return {
    repoHead: contract("repo-head-check", { repo, head: text }),
    repoHeadMerged: contract("repo-head-merged-check", {
      repo,
      head: text,
      reconcilePrNumber: t.optional(text),
      reconcilePrUrl: t.optional(text),
      reconcilePrHead: t.optional(text),
      reconcilePrFact: t.optional(text),
      reconcileRound: t.optional(text),
      reconcileRequest: t.optional(text),
      reconcileFinalHead: t.optional(text),
      reconcileSquash: t.optional(text),
    }),
    repoHeadRelease: contract("repo-head-release-check", {
      repo,
      head: text,
      attempt: t.string(),
      squash: t.optional(text),
    }),
    repoHeadProdSize: contract("repo-head-prod-size-check", {
      repo,
      head: text,
      maxLines: lines,
      attempt: t.string(),
    }),
    repoHeadCi: contract("repo-head-ci-check", {
      repo,
      head: text,
      after: t.string(),
      at: t.enum(["head", "merge-commit"]),
    }),
  };
}

export function outcomeChecks(
  projection: OutcomeConfigProjection,
  promotedChecks?: Readonly<Record<string, GatePromotion>>,
): OutcomeChecks {
  const checkOpts = promotedChecks !== undefined ? { promotedChecks } : undefined;
  const repo = repoIdType(projection.repoIds, "Configured repository id");
  const { repoHead, repoHeadMerged, repoHeadRelease, repoHeadProdSize, repoHeadCi } =
    buildOutcomeCheckContracts(repo);
  const gCheck = <
    const Id extends string,
    InName extends string,
    F extends Record<string, AnyTypeDef | OptionalType>,
  >(
    id: Id,
    def: Parameters<typeof guildCheck<Id, InName, F>>[1],
  ) => guildCheck(id, def, checkOpts);
  const ci = gCheck("ci.green", {
    input: repoHeadCi,
    ...(projection.ciObserve !== undefined
      ? {
          observe: projection.ciObserve,
          guide: guide`Wait for all required CI checks to pass on ${repoHeadCi.fields.repo} at ${repoHeadCi.fields.head} before merging.`,
        }
      : {}),
  });
  const merged = gCheck("github.merged", {
    input: repoHeadMerged,
    ...(projection.mergedObserve !== undefined
      ? {
          observe: projection.mergedObserve,
          guide: guide`Wait for GitHub to report the pull request for ${repoHeadMerged.fields.repo} at ${repoHeadMerged.fields.head} as merged.`,
        }
      : {}),
  });
  const release = gCheck("release.published", {
    input: repoHeadRelease,
    ...(projection.releaseObserve !== undefined
      ? {
          observe: projection.releaseObserve,
          guide: guide`Wait for a published GitHub release of ${repoHeadRelease.fields.repo} whose tag contains the merge commit for ${repoHeadRelease.fields.head}.`,
        }
      : {}),
  });
  const diff = gCheck("result.diff", {
    input: repoHead,
    ...(projection.prodSizeObserve !== undefined ? { observe: projection.prodSizeObserve } : {}),
    guide: guide`Record the production and total lines for review. A missing measurement or a large change never blocks a reading.`,
  });
  const prodSize = gCheck("result.prod-size", {
    input: repoHeadProdSize,
    ...(projection.prodSizeObserve !== undefined
      ? {
          observe: projection.prodSizeObserve,
          guide: guide`Confirm zero production changes before skipping release verification.`,
        }
      : {}),
  });
  const prod = gCheck("production.seen", {
    input: projectHead,
    ...(projection.productionObserve !== undefined
      ? { observe: projection.productionObserve }
      : {}),
  });
  const health = gCheck("health.no-regression", {
    input: repoHead,
    ...(projection.healthObserve !== undefined ? { observe: projection.healthObserve } : {}),
  });
  return Object.freeze({
    ciGreen: ci,
    githubMerged: merged,
    releasePublished: release,
    resultDiff: diff,
    resultProdSize: prodSize,
    productionSeen: prod,
    noRegression: health,
  });
}
