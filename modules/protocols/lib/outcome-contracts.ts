import {
  caseRef,
  contract,
  engine,
  fields,
  guide,
  t,
  type AnyTaggedStruct,
  type AnyTypeDef,
  type Brand,
  type CaseRef,
  type CheckObserveDecl,
  type Contract,
  type FieldRef,
  type FieldTable,
  type TypeDef,
} from "telar/spec";
import {
  ENGINEERING_TEXT_MAX,
  engineeringText,
  isoUtcTimestamp,
  typedRef,
  type StdTypedRef,
} from "telar/std";
import {
  isAdmittedGuildConfig,
  classifyRepoRemote,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type Readers,
  type SeenPath,
} from "../../config/index.ts";
import { guildObservers, type GuildObservers } from "../../world/index.ts";
import { outcomeChecks, type OutcomeChecks } from "./outcome-checks.ts";
import {
  outcomeStackFieldDecls,
  stackReconcileEscalationVariants,
  stackReconcileLeadVariants,
  type OutcomeStackFields,
} from "./outcome-stack-fields.ts";
import type {
  ChangeKind,
  DesignPlanItem,
  EscalationOrigin,
  EscalationResolutionAnswer,
  BlockingFinding,
  Finding,
  LeadAnswer,
  OutcomeBuildResult,
  OutcomeDesign,
  ProofCheck,
  ProofFinding,
  ProofScenario,
  ProofWritten,
  ReadingScope,
  SizeReference,
  Decision,
  DecisionRecord,
  PartReplacement,
  RealStartCheck,
} from "../../messages/index.ts";
import { consultFields, consultVariants } from "./consult.ts";
import { decisionRecord, decisionsField, partReplacement, someDecisions } from "./decisions.ts";
import { PROD_LINES_COMMAND } from "./roles.ts";

const text = t.string({ nonEmpty: true });
const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });
export const head: TypeDef<Brand<string, "Head">> = t.string({
  nonEmpty: true,
  brand: "Head",
  audience: "agent",
  description: "Commit id of the outcome result",
});
const alreadyMetHead: TypeDef<Brand<string, "Head">> = t.string({
  nonEmpty: true,
  brand: "Head",
  audience: "agent",
  description:
    "Commit id already on the repo's default branch that meets the order; a head not on the default branch is answered Built with a pull request instead",
});
const lines = t.int({
  min: 0,
  audience: "agent",
  description: "Non-negative total diff lines (additions + deletions)",
});
const prodLines = t.int({
  min: 0,
  audience: "agent",
  description: `Production diff lines (additions + deletions) from ${PROD_LINES_COMMAND}; tests, scenarios, docs, Markdown, lockfiles and linguist-generated files do not count`,
});
const designPlanItem = t.struct(
  {
    title: engineeringText(200, "Short title for one planned PR or slice"),
    estLines: lines,
  },
  { description: "One planned slice in an outcome design" },
);
const designPlan: TypeDef<readonly [DesignPlanItem, ...DesignPlanItem[]]> = t.array(
  designPlanItem,
  {
    nonEmpty: true,
    audience: "person",
    description:
      "Plan a cohesive delivery, including optional stacked pull requests. Line estimates inform review. Identify independently verifiable results if separate ownership helps.",
  },
);

const sizeReference: TypeDef<SizeReference> = t.struct(
  {
    pr: typedRef,
    prodLines: t.int({
      min: 0,
      audience: "agent",
      description: "Real production diff lines of the cited merged PR",
    }),
    sameKind: engineeringText(
      500,
      "Why the cited merged PR is the same kind of change as this outcome",
    ),
  },
  {
    audience: "person",
    description:
      "A merged pull request of the same kind and its real production lines anchoring this size estimate",
  },
);

type DesignFields = {
  readonly summary: TypeDef<string>;
  readonly removes: TypeDef<string>;
  readonly plan: TypeDef<readonly [DesignPlanItem, ...DesignPlanItem[]]>;
  readonly estimatedLines: TypeDef<number>;
  readonly sizeReference: TypeDef<SizeReference>;
  readonly changeKind: TypeDef<ChangeKind>;
  readonly invariants: TypeDef<readonly [string, ...string[]]>;
  readonly outOfScope: TypeDef<readonly string[]>;
  readonly decisions: TypeDef<readonly Decision[]>;
};

