import {
  check,
  contract,
  engine,
  fields,
  guide,
  t,
  type AnyTypeDef,
  type Brand,
  type Check,
  type CheckObserveDecl,
  type Contract,
  type FieldRef,
  type FieldTable,
  type StructContract,
  type TypeDef,
} from "telar/spec";
import { ENGINEERING_TEXT_MAX, engineeringText, typedRef, type StdTypedRef } from "telar/std";
import {
  isAdmittedGuildConfig,
  resolveSettings,
  seenPath,
  type AdmittedGuildConfig,
  type SeenPath,
} from "../../config/index.ts";
import { repoOwnerAndName } from "./grants.ts";
import type {
  DesignPlanItem,
  Finding,
  LeadAnswer,
  OutcomeBuildResult,
  RecordedDecision,
} from "../../messages/index.ts";

const text = t.string({ nonEmpty: true });
const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });
export const head: TypeDef<Brand<string, "Head">> = t.string({
  nonEmpty: true,
  brand: "Head",
  audience: "agent",
  description: "Commit id of the outcome result",
});
const lines = t.int({
  min: 0,
  audience: "agent",
  description: "Non-negative count of changed lines",
});
const designPlanItem = t.struct(
  {
    title: engineeringText(200, "Short title for one planned PR or slice"),
    estLines: lines,
  },
  { description: "One planned slice in an outcome design" },
);
export const designPlan: TypeDef<readonly [DesignPlanItem, ...DesignPlanItem[]]> = t.array(
  designPlanItem,
  {
    nonEmpty: true,
    audience: "person",
    description: "Ordered plan of slices and line estimates for this design",
  },
);

type DesignFields = {
  readonly summary: TypeDef<string>;
  readonly removes: TypeDef<string>;
  readonly plan: TypeDef<readonly [DesignPlanItem, ...DesignPlanItem[]]>;
  readonly estimatedLines: TypeDef<number>;
  readonly changesShape: TypeDef<boolean>;
};

const design: DesignFields = {
  summary: engineeringText(4000, "What the change builds and how it fits the codebase"),
  removes: engineeringText(ENGINEERING_TEXT_MAX, "What this design removes or simplifies"),
  plan: designPlan,
  estimatedLines: lines,
  changesShape: t.boolean({
    audience: "person",
    description: "Whether the design adds or changes a boundary, state or contract",
  }),
};

export const designAnswer: StructContract<"outcome-design", typeof design> = contract(
  "outcome-design",
  design,
  { description: "Builder design for an outcome" },
);
const resultVariants = {
  Built: {
    repo: agentText("Repository id where the change was built"),
    head,
    changedLines: lines,
    removedLines: lines,
  },
  AlreadyMet: {
    repo: agentText("Repository id whose head already meets the order"),
    head,
    metBy: typedRef,
  },
};
export const resultAnswer: Contract<
  "outcome-build-result",
  AnyTypeDef,
  unknown,
  OutcomeBuildResult["_tag"]
> = contract(
  "outcome-build-result",
  t.union(resultVariants, {
    description: "Builder result: a built commit head, or the head where the order is already met",
  }),
);

const leadVariants = {
  Accept: {},
  Reopen: {
    findings: t.array(t.ref<Finding>("finding"), {
      nonEmpty: true,
      audience: "person",
      description: "Blocking findings explaining why the outcome must reopen",
    }),
  },
  LoopEscalation: {
    question: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Question for the conversation after hitting the reopen limit",
    ),
  },
  Go: {},
  Merge: {},
  EndAtReleased: {
    reason: engineeringText(
      ENGINEERING_TEXT_MAX,
      "Why this outcome ends at released without a seen proof",
    ),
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
  },
  SplitDone: {},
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

type RegressionClass = "accept-regression" | "decide-as-user";

