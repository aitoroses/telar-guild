import {
  answer,
  anyChildEndedIn,
  anyOf,
  append,
  authorize,
  bound,
  casesEnded,
  caseRef,
  cause,
  childrenEnded,
  contract,
  currentCase,
  engine,
  field,
  fields,
  fromAnswer,
  guide,
  openChild,
  protocol,
  protocolRef,
  set,
  step,
  t,
  type AnyProtocol,
  type AnyStep,
  type ArgInput,
  type Effect,
  type FieldRef,
  type Need,
} from "telar/spec";
import { typedRef } from "telar/std";
import type { ImprovementPolicy } from "../../config/index.ts";
import { someDecisions } from "./decisions.ts";
import { approveImprovement, chiefOfStaff, gardener, lead, retroRole, topic } from "./roles.ts";
import { outcomeCompare } from "./sizing.ts";
import { investigationSource } from "./investigation-source.ts";
import type { Turn } from "./turns.ts";

type Investigation = "retro" | "garden";
export type InvestigationPolicy = ImprovementPolicy & { readonly repos: readonly string[] };
const text = t.string({ nonEmpty: true });
const reason = text;
const approvalReason = t.string({
  nonEmpty: true,
  audience: "agent",
  description:
    "Why, how to obtain any special evidence within scope, all delivery limits and stop conditions.",
});
const evidence = t.array(typedRef, {
  nonEmpty: true,
  audience: "agent",
  description: "Visible references to concrete observations, never raw logs or private paths",
});
const after = t.array(caseRef, {
  nonEmpty: true,
  audience: "agent",
  description: "Revisit when all these cases end",
});
const compare = outcomeCompare.string;
const eq = (left: FieldRef<string, string>, right: string) => compare({ left, op: "eq", right });
function oneOf(left: FieldRef<string, string>, choices: readonly string[]): Need {
  const [first, second, ...rest] = choices.map((v) => eq(left, v));
  if (!first) throw new Error("Expected at least one choice");
  return second ? anyOf(first, second, ...rest) : first;
}
const follow = protocolRef("improvement");
const outcome = protocolRef("outcome");
const conversation = protocolRef("conversation");
const proposalFields = {
  key: text,
  target: text,
  title: text,
  change: text,
  doneWhen: text,
  subtraction: text,
  risk: t.enum(["hygiene", "structural", "protected"]),
  evidence,
  baseline: text,
  signal: text,
  criterion: text,
};
const report = t.struct({
  basis: t.enum(["interview", "records", "partial"]),
  environment: text,
  assignment: text,
  project: text,
  evidence,
});
const sample = { improvement: caseRef, sample: caseRef, observation: text, evidence };
const reading = t.struct({
  grade: t.enum(["match", "miss", "unknown"]),
  reason: text,
  elapsedMs: t.optional(t.int({ min: 0 })),
  usd: t.optional(t.number({ min: 0 })),
});
const trial = {
  key: text,
  revision: text,
  task: text,
  change: text,
  expected: text,
  baseline: reading,
  candidate: reading,
  evidence,
};
const interviewNote = { question: text, recollection: text, verification: text, evidence };
const kept = ["key", "title", "doneWhen", "subtraction", "risk", "fact"] as const;
const approvalGuide = guide`Check the contract. Is each required proof necessary and feasible? Decline conflicts and cite the limit. Before approval, check the cheapest way to establish each claim. Preserve required checks. Avoid imposing an unverified setup.`;
const approve = { reason: approvalReason, decisions: someDecisions };
const revisit = { reason, after };
const decision = contract(
  "improvement-triage",
  t.union({
    Accept: approve,
    AcceptHygiene: { reason: approvalReason },
    Decline: {
      reason: t.string({
        nonEmpty: true,
        audience: "agent",
        description:
          "Why. After the last decline, check improvements for review. Close the resolved ritual with CloseRequest in this turn. Preserve open user decisions.",
      }),
    },
    Defer: revisit,
  }),
);
function distinctKeys(count: number): Need[] {
  return Array.from({ length: count }, (_, i) =>
    Array.from({ length: i }, (_prior, j) =>
      compare({ left: numbered(i + 1, "key"), op: "ne", right: numbered(j + 1, "key") }),
    ),
  ).flat();
}
const disposition = t.struct({ proposal: text, disposition: text, reason: text, fact: text });
const conclusion = contract(
  "investigation-conclusion",
  t.union({
    Report: {
      conclusion: t.string({
        nonEmpty: true,
        audience: "agent",
        description: "Answer the request with evidence, limitations and recorded cost",
      }),
    },
  }),
);
const numbered = (n: number, name: (typeof kept)[number]) => field<string>(name + n);