const design: DesignFields = {
  summary: engineeringText(4000, "What the change builds and how it fits the codebase"),
  removes: engineeringText(ENGINEERING_TEXT_MAX, "What this design removes or simplifies"),
  plan: designPlan,
  estimatedLines: prodLines,
  sizeReference,
  changeKind: t.enum(["move", "same-shape", "new-shape"], {
    audience: "person",
    description:
      'Structural impact: "move" for pure verbatim code motion (~0 net LOC, zero behavior/boundary/state/contract change), "same-shape" for behavioral change within existing boundaries, "new-shape" for adding or changing a boundary, state, or contract',
  }),
  invariants: t.array(engineeringText(500, "One invariant the change must keep"), {
    nonEmpty: true,
    audience: "person",
    description: "Invariants the change must keep; readers check each one",
  }),
  outOfScope: t.array(engineeringText(500, "One thing this change does not do"), {
    audience: "person",
    description: "What this change leaves out; empty when nothing is left out",
  }),
  decisions: decisionsField,
};

export const designAnswer: Contract<"outcome-design", AnyTaggedStruct, OutcomeDesign, "Design"> =
  contract(
    "outcome-design",
    t.tagged("Design", design, { description: "Architect design for an outcome" }),
  );
export const proofCheck: TypeDef<ProofCheck> = t.struct(
  {
    title: engineeringText(200, "Short title for one proof check"),
    setup: engineeringText(
      1000,
      "Commands run from the repo root before the check. Use the running seat's assigned storage and never hard-code a seat path",
    ),
    command: engineeringText(
      500,
      "Command run from the repo root at the head. Use the running seat's assigned storage and never hard-code a seat path",
    ),
    expected: engineeringText(1000, "Output the command shows once the order is met"),
    reply: t.optional(
      engineeringText(
        2000,
        "On a reprove, why this check stays as written against the proof finding that disputes it",
      ),
    ),
  },
  { description: "One runnable check the verifier writes from the order before the build" },
);
export const proofFinding: TypeDef<ProofFinding> = t.struct(
  {
    proof: engineeringText(
      200,
      "Title of the proof check, or of the proof scenario, this finding disputes",
    ),
    order: engineeringText(
      2000,
      "The words of the order (doneWhen, invariants or outOfScope) the proof contradicts, quoted",
    ),
    detail: engineeringText(2000, "How the proof misreads those words"),
  },
  { description: "One proof check or scenario that misreads the order" },
);
export const proofScenario: TypeDef<ProofScenario> = t.struct(
  {
    kind: t.string({
      nonEmpty: true,
      audience: "agent",
      description: "Kind of referenced resource",
    }),
    id: t.string({
      nonEmpty: true,
      audience: "agent",
      description: "Identifier of the proof scenario",
    }),
    title: t.string({
      nonEmpty: true,
      audience: "person",
      description: "One-line title shown as the link label",
    }),
    reply: t.optional(
      engineeringText(
        2000,
        "On a reprove, why this scenario stays as written against the proof finding that disputes it",
      ),
    ),
  },
  { description: "Typed reference to one proof scenario the verifier writes from the order" },
);
const proofScenarios: TypeDef<readonly [ProofScenario, ...ProofScenario[]]> = t.array(
  proofScenario,
  {
    nonEmpty: true,
    audience: "person",
    description: "Typed references to proof scenarios written from the order",
  },
);
const proofChecks: TypeDef<readonly [ProofCheck, ...ProofCheck[]]> = t.array(proofCheck, {
  nonEmpty: true,
  audience: "person",
  description: "Runnable checks written from the order; they fail today and pass once it is met",
});
export const proofAnswer: Contract<"proof-written", AnyTypeDef, unknown, ProofWritten["_tag"]> =
  contract(
    "proof-written",
    t.union(
      {
        Written: { scenarios: proofScenarios, checks: proofChecks },
        ...consultVariants,
      },
      { description: "Proof the verifier writes from the order while the outcome is proving" },
    ),
  );
const realStartCheck: TypeDef<RealStartCheck> = t.struct(
  {
    command: engineeringText(500, "Command run from the real start"),
    result: engineeringText(2000, "What the command printed or proved"),
  },
  {
    audience: "agent",
    description: "The change run from the real start, the way its users start it",
  },
);
function repoIdType(repoIds: readonly string[], description: string): TypeDef<string> {
  const [first, ...rest] = repoIds;
  return first === undefined
    ? agentText(description)
    : t.enum([first, ...rest], { description, audience: "agent" });
}