export interface OutcomeConfigProjection {
  readonly defaultMaxReopenRounds: number;
  readonly maxReopenRounds: Readonly<Record<string, number>>;
  readonly seenBy: Readonly<Record<string, "check" | "judgment" | "none">>;
  readonly defaultArea: string;
  readonly areaByProject: Readonly<Record<string, string>>;
  readonly defaultRegressionClass: RegressionClass;
  readonly regressionClassByProject: Readonly<Record<string, RegressionClass>>;
  readonly ciNotApplicableRepos: readonly string[];
  readonly ciObserve?: CheckObserveDecl;
  readonly productionObserve?: CheckObserveDecl;
  readonly productionLogObserve?: CheckObserveDecl;
  readonly productionLogProjects: readonly string[];
  readonly healthObserve?: CheckObserveDecl;
}

interface OutcomeFields extends FieldTable {
  readonly project: FieldRef<"project", string>;
  readonly title: FieldRef<"title", string>;
  readonly doneWhen: FieldRef<"doneWhen", string>;
  readonly subtraction: FieldRef<"subtraction", string>;
  readonly governingDecisions: FieldRef<"governingDecisions", readonly RecordedDecision[]>;
  readonly area: FieldRef<"area", string>;
  readonly seenBy: FieldRef<"seenBy", "check" | "judgment" | "none">;
  readonly regressionClass: FieldRef<"regressionClass", RegressionClass>;
  readonly sizeLimit: FieldRef<"sizeLimit", number>;
  readonly summary: FieldRef<"summary", string | undefined>;
  readonly removes: FieldRef<"removes", string | undefined>;
  readonly plan: FieldRef<"plan", readonly [DesignPlanItem, ...DesignPlanItem[]] | undefined>;
  readonly estimatedLines: FieldRef<"estimatedLines", number | undefined>;
  readonly changesShape: FieldRef<"changesShape", boolean | undefined>;
  readonly repo: FieldRef<"repo", string | undefined>;
  readonly head: FieldRef<"head", Brand<string, "Head"> | undefined>;
  readonly changedLines: FieldRef<"changedLines", number | undefined>;
  readonly metBy: FieldRef<"metBy", StdTypedRef | undefined>;
  readonly round: FieldRef<"round", string | undefined>;
  readonly seenAttempt: FieldRef<"seenAttempt", string | undefined>;
  readonly endAtReleasedReason: FieldRef<"endAtReleasedReason", string | undefined>;
  readonly prune: FieldRef<"prune", string | undefined>;
  readonly regressionMeasure: FieldRef<"regressionMeasure", string | undefined>;
  readonly regressionReason: FieldRef<"regressionReason", string | undefined>;
  readonly abandonedReason: FieldRef<"abandonedReason", string | undefined>;
}

export function outcomeFields(projection: OutcomeConfigProjection): OutcomeFields {
  return fields({
    project: text,
    title: text,
    doneWhen: text,
    subtraction: engineeringText(),
    governingDecisions: engine(t.array(t.ref<RecordedDecision>("recorded-decision")), {
      default: [],
      allowFromParentEffect: true,
    }),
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
    regressionClass: engine.byField(t.enum(["accept-regression", "decide-as-user"]), {
      field: "project",
      values: projection.regressionClassByProject,
      default: projection.defaultRegressionClass,
    }),
    sizeLimit: engine(lines, { default: 1000 }),
    summary: engine(t.optional(design.summary)),
    removes: engine(t.optional(design.removes)),
    plan: engine(t.optional(design.plan)),
    estimatedLines: engine(t.optional(design.estimatedLines)),
    changesShape: engine(t.optional(design.changesShape)),
    repo: engine(t.optional(text)),
    head: engine(t.optional(head)),
    changedLines: engine(t.optional(lines)),
    metBy: engine(t.optional(typedRef)),
    round: engine(t.optional(text)),
    seenAttempt: engine(t.optional(text)),
    endAtReleasedReason: engine(t.optional(engineeringText())),
    prune: engine(t.optional(engineeringText())),
    regressionMeasure: engine(t.optional(text)),
    regressionReason: engine(t.optional(engineeringText())),
    abandonedReason: engine(t.optional(engineeringText())),
  });
}

type HeadCheck<Key extends string> = StructContract<
  string,
  { readonly [K in Key | "head"]: TypeDef<string> }