function investigationModel(kind: Investigation, all: readonly InvestigationPolicy[]) {
  const policies = all.filter((p) => p[kind]);
  const max = Math.max(...policies.map((p) => p[kind]?.maxProposals ?? 0));
  const analyst = kind === "garden" ? gardener : retroRole;
  const start = kind === "garden" ? "gardening" : "analyzing";
  const schema =
    kind === "garden"
      ? { ...proposalFields, layerShift: text, empiricalEvidence: text }
      : { ...proposalFields, category: text };
  const finish =
    kind === "retro" ? { summary: text, report: t.optional(report) } : { summary: text };
  const propose = contract(
    kind + "-finding",
    t.union({
      Propose: schema,
      Trial: trial,
      Clean: finish,
      Blocked: { summary: text },
      Submit: finish,
      ...(kind === "retro" ? { Observe: sample } : {}),
      ...(kind === "retro" && policies.some((p) => p.retro?.interviews)
        ? { InterviewNote: interviewNote }
        : {}),
    }),
  );
  const slots = Object.fromEntries(
    Array.from({ length: max }, (_, i) =>
      kept.map(
        (name) =>
          [name + (i + 1), engine(t.optional(text), { allowFromParentEffect: false })] as const,
      ),
    ).flat(),
  );
  const data = fields({
    ...slots,
    project: text,
    area: text,
    repo: t.optional(text),
    mode: text,
    targetOutcome: t.string(),
    ...(kind === "retro"
      ? {
          targetWork: t.optional(text),
          observations: engine(t.array(t.struct({ ...sample, fact: text })), {
            default: [],
            allowFromParentEffect: false,
          }),
          interviews: engine.byField(t.boolean(), {
            field: "project",
            values: Object.fromEntries(
              policies.map((p) => [p.project, p.retro?.interviews === true]),
            ),
            default: false,
          }),
        }
      : {}),
    prompt: t.string(),
    directed: engine(t.boolean(), { default: false, allowFromParentEffect: true }),
    ...(kind === "garden" ? { source: t.optional(investigationSource) } : {}),
    trials: engine(t.array(t.struct({ ...trial, fact: text })), {
      default: [],
      allowFromParentEffect: false,
    }),
    proposals: engine(t.array(t.struct({ ...schema, fact: text })), {
      default: [],
      allowFromParentEffect: false,
    }),
    decisions: engine(t.array(disposition), { default: [], allowFromParentEffect: false }),
    summary: engine(t.optional(text), { allowFromParentEffect: false }),
    conclusion: engine(t.optional(text), { allowFromParentEffect: false }),
  });
  const valid: Need[] = [
    oneOf(
      data.project,
      policies.map((p) => p.project),
    ),
  ];
  for (const p of policies) {
    const other = compare({ left: data.project, op: "ne", right: p.project });
    valid.push(anyOf(other, eq(data.area, p.area)));
    if (kind === "garden") valid.push(anyOf(other, oneOf(field<string>("repo"), p.repos)));
  }
  const tiered = policies.filter((p) => p.approval === "tiered").map((p) => p.project);
  return { kind, valid, policies, tiered, max, analyst, start, data, propose, schema };
}
type InvestigationModel = ReturnType<typeof investigationModel>;
function triageSteps({ kind, data, tiered }: InvestigationModel, n: number) {
  const steps: AnyStep[] = [];
  const review = "triaging-" + n;
  const next = n === 1 ? "closed" : "triaging-" + (n - 1);
  const fact = numbered(n, "fact");
  for (const tag of ["Accept", "AcceptHygiene", "Decline", "Defer"] as const) {
    if (tag === "AcceptHygiene" && !tiered.length) continue;
    const needs: Need[] = [answer(chiefOfStaff, decision, [tag])];
    if (tag === "Accept") needs.push(authorize(approveImprovement));
    if (tag === "AcceptHygiene") {
      needs.push(oneOf(data.project, tiered), eq(numbered(n, "risk"), "hygiene"));
      if (kind === "garden") needs.push(eq(data.mode, "weeds"));
    }
    const effects: Effect[] = [
      append(data.decisions, {
        proposal: fact,
        disposition: tag === "AcceptHygiene" ? "Accept" : tag,
        reason: fromAnswer("reason"),
        fact: cause.fact,
      }),
    ];
    if (tag !== "Decline")
      effects.push(
        openChild(follow, {
          under: protocolRef("area"),
          for: chiefOfStaff,
          data: {
            run: currentCase.id,
            project: data.project,
            proposal: fact,
            key: numbered(n, "key"),
            title: numbered(n, "title"),
            doneWhen: numbered(n, "doneWhen"),
            ...(tag === "Defer" ? {} : { reason: fromAnswer("reason") }),
            subtraction: numbered(n, "subtraction"),
            disposition: tag === "Defer" ? "deferred" : "accepted",
            after: tag === "Defer" ? fromAnswer("after") : [],
          },
        }),
      );
    steps.push(
      step(tag.toLowerCase() + "-" + n, {
        from: review,
        to: next,
        ...(tag === "Accept" || tag === "AcceptHygiene" ? { guide: approvalGuide } : {}),
        needs,
        then: effects,
      }),
    );
  }
  return steps;
}
function collectionSteps(
  { kind, policies, data, start, valid, schema, analyst, propose }: InvestigationModel,
  n: number,
) {
  const from = n === 1 ? start : "collecting-" + (n - 1);
  const collected = "collecting-" + n;
  const review = "triaging-" + n;
  const permitted = policies.filter((p) => (p[kind]?.maxProposals ?? 0) >= n).map((p) => p.project);
  const record = Object.fromEntries(Object.keys(schema).map((k) => [k, fromAnswer(k)]));
  return [
    step("propose-" + n, {
      from,
      to: collected,
      needs: [
        ...(n === 1 ? valid : [oneOf(data.project, permitted)]),
        answer(analyst, propose, ["Propose"]),
      ],
      then: [
        append(field<readonly Record<string, unknown>[]>("proposals"), {
          ...record,
          fact: cause.fact,
        }),
        ...kept.map((k) => set(numbered(n, k), k === "fact" ? cause.fact : fromAnswer(k))),
      ],
    }),
    step("submit-" + n, {
      from: collected,
      to: review,
      needs: [...distinctKeys(n), answer(analyst, propose, ["Submit"])],
      then: [
        set(data.summary, fromAnswer("summary")),
        openChild(conversation, {
          under: protocolRef("area"),
          for: topic,
          data: {
            area: data.area,
            kind: "ritual",
            title: n === 1 ? numbered(1, "title") : `Review ${n} ${kind} proposals`,
            doneWhen: "Review each proposed improvement with the chief",
            notes: [],
            improvementRun: currentCase.id,
          },
        }),
      ],
    }),
  ];
}
function recordTrial({ start, analyst, valid, propose }: InvestigationModel) {
  return step("record-trial", {
    from: start,
    to: start,
    optional: true,
    needs: [...valid, answer(analyst, propose, ["Trial"])],
    bound: bound("trials", { max: 12, onLimit: chiefOfStaff }),
    then: [
      append(field<readonly Record<string, unknown>[]>("trials"), {
        ...Object.fromEntries(Object.keys(trial).map((k) => [k, fromAnswer(k)])),
        fact: cause.fact,
      }),
    ],
  });
}