export function outcomeResultAnswer(
  repoIds: readonly string[],
): Contract<"outcome-build-result", AnyTypeDef, unknown, OutcomeBuildResult["_tag"]> {
  return contract(
    "outcome-build-result",
    t.union(
      {
        CannotBuild: {
          question: engineeringText(
            ENGINEERING_TEXT_MAX,
            "Which stop condition or blocker prevents a result, and what remains unmet?",
          ),
          decisions: someDecisions,
        },
        Built: {
          repo: repoIdType(repoIds, "Configured repository id where the change was built"),
          head,
          prodChangedLines: prodLines,
          totalChangedLines: t.int({
            min: 0,
            audience: "agent",
            description:
              "Total diff lines (additions + deletions) in the PR against its base from git diff --shortstat <base>...HEAD, not just this round",
          }),
          removedLines: t.int({
            min: 0,
            audience: "agent",
            description:
              "Total deleted lines (deletions only) in the PR against its base from git diff --shortstat <base>...HEAD, not just this round",
          }),
          realStartCheck,
          decisions: decisionsField,
        },
        AlreadyMet: {
          repo: repoIdType(repoIds, "Configured repository id whose head already meets the order"),
          head: alreadyMetHead,
          metBy: typedRef,
        },
        ...consultVariants,
      },
      {
        description:
          "Report a built change, an order already met on the default branch, or why work cannot continue",
      },
    ),
  );
}

const leadVariants = {
  Accept: { decisions: decisionsField },
  ReopenDesign: {
    findings: t.array(t.ref<BlockingFinding>("blocking-finding"), {
      nonEmpty: true,
      audience: "person",
      description: "Blocking findings explaining why the design must reopen",
    }),
    decisions: someDecisions,
  },
  Reopen: {
    findings: t.array(t.ref<BlockingFinding>("blocking-finding"), {
      nonEmpty: true,
      audience: "person",
      description: "Blocking findings explaining why the outcome must reopen",
    }),
    recheck: t.enum(["reviewer", "verifier-and-reviewer", "full"], {
      audience: "agent",
      description:
        'Readings to reopen on the next round: "reviewer" for a local fix preserving shape and spec behavior, "verifier-and-reviewer" when verifier reopened or behavior/proofs changed, "full" when architect reopened or boundaries/APIs/contracts changed',
    }),
    decisions: decisionsField,
  },
  Reprove: {
    findings: t.array(proofFinding, {
      nonEmpty: true,
      audience: "person",
      description:
        "Proof checks or scenarios that misread the order, each with the words it contradicts",
    }),
    decisions: decisionsField,
  },
  DisputeBlocker: {
    question: agentText("Disputed finding, reviewed head and evidence this exceeds the order"),
  },
  LoopEscalation: {
    question: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Question for the conversation after hitting the reopen limit",
    ),
  },
  Stop: {
    question: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why the work cannot finish and what is lost, for the chief of staff",
    ),
  },
  Go: {
    decisions: someDecisions,
    budget: t.optional(
      t.struct({
        maxElapsedMinutes: t.int({
          min: 1,
          description: "Tighter elapsed minutes for this delivery",
          audience: "agent",
        }),
        maxCostUsd: t.number({
          min: 0,
          description: "Tighter spend in USD for this delivery",
          audience: "agent",
        }),
        maxReopenRounds: t.int({
          min: 1,
          max: 2,
          description: "Tighter correction allowance for each result",
          audience: "agent",
        }),
      }),
    ),
  },
  Decide: {
    decisions: someDecisions,
  },
  Merge: t.struct(
    { decisions: decisionsField },
    {
      guide: guide`On a GitHub repo, run the merge yourself pinned to the reviewed head SHA (e.g. \`gh pr merge <pr> --repo <repo> --squash --delete-branch --match-head-commit <head>\`) and record Merge; on a non-GitHub repo, land the reviewed commit on the default branch directly and record Merge. telar only observes github.merged where applicable and does not merge PRs automatically. Answer Merge only after the merge command succeeded; if GitHub refuses it, do not answer Merge: answer Reopen from merging with the refusal as a finding.`,
    },
  ),
  ...stackReconcileLeadVariants,
  RetryCi: t.struct(
    {
      after: isoUtcTimestamp({
        description:
          "UTC ISO-8601 timestamp ending in Z captured right before triggering the CI rerun (e.g. from date -u +%Y-%m-%dT%H:%M:%SZ); failed runs completed at or before this timestamp are treated as stale",
      }),
    },
    {
      guide: guide`Capture a UTC ISO-8601 timestamp right before triggering the rerun (e.g. \`date -u +%Y-%m-%dT%H:%M:%SZ\`). On a GitHub repo, rerun the failed workflow on the same head (e.g. \`gh run rerun <run> --failed --repo <repo>\`), then record RetryCi with that timestamp in after so stale failed runs at or before it are ignored while observing the fresh run.`,
    },
  ),
  RetryRelease: { decisions: decisionsField },
  EndAtReleased: {
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why this outcome ends at released without a seen proof",
    ),
    decisions: decisionsField,
  },
  Close: {
    prune: engineeringText(
      ENGINEERING_TEXT_MAX,
      "What was pruned or simplified while closing this outcome",
    ),
  },
  CloseDespiteRegression: {
    measure: agentText("Name of the regressed measure"),
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why closing despite this regression is accepted",
    ),
  },
  RetrySeen: {},
  SplitPart: {
    title: engineeringText(200, "Short title for one split child outcome"),
    doneWhen: engineeringText(ENGINEERING_TEXT_MAX, "Done criteria for this split child outcome"),
    after: t.array(caseRef, {
      audience: "agent",
      description:
        "Prerequisite earlier sibling split-part case ids that must end before this part starts designing (pass [] for independent parts; never pass the parent case id)",
    }),
    decisions: decisionsField,
  },
  SplitDone: {},
  ReplacePart: t.struct(
    {
      replacement: partReplacement,
      decisions: someDecisions,
    },
    {
      guide: guide`While waiting on parts, record in replacement that a withdrawn split part (part) was delivered by another outcome (by). Name the outcome that delivered it, never a chain: parts-done counts the part only once by has closed. The recorded decision carries the pair; cite in evidence any outcome withdrawn along the way.`,
    },
  ),
  AbandonParts: {
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why the split parent is abandoned after parts ended without closing",
    ),
  },
  LeadEscalation: {
    title: agentText("Title for the escalation conversation"),
    doneWhen: agentText("Condition that closes the escalation conversation"),
    area: agentText("Area id owning the escalation conversation"),
    question: agentText("Question the lead escalates to the chief of staff"),
  },
};
export const leadAnswer: Contract<"outcome-lead-answer", AnyTypeDef, unknown, LeadAnswer["_tag"]> =
  contract(
    "outcome-lead-answer",
    t.union(leadVariants, { description: "Lead decision on an outcome" }),
  );