>;
const repoHead = contract("repo-head-check", { repo: text, head: text });
const projectHead = contract("project-head-check", { project: text, head: text });
export const ciGreen: Check<"ci.green", HeadCheck<"repo">> = check("ci.green", {
  input: repoHead,
});
export const productionSeen: Check<"production.seen", HeadCheck<"project">> = check(
  "production.seen",
  { input: projectHead },
);
export const noRegression: Check<"health.no-regression", HeadCheck<"repo">> = check(
  "health.no-regression",
  { input: repoHead },
);

export interface OutcomeChecks {
  readonly ciGreen: Check<"ci.green", HeadCheck<"repo">>;
  readonly productionSeen: Check<"production.seen", HeadCheck<"project">>;
  readonly productionSeenLog?: Check<"production.seen-log", HeadCheck<"project">>;
  readonly noRegression: Check<"health.no-regression", HeadCheck<"repo">>;
}

export function outcomeChecks(projection: OutcomeConfigProjection): OutcomeChecks {
  const ci =
    projection.ciObserve !== undefined
      ? check("ci.green", {
          input: repoHead,
          observe: projection.ciObserve,
          guide: guide`Wait for all required CI checks to pass on ${repoHead.fields.repo} at ${repoHead.fields.head} before merging.`,
        })
      : ciGreen;
  const prod =
    projection.productionObserve !== undefined
      ? check("production.seen", { input: projectHead, observe: projection.productionObserve })
      : productionSeen;
  const prodLog =
    projection.productionLogObserve !== undefined
      ? check("production.seen-log", {
          input: projectHead,
          observe: projection.productionLogObserve,
        })
      : undefined;
  const health =
    projection.healthObserve !== undefined
      ? check("health.no-regression", { input: repoHead, observe: projection.healthObserve })
      : noRegression;
  return Object.freeze({
    ciGreen: ci,
    productionSeen: prod,
    ...(prodLog !== undefined ? { productionSeenLog: prodLog } : {}),
    noRegression: health,
  });
}