function investigationRecovery({ kind, valid, analyst, propose, data }: InvestigationModel) {
  const cancelAnswer = contract(kind + "-cancel", t.union({ Cancel: { reason } }));
  const cancel = (from: string) =>
    step("cancel-" + from, {
      from,
      to: "cancelled",
      ...(from === "blocked" ? {} : { optional: true as const }),
      needs: [answer(chiefOfStaff, cancelAnswer, ["Cancel"])],
      ...(from === "blocked"
        ? {
            guide: guide`Cancel and record the missing evidence. If this was a replacement, stop and report the gap. A different mode, revision or prompt still counts toward the same request.`,
          }
        : {}),
    });
  const blocker = (from: string) =>
    step("report-blocker-" + from, {
      from,
      to: "blocked",
      needs: [...valid, answer(analyst, propose, ["Blocked"])],
      then: [set(data.summary, fromAnswer("summary"))],
      guide: guide`Report missing evidence or a failed investigation to the chief. No finding or approval is implied.`,
    });
  return { cancel, blocker };
}

function cleanSteps({ start, analyst, data, valid, propose }: InvestigationModel) {
  return [
    step("clean", {
      from: start,
      to: "finishing",
      needs: [...valid, answer(analyst, propose, ["Clean"])],
      then: [set(data.summary, fromAnswer("summary"))],
    }),
    step("finish-clean", {
      from: "finishing",
      to: "closed",
      needs: [outcomeCompare.bool({ left: data.directed, op: "eq", right: false })],
    }),
    step("return-clean", {
      from: "finishing",
      to: "reporting",
      needs: [outcomeCompare.bool({ left: data.directed, op: "eq", right: true })],
    }),
    step("report", {
      from: "reporting",
      to: "closed",
      needs: [answer(chiefOfStaff, conclusion, ["Report"])],
      then: [set(data.conclusion, fromAnswer("conclusion"))],
      guide: guide`Read the prompt, summary and investigation-cost. Give the requester the conclusion and limits. Missing evidence does not rule out a problem. No approval or retry is implied.`,
    }),
  ] as const;
}