const escalationResolutionVariants = {
  AcceptWithWaiver: {
    waivedFindings: t.array(t.ref<Finding>("finding"), {
      nonEmpty: true,
      audience: "person",
      description: "Blocking reading findings explicitly deferred/waived for this reviewed head",
    }),
    followUp: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Concrete follow-up outcome, split part, or reason no follow-up is needed",
    ),
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why accepting this reviewed result with these deferred findings is safe",
    ),
  },
  GrantExtraReopen: {
    findings: t.array(t.ref<BlockingFinding>("blocking-finding"), {
      nonEmpty: true,
      audience: "person",
      description: "Blocking findings for one final builder fix round",
    }),
    recheck: t.enum(["reviewer", "verifier-and-reviewer", "full"], {
      audience: "agent",
      description: "Readings to run after the extra fix round",
    }),
  },
  GrantExtraDesignReopen: {
    findings: t.array(t.ref<BlockingFinding>("blocking-finding"), {
      nonEmpty: true,
      audience: "person",
      description: "Blocking findings for one final architect redesign round",
    }),
  },
  GrantExtraCiRetry: {
    after: isoUtcTimestamp({
      description: "UTC ISO-8601 timestamp captured right before triggering one final CI rerun",
    }),
  },
  ...stackReconcileEscalationVariants,
  EndEscalation: {
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why this escalated outcome is closed without continuing",
    ),
  },
};
export const escalationResolutionAnswer: Contract<
  "outcome-escalation-resolution",
  AnyTypeDef,
  unknown,
  EscalationResolutionAnswer["_tag"]
> = contract(
  "outcome-escalation-resolution",
  t.union(escalationResolutionVariants, {
    description:
      "User or chief-of-staff resolution for an escalated outcome after reaching a loop bound",
  }),
);

type RegressionClass = "accept-regression" | "decide-as-user";

export type MeasureBetterEntry = {
  readonly repo: string;
  readonly measure: string;
  readonly better: "lower" | "higher";
};

export type RepoDocsPathEntry = {
  readonly repo: string;
  readonly docsPath: string;
};

interface DeliveryExtension {
  readonly minutes: number;
  readonly usd: number;
  readonly rounds: number;
  readonly reason: string;
}
const extension = t.struct({
  minutes: t.int({
    min: 0,
    audience: "person",
    description: "Additional minutes for this delivery",
  }),
  usd: t.number({ min: 0, audience: "person", description: "Additional USD for this delivery" }),
  rounds: t.int({
    min: 0,
    audience: "person",
    description: "Additional correction rounds per result",
  }),
  reason: engineeringText(ENGINEERING_TEXT_MAX, "Why the extra allowance is warranted"),
});
export const extendDelivery: Contract<"delivery-extension", AnyTypeDef, unknown, "ExtendDelivery"> =
  contract("delivery-extension", t.tagged("ExtendDelivery", { extension }));
