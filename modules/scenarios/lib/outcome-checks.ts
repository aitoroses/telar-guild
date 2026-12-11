/** A refused act records nothing: no fact at all in that step (Story 14). */
export const NO_FACTS: {
  readonly scope: "step";
  readonly absent: readonly [Record<string, never>];
} = { scope: "step", absent: [{}] };

export const AGENT_CHECK: {
  readonly _tag: "AgentJudgment";
  readonly instructions: string;
} = {
  _tag: "AgentJudgment",
  instructions: "Verify this head is serving requests in production with evidence",
};

export const ciGreen = (
  repo: string,
  head: string,
  ok = true,
  after = "",
): {
  readonly kind: "check";
  readonly check: "ci.green";
  readonly args: {
    readonly repo: string;
    readonly head: string;
    readonly after: string;
    readonly at: "head";
  };
  readonly ok: boolean;
} => ({ kind: "check", check: "ci.green", args: { repo, head, after, at: "head" }, ok });

export const mainGreen = (
  repo: string,
  head: string,
  after = "",
): {
  readonly kind: "check";
  readonly check: "ci.green";
  readonly args: {
    readonly repo: string;
    readonly head: string;
    readonly after: string;
    readonly at: "merge-commit";
  };
  readonly ok: true;
} => ({
  kind: "check",
  check: "ci.green",
  args: { repo, head, after, at: "merge-commit" },
  ok: true,
});

export const githubMerged = (
  repo: string,
  head: string,
): {
  readonly kind: "check";
  readonly check: "github.merged";
  readonly args: { readonly repo: string; readonly head: string };
  readonly ok: true;
} => ({ kind: "check", check: "github.merged", args: { repo, head }, ok: true });

export const releasePublished = (
  repo: string,
  head: string,
  attempt = "",
): {
  readonly kind: "check";
  readonly check: "release.published";
  readonly args: { readonly repo: string; readonly head: string; readonly attempt: string };
  readonly ok: true;
} => ({ kind: "check", check: "release.published", args: { repo, head, attempt }, ok: true });

export const prodSeen = (
  project: string,
  head: string,
): {
  readonly kind: "check";
  readonly check: "production.seen";
  readonly args: { readonly project: string; readonly head: string };
  readonly ok: true;
} => ({ kind: "check", check: "production.seen", args: { project, head }, ok: true });

export const noRegression = (
  repo: string,
  head: string,
  ok: boolean,
): {
  readonly kind: "check";
  readonly check: "health.no-regression";
  readonly args: { readonly repo: string; readonly head: string };
  readonly ok: boolean;
} => ({ kind: "check", check: "health.no-regression", args: { repo, head }, ok });

export const refusedAt = (
  path: string,
  code: string,
): {
  readonly ok: false;
  readonly code: "INVALID_ANSWER_SHAPE";
  readonly fields: readonly [{ readonly path: string; readonly code: string }];
} => ({ ok: false, code: "INVALID_ANSWER_SHAPE", fields: [{ path, code }] });

export const leadOwes = (
  ...variants: string[]
): { readonly shape: "outcome-lead-answer"; readonly variants: string[] } => ({
  shape: "outcome-lead-answer",
  variants,
});

export type EscalationVariant =
  | "AcceptWithWaiver"
  | "GrantExtraReopen"
  | "GrantExtraDesignReopen"
  | "GrantExtraCiRetry"
  | "EndEscalation";

export const escalationDebt = (
  variants: ReadonlyArray<EscalationVariant>,
): {
  readonly shape: "outcome-escalation-resolution";
  readonly variants: EscalationVariant[];
} => ({
  shape: "outcome-escalation-resolution",
  variants: [...variants],
});