export function investigation(
  kind: Investigation,
  all: readonly InvestigationPolicy[],
): { proto: AnyProtocol; turns: Record<string, Turn> } {
  const model = investigationModel(kind, all);
  const { start, analyst, data, valid, propose, max } = model;
  const turns: Record<string, Turn> = {
    [start]: [analyst.name],
    finishing: "system",
    reporting: [chiefOfStaff.name],
    blocked: [chiefOfStaff.name],
  };
  const { cancel, blocker } = investigationRecovery(model);
  const steps: [AnyStep, ...AnyStep[]] = [
    ...cleanSteps(model),
    cancel(start),
    blocker(start),
    cancel("blocked"),
    recordTrial(model),
  ];
  if (kind === "retro") {
    // Keep evidence on the investigation. Neither answer can mutate the
    // participant's seat or decide the referenced improvement.
    const projects = model.policies.filter((p) => p.retro?.interviews).map((p) => p.project);
    if (projects.length)
      steps.push(
        step("interview-note", {
          from: start,
          to: start,
          optional: true,
          needs: [
            ...valid,
            oneOf(data.project, projects),
            answer(retroRole, propose, ["InterviewNote"]),
          ],
          bound: bound("interview-notes", { max: 12, onLimit: chiefOfStaff }),
        }),
      );
    steps.push(
      step("observe", {
        from: start,
        to: start,
        optional: true,
        needs: [...valid, answer(retroRole, propose, ["Observe"])],
        bound: bound("samples", { max: 50, onLimit: chiefOfStaff }),
        then: [
          append(field<readonly Record<string, unknown>[]>("observations"), {
            improvement: fromAnswer("improvement"),
            sample: fromAnswer("sample"),
            observation: fromAnswer("observation"),
            evidence: fromAnswer("evidence"),
            fact: cause.fact,
          }),
        ],
      }),
    );
  }
  for (let n = 1; n <= max; n++) {
    const collected = "collecting-" + n;
    const review = "triaging-" + n;
    turns[collected] = [analyst.name];
    turns[review] = [chiefOfStaff.name];
    steps.push(
      ...collectionSteps(model, n),
      blocker(collected),
      cancel(collected),
      ...triageSteps(model, n),
    );
  }
  return {
    turns,
    proto: protocol(kind, {
      states: [start, "closed", "cancelled", ...Object.keys(turns).filter((v) => v !== start)],
      start,
      final: ["closed", "cancelled"],
      data,

      display: {
        title: guide`${data.project} · ${data.mode}`,
        fields: [
          data.repo,
          data.targetOutcome,
          ...(kind === "retro" ? [field<string>("targetWork"), field<boolean>("interviews")] : []),
          data.prompt,
          ...(kind === "garden" ? [field("source")] : []),
          data.summary,
          data.conclusion,
          data.proposals,
          data.decisions,
        ],
      },
      guide: guide`Use distinct problem keys and propose one improvement per answer, strongest last. Submit once. The chief reviews the last undecided proposal first. Ask in the linked ritual and cite user approval before accepting.`,
      steps,
    }),
  };
}