type BudgetRow = {
  readonly orderKind: "Order" | "OrderPart";
  readonly mode: "observe" | "enforce";
  readonly maxElapsedMinutes: number;
  readonly maxCostUsd: number;
  readonly maxReopenRounds: number;
};
const budgetRows = t.array(
  t.struct({
    orderKind: t.enum(["Order", "OrderPart"]),
    mode: t.enum(["observe", "enforce"]),
    maxElapsedMinutes: t.int({ min: 1 }),
    maxCostUsd: t.number({ min: 0 }),
    maxReopenRounds: t.int({ min: 1, max: 2 }),
  }),
);
export interface OutcomeConfigProjection {
  readonly budgetsByProject: Readonly<Record<string, readonly BudgetRow[]>>;
  readonly defaultMaxReopenRounds: number;
  readonly maxReopenRounds: Readonly<Record<string, number>>;
  readonly seenBy: Readonly<Record<string, "check" | "judgment" | "none">>;
  readonly defaultReaders: Readers;
  readonly readersByProject: Readonly<Record<string, Readers>>;
  readonly defaultArea: string;
  readonly areaByProject: Readonly<Record<string, string>>;
  readonly defaultRegressionClass: RegressionClass;
  readonly regressionClassByProject: Readonly<Record<string, RegressionClass>>;
  readonly measureBetterByProject: Readonly<Record<string, readonly MeasureBetterEntry[]>>;
  readonly docsPathsByProject: Readonly<Record<string, readonly RepoDocsPathEntry[]>>;
  readonly repoIds: readonly string[];
  readonly ciNotApplicableRepos: readonly string[];
  readonly mergeNotApplicableRepos: readonly string[];
  readonly releaseNotApplicableRepos: readonly string[];
  readonly healthNotApplicableRepos: readonly string[];
  readonly githubApiScheme: "http" | "https";
  readonly githubApiAuthority: string;
  readonly installationName: string;
  readonly ciObserve?: CheckObserveDecl;
  readonly mergedObserve?: CheckObserveDecl;
  readonly releaseObserve?: CheckObserveDecl;
  readonly prodSizeObserve?: CheckObserveDecl;
  readonly productionObserve?: CheckObserveDecl;
  readonly healthObserve?: CheckObserveDecl;
}

interface OutcomeFields extends FieldTable, OutcomeStackFields {
  readonly project: FieldRef<"project", string>;
  readonly title: FieldRef<"title", string>;
  readonly doneWhen: FieldRef<"doneWhen", string>;
  readonly subtraction: FieldRef<"subtraction", string>;
  readonly specRef: FieldRef<"specRef", string>;
  readonly approvalTerms: FieldRef<"approvalTerms", string>;
  readonly deliveryExtensions: FieldRef<"deliveryExtensions", readonly DeliveryExtension[]>;
  readonly deliveryBudgets: FieldRef<"deliveryBudgets", readonly BudgetRow[]>;
  readonly after: FieldRef<"after", readonly CaseRef[]>;
  readonly area: FieldRef<"area", string>;
  readonly seenBy: FieldRef<"seenBy", "check" | "judgment" | "none">;
  readonly readers: FieldRef<"readers", Readers>;
  readonly regressionClass: FieldRef<"regressionClass", RegressionClass>;
  readonly measureBetter: FieldRef<"measureBetter", readonly MeasureBetterEntry[]>;
  readonly docsPaths: FieldRef<"docsPaths", readonly RepoDocsPathEntry[]>;
  readonly outcomeTier: FieldRef<"outcomeTier", "root" | "part">;
  readonly readingScope: FieldRef<"readingScope", ReadingScope>;
  readonly grantedRecheck: FieldRef<"grantedRecheck", ReadingScope>;
  readonly ciAfter: FieldRef<"ciAfter", string>;
  readonly releaseAttempt: FieldRef<"releaseAttempt", string>;
  readonly escalatedFrom: FieldRef<"escalatedFrom", EscalationOrigin>;
  readonly waivedRound: FieldRef<"waivedRound", string>;
  readonly waivedReason: FieldRef<"waivedReason", string | undefined>;
  readonly waivedFollowUp: FieldRef<"waivedFollowUp", string | undefined>;
  readonly waivedFindings: FieldRef<"waivedFindings", readonly Finding[] | undefined>;
  readonly waiverUsed: FieldRef<"waiverUsed", string>;
  readonly extraReopenUsed: FieldRef<"extraReopenUsed", string>;
  readonly extraDesignReopenUsed: FieldRef<"extraDesignReopenUsed", string>;
  readonly extraCiRetryUsed: FieldRef<"extraCiRetryUsed", string>;
  readonly summary: FieldRef<"summary", string | undefined>;
  readonly removes: FieldRef<"removes", string | undefined>;
  readonly plan: FieldRef<"plan", readonly [DesignPlanItem, ...DesignPlanItem[]] | undefined>;
  readonly estimatedLines: FieldRef<"estimatedLines", number | undefined>;
  readonly sizeReference: FieldRef<"sizeReference", SizeReference | undefined>;
  readonly changeKind: FieldRef<"changeKind", ChangeKind | undefined>;
  readonly invariants: FieldRef<"invariants", readonly [string, ...string[]] | undefined>;
  readonly outOfScope: FieldRef<"outOfScope", readonly string[] | undefined>;
  readonly repo: FieldRef<"repo", string | undefined>;
  readonly head: FieldRef<"head", Brand<string, "Head"> | undefined>;
  readonly prodChangedLines: FieldRef<"prodChangedLines", number | undefined>;
  readonly totalChangedLines: FieldRef<"totalChangedLines", number | undefined>;
  readonly realStartCheck: FieldRef<"realStartCheck", RealStartCheck | undefined>;
  readonly proofScenarios: FieldRef<"proofScenarios", readonly ProofScenario[]>;
  readonly proofChecks: FieldRef<"proofChecks", readonly ProofCheck[]>;
  readonly proofFindings: FieldRef<"proofFindings", readonly ProofFinding[]>;
  readonly priorFindings: FieldRef<"priorFindings", readonly Finding[]>;
  readonly metBy: FieldRef<"metBy", StdTypedRef | undefined>;
  readonly resultKind: FieldRef<"resultKind", "built" | "already-met">;
  readonly round: FieldRef<"round", string | undefined>;
  readonly reviewRedesign: FieldRef<"reviewRedesign", string>;
  readonly reviewExtended: FieldRef<"reviewExtended", string>;
  readonly interruptedRound: FieldRef<"interruptedRound", string>;
  readonly interruptedHead: FieldRef<"interruptedHead", string | undefined>;
  readonly interruptedReader: FieldRef<"interruptedReader", string | undefined>;
  readonly seenAttempt: FieldRef<"seenAttempt", string | undefined>;
  readonly endAtReleasedReason: FieldRef<"endAtReleasedReason", string | undefined>;
  readonly prune: FieldRef<"prune", string | undefined>;
  readonly regressionMeasure: FieldRef<"regressionMeasure", string | undefined>;
  readonly regressionReason: FieldRef<"regressionReason", string | undefined>;
  readonly abandonedReason: FieldRef<"abandonedReason", string | undefined>;
  readonly decisions: FieldRef<"decisions", readonly DecisionRecord[]>;
  readonly partReplacements: FieldRef<"partReplacements", readonly PartReplacement[]>;
  readonly consultAsk: FieldRef<"consultAsk", string>;
  readonly consultFrom: FieldRef<"consultFrom", "building" | "proving" | undefined>;
  readonly consultResolution: FieldRef<"consultResolution", string | undefined>;
}