export function projectOutcomeConfig(config: AdmittedGuildConfig): OutcomeConfigProjection {
  if (!isAdmittedGuildConfig(config)) {
    throw new TypeError(
      "projectOutcomeConfig requires an AdmittedGuildConfig from admitGuildConfig",
    );
  }
  const maxReopenRounds: Record<string, number> = {};
  const seenBy: Record<string, SeenPath> = {};
  const areaByProject: Record<string, string> = {};
  const regressionClassByProject: Record<string, RegressionClass> = {};
  const ciByRepo: Record<
    string,
    { readonly owner: string; readonly name: string; readonly required: readonly string[] }
  > = {};
  const ciNotApplicableRepos: string[] = [];
  const endpointByProject: Record<
    string,
    { readonly url: string; readonly expectStatus: number; readonly versionField?: string }
  > = {};
  const logQueryByProject: Record<
    string,
    { readonly executable: string; readonly args: readonly string[] }
  > = {};
  const healthByRepo: Record<
    string,
    { readonly executable: string; readonly args: readonly string[] }
  > = {};
  for (const project of config.projects) {
    const settings = resolveSettings(config, {
      areaId: project.data.area,
      projectId: project.data.id,
    });
    maxReopenRounds[project.data.id] = settings.maxReopenRounds.value;
    seenBy[project.data.id] = seenPath(project);
    areaByProject[project.data.id] = project.data.area;
    regressionClassByProject[project.data.id] = settings.allowNoRegressionOverride.value
      ? "accept-regression"
      : "decide-as-user";
    if (project.data.productionReady) {
      for (const repo of project.repos) {
        const pc = repo.data.productionCheck;
        if (pc["_tag"] === "Endpoint") {
          endpointByProject[project.data.id] = Object.freeze({
            url: pc.url,
            expectStatus: pc.expectStatus,
            ...(pc.versionField !== undefined ? { versionField: pc.versionField } : {}),
          });
          break;
        }
        if (pc["_tag"] === "LogQuery") {
          const [executable, ...args] = pc.command;
          logQueryByProject[project.data.id] = Object.freeze({
            executable,
            args: Object.freeze(args),
          });
          break;
        }
      }
    }
    for (const repo of project.repos) {
      if (repo.data.ci["_tag"] === "Checks") {
        const parsed = repoOwnerAndName(repo.data.remote);
        if (parsed !== undefined) {
          ciByRepo[repo.data.id] = Object.freeze({
            owner: parsed.owner,
            name: parsed.name,
            required: Object.freeze([...repo.data.ci.requiredChecks]),
          });
        }
      } else if (!ciNotApplicableRepos.includes(repo.data.id)) {
        ciNotApplicableRepos.push(repo.data.id);
      }
      if (repo.data.measureCommand !== undefined) {
        const [executable, ...args] = repo.data.measureCommand;
        healthByRepo[repo.data.id] = Object.freeze({
          executable,
          args: Object.freeze(args),
        });
      }
    }
  }
  const ciObserve: CheckObserveDecl | undefined =
    Object.keys(ciByRepo).length > 0
      ? Object.freeze({
          observer: "telar.std/observe/github-checks/1",
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            head: Object.freeze({ $check: "head" }),
            byRepo: Object.freeze(ciByRepo),
          }),
        })
      : undefined;
  const hasEndpoints = Object.keys(endpointByProject).length > 0;
  const hasLogs = Object.keys(logQueryByProject).length > 0;
  let productionObserve: CheckObserveDecl | undefined;
  let productionLogObserve: CheckObserveDecl | undefined;
  let productionLogProjects: readonly string[] = [];
  if (hasEndpoints && !hasLogs) {
    productionObserve = Object.freeze({
      observer: "telar.std/observe/http-status/1",
      params: Object.freeze({
        project: Object.freeze({ $check: "project" }),
        head: Object.freeze({ $check: "head" }),
        byProject: Object.freeze(endpointByProject),
      }),
    });
  } else if (!hasEndpoints && hasLogs) {
    productionObserve = Object.freeze({
      observer: "telar.std/observe/command/1",
      params: Object.freeze({
        project: Object.freeze({ $check: "project" }),
        byProject: Object.freeze(logQueryByProject),
      }),
    });
  } else if (hasEndpoints && hasLogs) {
    productionObserve = Object.freeze({
      observer: "telar.std/observe/http-status/1",
      params: Object.freeze({
        project: Object.freeze({ $check: "project" }),
        head: Object.freeze({ $check: "head" }),
        byProject: Object.freeze(endpointByProject),
      }),
    });
    productionLogObserve = Object.freeze({
      observer: "telar.std/observe/command/1",
      params: Object.freeze({
        project: Object.freeze({ $check: "project" }),
        byProject: Object.freeze(logQueryByProject),
      }),
    });
    productionLogProjects = Object.freeze(Object.keys(logQueryByProject).toSorted());
  }
  const healthObserve: CheckObserveDecl | undefined =
    Object.keys(healthByRepo).length > 0
      ? Object.freeze({
          observer: "telar.std/observe/command/1",
          params: Object.freeze({
            repo: Object.freeze({ $check: "repo" }),
            byRepo: Object.freeze(healthByRepo),
          }),
        })
      : undefined;
  return Object.freeze({
    defaultMaxReopenRounds: config.data.defaults.maxReopenRounds,
    maxReopenRounds: Object.freeze(maxReopenRounds),
    seenBy: Object.freeze(seenBy),
    defaultArea: config.data.areas[0]?.id ?? "default",
    areaByProject: Object.freeze(areaByProject),
    defaultRegressionClass: config.data.defaults.allowNoRegressionOverride
      ? "accept-regression"
      : "decide-as-user",
    regressionClassByProject: Object.freeze(regressionClassByProject),
    ciNotApplicableRepos: Object.freeze([...ciNotApplicableRepos].toSorted()),
    ...(ciObserve !== undefined ? { ciObserve } : {}),
    ...(productionObserve !== undefined ? { productionObserve } : {}),
    ...(productionLogObserve !== undefined ? { productionLogObserve } : {}),
    productionLogProjects,
    ...(healthObserve !== undefined ? { healthObserve } : {}),
  });
}