export const IMPROVEMENT_TURNS: Readonly<Record<string, Turn>> = {
  pending: "system",
  delivering: ["chief-of-staff"],
  redelivering: ["chief-of-staff"],
  deferred: "system",
  due: ["chief-of-staff"],
  measuring: ["chief-of-staff"],
  observing: "system",
  sampling: "system",
};
function deliveryModel() {
  const sampleSize = t.int({
    min: 0,
    audience: "agent",
    description: "Comparable observations, or zero with a qualitative test",
  });
  const observation = { before: text, after: text, sampleSize, evidence, reason };
  const assessment = contract(
    "improvement-assessment",
    t.union({
      Effective: observation,
      Ineffective: observation,
      AwaitEvidence: { reason },
      Regression: observation,
      Inconclusive: { ...observation, waitFor: after },
    }),
  );
  const reply = contract(
    "improvement-revisit",
    t.union({ Accept: approve, Defer: revisit, Decline: { reason } }),
  );
  const data = fields({
    run: text,
    project: text,
    proposal: text,
    key: text,
    title: text,
    doneWhen: text,
    subtraction: text,
    disposition: text,
    after: t.array(caseRef),
    assessments: engine(t.array(t.struct({ ...observation, fact: text, result: text })), {
      default: [],
      allowFromParentEffect: false,
    }),
    reason: engine(t.optional(text), { allowFromParentEffect: true }),
    observationReason: engine(t.optional(text), { allowFromParentEffect: false }),
  });
  const order = (terms: ArgInput<string | undefined>) =>
    openChild(outcome, {
      for: lead,
      seatScopeFrom: "project",
      data: {
        project: data.project,
        title: data.title,
        doneWhen: data.doneWhen,
        approvalTerms: terms,
        subtraction: data.subtraction,
      },
    });
  const evaluate = (
    tag: "Effective" | "Ineffective" | "Regression" | "Inconclusive",
    later = false,
  ) =>
    step((later ? "observed-" : "") + tag.toLowerCase(), {
      from: later ? "observing" : "measuring",
      ...(later ? { optional: true } : {}),
      to: tag === "Inconclusive" ? "sampling" : "closed",
      needs: [answer(chiefOfStaff, assessment, [tag])],
      then: [
        append(data.assessments, {
          fact: cause.fact,
          result: tag,
          before: fromAnswer("before"),
          after: fromAnswer("after"),
          sampleSize: fromAnswer("sampleSize"),
          evidence: fromAnswer("evidence"),
          reason: fromAnswer("reason"),
        }),
        ...(tag === "Inconclusive" ? [set(data.after, fromAnswer("waitFor"))] : []),
      ],
      ...(tag === "Inconclusive"
        ? { bound: bound("resamples", { max: 10, onLimit: chiefOfStaff }) }
        : {}),
    });
  return { data, reply, order, evaluate, assessment };
}
function deliverySteps({ data, order }: ReturnType<typeof deliveryModel>) {
  const recovery = contract(
    "improvement-recovery",
    t.union({ RetryDelivery: approve, EndUndelivered: { reason } }),
  );
  const ended = childrenEnded({ protocol: outcome, allowEmpty: false });
  return [
    // Withdrawal cancels the child in its last working state. Only a closed
    // outcome can settle delivery. A replacement has a cancelled sibling.
    ...(["delivering", "redelivering"] as const).flatMap((from) => [
      step(from + "-shipped", {
        from,
        to: "measuring",
        needs: [ended, anyChildEndedIn(outcome, "closed")],
      }),
      step(from + "-stopped", {
        from,
        to: "undelivered",
        needs: [ended, anyChildEndedIn(outcome, ["abandoned", "escalation-closed"])],
      }),
      step(from + "-withdrawn", {
        from,
        to: "undelivered",
        needs: [ended, answer(chiefOfStaff, recovery, ["EndUndelivered"])],
        then: [set(data.reason, fromAnswer("reason"))],
        guide: guide`After withdrawal, record why delivery stopped. Never measure a cancelled outcome.`,
      }),
    ]),
    step("retry-delivery", {
      from: "delivering",
      to: "redelivering",
      needs: [
        ended,
        answer(chiefOfStaff, recovery, ["RetryDelivery"]),
        authorize(approveImprovement),
      ],
      then: [set(data.reason, fromAnswer("reason")), order(fromAnswer("reason"))],
      guide: guide`Only after withdrawal and with User evidence authorizing delivery, order one replacement with the same scope. Otherwise use EndUndelivered.`,
    }),
  ];
}
export function improvementProtocol(): AnyProtocol {
  const model = deliveryModel();
  const { data, reply, order, evaluate, assessment } = model;
  return protocol("improvement", {
    states: [
      "pending",
      "delivering",
      "redelivering",
      "deferred",
      "due",
      "measuring",
      "observing",
      "sampling",
      "closed",
      "declined",
      "undelivered",
    ],
    start: "pending",
    standing: ["observing"],
    final: ["closed", "declined", "undelivered"],
    children: [outcome],
    data,
    display: {
      title: guide`${data.title}`,
      fields: [
        data.project,
        data.proposal,
        data.key,
        data.doneWhen,
        data.disposition,
        data.after,
        data.reason,
        data.observationReason,
        data.assessments,
      ],
    },
    guide: guide`Read the original proposal and its success criterion. Revisit deferred proposals with the User. Compare matched samples after delivery or cite a qualitative test. Inconclusive results need more evidence. Propose a separate reversal for a regression.`,
    steps: [
      step("deliver", {
        from: "pending",
        to: "delivering",
        needs: [eq(data.disposition, "accepted")],
        then: [order(data.reason)],
      }),
      step("hold", { from: "pending", to: "deferred", needs: [eq(data.disposition, "deferred")] }),
      step("due", { from: "deferred", to: "due", needs: [casesEnded({ field: data.after })] }),
      step("accept", {
        from: "due",
        guide: approvalGuide,
        to: "delivering",
        needs: [answer(chiefOfStaff, reply, ["Accept"]), authorize(approveImprovement)],
        then: [
          set(data.disposition, "accepted"),
          set(data.reason, fromAnswer("reason")),
          order(fromAnswer("reason")),
        ],
      }),
      step("defer", {
        from: "due",
        to: "deferred",
        needs: [answer(chiefOfStaff, reply, ["Defer"])],
        then: [set(data.reason, fromAnswer("reason")), set(data.after, fromAnswer("after"))],
        bound: bound("deferrals", { max: 10, onLimit: chiefOfStaff }),
      }),
      ...(["deferred", "due"] as const).map((from) =>
        step("decline-" + from, {
          from,
          to: "declined",
          ...(from === "deferred" ? { optional: true } : {}),
          needs: [answer(chiefOfStaff, reply, ["Decline"])],
          then: [set(data.reason, fromAnswer("reason")), set(data.disposition, "declined")],
        }),
      ),
      ...deliverySteps(model),
      step("await-evidence", {
        from: "measuring",
        to: "observing",
        needs: [answer(chiefOfStaff, assessment, ["AwaitEvidence"])],
        then: [set(data.observationReason, fromAnswer("reason"))],
        guide: guide`When no comparable cases exist yet, record what the next Retro should look for. Do not invent a wait target.`,
      }),
      ...(["Effective", "Ineffective", "Regression"] as const).flatMap((tag) => [
        evaluate(tag),
        evaluate(tag, true),
      ]),
      evaluate("Inconclusive"),
      step("resample", {
        from: "sampling",
        to: "measuring",
        needs: [casesEnded({ field: data.after })],
      }),
    ],
  });
}