const reviewRoundFields = {
  round: engine(t.optional(text)),
  reviewRedesign: engine(text, { default: "none" }),
  reviewExtended: engine(text, { default: "none" }),
  interruptedRound: engine(text, { default: "none" }),
  interruptedHead: engine(t.optional(text)),
  interruptedReader: engine(t.optional(t.enum(["architect", "verifier", "reviewer"]))),
  readingScope: engine(t.enum(["full", "verifier-and-reviewer", "reviewer"]), { default: "full" }),
  grantedRecheck: engine(t.enum(["full", "verifier-and-reviewer", "reviewer"]), {
    default: "full",
  }),
};

const ESCALATED_FROM_VALUES = [
  "none",
  "shaped",
  "building",
  "result-sizing",
  "size-refused",
  "reading",
  "ci-failed",
  "merging",
  "merge-requested",
  "stack-ci-failed",
  "main-failed",
  "release-waiting",
  "release-blocked",
] as const;

export function outcomeFields(projection: OutcomeConfigProjection): OutcomeFields {
  return fields({
    project: text,
    title: text,
    doneWhen: text,
    subtraction: engineeringText(),
    specRef: engine(t.string(), { default: "", allowFromParentEffect: true }),
    approvalTerms: engine(t.string(), { default: "", allowFromParentEffect: true }),
    deliveryExtensions: engine(t.array(extension), { default: [] }),
    deliveryBudgets: engine.byField(budgetRows, {
      field: "project",
      values: projection.budgetsByProject,
      default: [],
    }),
    after: engine(t.array(caseRef), { default: [], allowFromParentEffect: true }),
    area: engine.byField(text, {
      field: "project",
      values: projection.areaByProject,
      default: projection.defaultArea,
    }),
    seenBy: engine.byField(t.enum(["check", "judgment", "none"]), {
      field: "project",
      values: projection.seenBy,
      default: "none",
    }),
    readers: engine.byField(t.enum(["reviewer", "full"]), {
      field: "project",
      values: projection.readersByProject,
      default: projection.defaultReaders,
    }),
    regressionClass: engine.byField(t.enum(["accept-regression", "decide-as-user"]), {
      field: "project",
      values: projection.regressionClassByProject,
      default: projection.defaultRegressionClass,
    }),
    measureBetter: engine.byField(
      t.array(t.struct({ repo: text, measure: text, better: t.enum(["lower", "higher"]) })),
      { field: "project", values: projection.measureBetterByProject, default: [] },
    ),
    docsPaths: engine.byField(t.array(t.struct({ repo: text, docsPath: text })), {
      field: "project",
      values: projection.docsPathsByProject,
      default: [],
    }),
    outcomeTier: engine(t.enum(["root", "part"]), {
      default: "root",
      allowFromParentEffect: true,
    }),
    ...reviewRoundFields,
    ciAfter: engine(t.string(), { default: "" }),
    releaseAttempt: engine(t.string(), { default: "" }),
    escalatedFrom: engine(t.enum(ESCALATED_FROM_VALUES), { default: "none" }),
    waivedRound: engine(t.string(), { default: "none" }),
    waivedReason: engine(t.optional(engineeringText())),
    waivedFollowUp: engine(t.optional(engineeringText())),
    waivedFindings: engine(t.optional(t.array(t.ref<Finding>("finding")))),
    waiverUsed: engine(t.string(), { default: "none" }),
    extraReopenUsed: engine(t.string(), { default: "none" }),
    extraDesignReopenUsed: engine(t.string(), { default: "none" }),
    extraCiRetryUsed: engine(t.string(), { default: "none" }),
    summary: engine(t.optional(design.summary)),
    removes: engine(t.optional(design.removes)),
    plan: engine(t.optional(design.plan)),
    estimatedLines: engine(t.optional(design.estimatedLines)),
    sizeReference: engine(t.optional(design.sizeReference)),
    changeKind: engine(t.optional(design.changeKind)),
    invariants: engine(t.optional(design.invariants)),
    outOfScope: engine(t.optional(design.outOfScope)),
    repo: engine(t.optional(text)),
    head: engine(t.optional(head)),
    prodChangedLines: engine(t.optional(prodLines)),
    totalChangedLines: engine(t.optional(lines)),
    realStartCheck: engine(t.optional(realStartCheck)),
    proofScenarios: engine(t.array(proofScenario), { default: [] }),
    proofChecks: engine(t.array(proofCheck), { default: [] }),
    proofFindings: engine(t.array(proofFinding), { default: [] }),
    priorFindings: engine(t.array(t.ref<Finding>("finding")), { default: [] }),
    metBy: engine(t.optional(typedRef)),
    resultKind: engine(t.enum(["built", "already-met"]), { default: "built" }),
    seenAttempt: engine(t.optional(text)),
    endAtReleasedReason: engine(t.optional(engineeringText())),
    prune: engine(t.optional(engineeringText())),
    regressionMeasure: engine(t.optional(text)),
    regressionReason: engine(t.optional(engineeringText())),
    abandonedReason: engine(t.optional(engineeringText())),
    decisions: engine(t.array(decisionRecord), { default: [], allowFromParentEffect: false }),
    partReplacements: engine(t.array(partReplacement), { default: [] }),
    ...consultFields,
    consultFrom: engine(t.optional(t.enum(["building", "proving"]))),
    ...outcomeStackFieldDecls,
  });
}

