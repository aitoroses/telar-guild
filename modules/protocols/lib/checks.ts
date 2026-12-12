import {
  check,
  type Check,
  type CheckObserveDecl,
  type EvaluatorId,
  type FieldHandlesOf,
  type FieldSchemaMap,
  type Guide,
  type StdEvaluatorId,
  type StructContract,
} from "telar/spec";
export type GatePromotionEvidenceRef = {
  readonly kind: "case";
  readonly id: string;
  readonly title: string;
};

export type GatePromotion =
  | { readonly kind: "grandfathered" }
  | {
      readonly kind: "promoted";
      readonly case: string;
      readonly decision: string;
      readonly evidence: readonly [GatePromotionEvidenceRef, ...GatePromotionEvidenceRef[]];
    };

export interface GuildCheckOptions {
  readonly promotedChecks?: Readonly<Record<string, GatePromotion>>;
}

/**
 * Guild checks promoted to gating. Every check declared via `guildCheck()` that is absent from
 * this registry compiles with `advisory: true` by default (ADR 0116).
 */
export const PROMOTED_GUILD_CHECKS: Readonly<Record<string, GatePromotion>> = Object.freeze({
  "ci.green": Object.freeze({ kind: "grandfathered" }),
  "github.merged": Object.freeze({ kind: "grandfathered" }),
  "guild.delegation-target": Object.freeze({ kind: "grandfathered" }),
  "guild.prior-resolutions-cover": Object.freeze({ kind: "grandfathered" }),
  "guild.prior-resolutions-fixed": Object.freeze({ kind: "grandfathered" }),
  "guild.unresolved-verdicts-exhausted": Object.freeze({ kind: "grandfathered" }),
  "health.no-regression": Object.freeze({ kind: "grandfathered" }),
  "instance.case": Object.freeze({ kind: "grandfathered" }),
  "production.seen": Object.freeze({ kind: "grandfathered" }),
  "release.published": Object.freeze({ kind: "grandfathered" }),
  "result.prod-size": Object.freeze({ kind: "grandfathered" }),
});

export function isPromotedGuildCheck(
  id: string,
  promotedChecks: Readonly<Record<string, GatePromotion>> = PROMOTED_GUILD_CHECKS,
): boolean {
  return Object.hasOwn(promotedChecks, id);
}

/**
 * Single check declaration helper for guild protocols (ADR 0067, ADR 0116).
 * Unlisted check ids default to `advisory: true`; promoted ids omit `advisory` so canonical specs
 * remain unchanged. Keep advisory check needs at top-level step needs, never inside `anyOf`.
 */
export function guildCheck<
  const Id extends string,
  InName extends string,
  F extends FieldSchemaMap,
>(
  id: Id,
  def: {
    readonly input: StructContract<InName, F>;
    readonly evaluator?: EvaluatorId | StdEvaluatorId | undefined;
    readonly observe?: CheckObserveDecl | undefined;
    readonly guide?: Guide | ((input: FieldHandlesOf<F>) => Guide) | undefined;
  },
  options?: GuildCheckOptions,
): Check<Id, StructContract<InName, F>> {
  const promoted = options?.promotedChecks ?? PROMOTED_GUILD_CHECKS;
  return isPromotedGuildCheck(id, promoted)
    ? check(id, def)
    : check(id, { ...def, advisory: true });
}