export { outcomeChecks, type OutcomeChecks };

function projectBudgets(config: AdmittedGuildConfig): OutcomeConfigProjection["budgetsByProject"] {
  const budgetsByProject: Record<string, BudgetRow[]> = {};
  for (const project of config.projects) {
    const delivery = project.data.delivery;
    if (delivery !== undefined) {
      budgetsByProject[project.data.id] = (["Order", "OrderPart"] as const).map((orderKind) => ({
        orderKind,
        mode: delivery.mode,
        ...(delivery.rules?.find((r) => r.when.orderKind === orderKind)?.budget ?? delivery.base),
      }));
    }
  }
  return Object.freeze(budgetsByProject);
}

function repoDocs(project: AdmittedGuildConfig["projects"][number]) {
  return project.repos.flatMap(({ data }) =>
    data.docsPath === undefined ? [] : [{ repo: data.id, docsPath: data.docsPath }],
  );
}

export function projectOutcomeConfig(
  config: AdmittedGuildConfig,
  observers?: GuildObservers,
  runtime?: {
    readonly scheme?: "http" | "https";
    readonly authority?: string;
    readonly installationName?: string;
  },
): OutcomeConfigProjection {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError(
      "projectOutcomeConfig requires an AdmittedGuildConfig from admitGuildConfig",
    );
  }
  const maxReopenRounds: Record<string, number> = {};
  const seenBy: Record<string, SeenPath> = {};
  const readersByProject: Record<string, Readers> = {};
  const areaByProject: Record<string, string> = {};
  const regressionClassByProject: Record<string, RegressionClass> = {};
  const measureBetterByProject: Record<string, readonly MeasureBetterEntry[]> = {};
  const docsPathsByProject: Record<string, readonly RepoDocsPathEntry[]> = {};
  const repoIds = new Set<string>();
  const ciNotApplicableRepos: string[] = [];
  const mergeNotApplicableRepos: string[] = [];
  const releaseNotApplicableRepos: string[] = [];
  const healthNotApplicableRepos: string[] = [];
  for (const project of config.projects) {
    const settings = resolveSettings(config, {
      areaId: project.data.area,
      projectId: project.data.id,
    });
    maxReopenRounds[project.data.id] = settings.maxReopenRounds.value;
    seenBy[project.data.id] = seenPath(project);
    readersByProject[project.data.id] = settings.readers.value;
    areaByProject[project.data.id] = project.data.area;
    measureBetterByProject[project.data.id] = project.repos.flatMap((repo) =>
      repo.data.measures.map((m) => ({ repo: repo.data.id, measure: m.id, better: m.better })),
    );
    docsPathsByProject[project.data.id] = repoDocs(project);
    regressionClassByProject[project.data.id] = settings.allowNoRegressionOverride.value
      ? "accept-regression"
      : "decide-as-user";
    for (const repo of project.repos) {
      repoIds.add(repo.data.id);
      if (repo.data.ci["_tag"] !== "Checks" && !ciNotApplicableRepos.includes(repo.data.id)) {
        ciNotApplicableRepos.push(repo.data.id);
      }
      if (
        classifyRepoRemote(repo.data.remote)["_tag"] === "NonGitHub" &&
        !mergeNotApplicableRepos.includes(repo.data.id)
      ) {
        mergeNotApplicableRepos.push(repo.data.id);
      }
      if (
        (classifyRepoRemote(repo.data.remote)["_tag"] === "NonGitHub" ||
          repo.data.releases === false) &&
        !releaseNotApplicableRepos.includes(repo.data.id)
      ) {
        releaseNotApplicableRepos.push(repo.data.id);
      }
      if (
        repo.data.measureCommand === undefined &&
        !healthNotApplicableRepos.includes(repo.data.id)
      ) {
        healthNotApplicableRepos.push(repo.data.id);
      }
    }
  }
  const resolvedObservers = observers ?? guildObservers(config);
  return Object.freeze({
    defaultMaxReopenRounds: config.data.defaults.maxReopenRounds,
    maxReopenRounds: Object.freeze(maxReopenRounds),
    seenBy: Object.freeze(seenBy),
    defaultReaders: config.data.defaults.readers,
    readersByProject: Object.freeze(readersByProject),
    defaultArea: config.data.areas[0]?.id ?? "default",
    budgetsByProject: projectBudgets(config),
    areaByProject: Object.freeze(areaByProject),
    defaultRegressionClass: config.data.defaults.allowNoRegressionOverride
      ? "accept-regression"
      : "decide-as-user",
    regressionClassByProject: Object.freeze(regressionClassByProject),
    measureBetterByProject: Object.freeze(measureBetterByProject),
    docsPathsByProject: Object.freeze(docsPathsByProject),
    repoIds: Object.freeze([...repoIds].toSorted()),
    ciNotApplicableRepos: Object.freeze([...ciNotApplicableRepos].toSorted()),
    mergeNotApplicableRepos: Object.freeze([...mergeNotApplicableRepos].toSorted()),
    releaseNotApplicableRepos: Object.freeze([...releaseNotApplicableRepos].toSorted()),
    healthNotApplicableRepos: Object.freeze([...healthNotApplicableRepos].toSorted()),
    githubApiScheme: runtime?.scheme ?? "https",
    githubApiAuthority: runtime?.authority ?? "api.github.com",
    installationName: runtime?.installationName ?? "guild",
    ...(resolvedObservers.ciObserve !== undefined
      ? { ciObserve: resolvedObservers.ciObserve }
      : {}),
    ...(resolvedObservers.mergedObserve !== undefined
      ? { mergedObserve: resolvedObservers.mergedObserve }
      : {}),
    ...(resolvedObservers.releaseObserve !== undefined
      ? { releaseObserve: resolvedObservers.releaseObserve }
      : {}),
    ...(resolvedObservers.prodSizeObserve !== undefined
      ? { prodSizeObserve: resolvedObservers.prodSizeObserve }
      : {}),
    ...(resolvedObservers.productionObserve !== undefined
      ? { productionObserve: resolvedObservers.productionObserve }
      : {}),
    ...(resolvedObservers.healthObserve !== undefined
      ? { healthObserve: resolvedObservers.healthObserve }
      : {}),
  });
}
