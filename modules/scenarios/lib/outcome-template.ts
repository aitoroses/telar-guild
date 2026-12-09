import type { ScenarioBuilder } from "telar/scenario";
import type { ChangeKind, ReadingScope } from "../../messages/index.ts";
import {
  areaId,
  classifyRepoRemote,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
  type ProductionCheck,
  type RepoCiConfig,
  type ScopedSettings,
} from "../../config/index.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";

type Rec = Readonly<Record<string, unknown>>;

export interface OutcomeProjectSpec {
  readonly id: string;
  readonly area?: string;
  readonly repo?: string;
  readonly ci?: RepoCiConfig;
  readonly productionReady?: boolean;
  readonly productionCheck?: ProductionCheck;
  readonly measureCommand?: readonly [string, ...string[]];
  readonly overrides?: ScopedSettings;
}

export function outcomeConfig(
  projects: readonly OutcomeProjectSpec[],
  defaults?: ScopedSettings,
): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  const areas = [...new Set(projects.map((p) => p.area ?? p.id))];
  return testConfig({
    ...(defaults !== undefined ? { defaults } : {}),
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: areas.map(areaId) } : a,
    ),
    areas: areas.map((a) => ({ id: areaId(a) })),
    projects: projects.map((p) => {
      const repo = p.repo ?? `${p.id}-svc`;
      return {
        id: projectId(p.id),
        area: areaId(p.area ?? p.id),
        kinds: [kindId("service")],
        repos: [
          {
            ...baseRepo,
            id: repoId(repo),
            remote: `git@github.com:team/${repo}.git`,
            ...(p.ci !== undefined ? { ci: p.ci } : {}),
            ...(p.productionCheck !== undefined ? { productionCheck: p.productionCheck } : {}),
            ...(p.measureCommand !== undefined ? { measureCommand: p.measureCommand } : {}),
          },
        ],
        doneWhen: `${p.id} passes checks and is observed`,
        productionReady: p.productionReady ?? true,
        ...(p.overrides !== undefined ? { overrides: p.overrides } : {}),
      };
    }),
  });
}

export const PROOF_REF: Readonly<{ kind: string; id: string; title: string }> = Object.freeze({
  kind: "case",
  id: "proof-1",
  title: "Order acceptance proof",
});

export const PROOF_CHECK: Readonly<{
  title: string;
  setup: string;
  command: string;
  expected: string;
}> = Object.freeze({
  title: "Order acceptance check",
  setup: "pnpm install --frozen-lockfile",
  command: "pnpm exec vitest run acceptance",
  expected: "1 passed, 0 failed",
});

export const PROOF_ANSWER: Readonly<{
  _tag: "Written";
  scenarios: readonly [typeof PROOF_REF];
  checks: readonly [typeof PROOF_CHECK];
}> = Object.freeze({ _tag: "Written", scenarios: [PROOF_REF], checks: [PROOF_CHECK] } as const);

export const FINDING: Readonly<{
  title: string;
  detail: string;
  evidence: readonly [];
}> = Object.freeze({
  title: "Edge case missing in handler",
  detail: "Empty input path throws instead of returning a typed error",
  evidence: [] as const,
});

export const SEEN_EVIDENCE: Readonly<{ kind: string; id: string; title: string }> = Object.freeze({
  kind: "case",
  id: "seen-obs-1",
  title: "Production health check transcript",
});

export const SIZE_REFERENCE: Readonly<{
  pr: Readonly<{ kind: string; id: string; title: string }>;
  prodLines: number;
  sameKind: string;
}> = Object.freeze({
  pr: Object.freeze({
    kind: "pull-request",
    id: "488",
    title: "Merged PR 488 of the same kind",
  }),
  prodLines: 112,
  sameKind: "Same kind of change within existing module boundaries",
});

export const DESIGN_SIZE_EVIDENCE: readonly [
  Readonly<{ kind: string; id: string; title: string }>,
] = Object.freeze([
  Object.freeze({
    kind: "pull-request",
    id: "488",
    title: "Merged PR 488 of the same kind: 112 production lines",
  }),
]);

export interface DesignFixture {
  readonly summary: string;
  readonly removes: string;
  readonly plan: readonly { readonly title: string; readonly estLines: number }[];
  readonly estimatedLines: number;
  readonly sizeReference: typeof SIZE_REFERENCE;
  readonly changeKind: ChangeKind;
  readonly invariants: readonly [string, ...string[]];
  readonly outOfScope: readonly string[];
  readonly decisions: readonly never[];
}

export const SMALL_DESIGN: DesignFixture = Object.freeze({
  decisions: [],
  summary: "Require a typed request at the public dispatch boundary",
  removes: "Removes legacy switch block and duplicate helper",
  plan: [{ title: "Add typed table and remove switch", estLines: 240 }] as const,
  estimatedLines: 240,
  sizeReference: SIZE_REFERENCE,
  changeKind: "new-shape",
  invariants: ["Every request reaching dispatch is typed"] as const,
  outOfScope: [] as const,
});

export const LARGE_DESIGN: DesignFixture = Object.freeze({
  decisions: [],
  summary: "Rewrite pipeline with typed boundaries",
  removes: "Removes hand-written wire decoder and fallback layer",
  plan: [
    { title: "Introduce schema boundary", estLines: 650 },
    { title: "Wire runtime and delete legacy decoder", estLines: 550 },
  ] as const,
  estimatedLines: 1200,
  sizeReference: SIZE_REFERENCE,
  changeKind: "new-shape",
  invariants: ["Every decoded message passes the schema boundary"] as const,
  outOfScope: ["Transport retries"] as const,
});

export const REAL_START_CHECK: Readonly<{ command: string; result: string }> = Object.freeze({
  command: "just check",
  result: "All checks passed from a fresh clone",
});

export const prodSizeOk = (
  repo: string,
  head: string,
  maxLines = 1000,
  ok = true,
  attempt = "",
): {
  readonly kind: "check";
  readonly check: "result.prod-size";
  readonly args: {
    readonly repo: string;
    readonly head: string;
    readonly maxLines: number;
    readonly attempt: string;
  };
  readonly ok: boolean;
} => ({ kind: "check", check: "result.prod-size", args: { repo, head, maxLines, attempt }, ok });

export const buildResult = (
  repo: string,
  head: string,
  prod: number = 180,
  total: number = prod * 2,
): Rec => ({
  _tag: "Built",
  decisions: [],
  repo,
  head,
  prodChangedLines: prod,
  totalChangedLines: total,
  removedLines: 60,
  realStartCheck: REAL_START_CHECK,
});

export const judgeAnswer = (
  option: string,
  evidence?: readonly { readonly kind: string; readonly id: string; readonly title: string }[],
): Rec => ({
  option,
  probability: 0.95,
  cost: 0.002,
  rationale: "Reviewed the plan and scope carefully",
  ...(evidence ? { evidence } : {}),
});

export type OutcomeSeats = {
  readonly $lead: "lead";
  readonly $builder: "builder";
  readonly $architect: "architect";
};
export type BuildingCases = { readonly $o1: string };
export type ReadingCases = BuildingCases & { readonly $r_rev: "reading" };
export type FullReadingCases = ReadingCases & {
  readonly $r_arch: "reading";
  readonly $r_ver: "reading";
};

export interface DriveOutcomeOptions {
  readonly id: string;
  readonly title: string;
  readonly stories: readonly [string, ...string[]];
  readonly config: AdmittedGuildConfig;
  readonly project: string;
  readonly repo?: string;
  readonly head?: string;
  readonly design?: DesignFixture;
  readonly resultLines?: number;
  readonly prodSizeObserved?: boolean;
}

export type ChildBind<Par extends string, P extends string> = {
  readonly kind: "case";
  readonly protocol: P;
  readonly parent: Par;
  readonly forRole?: string;
  readonly index: -1;
};

export const bindChildOn = <Par extends string, P extends string>(
  parent: Par,
  protocol: P,
  forRole?: string,
): ChildBind<Par, P> => ({
  kind: "case",
  protocol,
  parent,
  ...(forRole ? { forRole } : {}),
  index: -1,
});

export const bindChild = <P extends string>(protocol: P, forRole?: string): ChildBind<"$o1", P> =>
  bindChildOn("$o1", protocol, forRole);

export const READING_BIND: { readonly $r_rev: ChildBind<"$o1", "reading"> } = {
  $r_rev: bindChild("reading", "reviewer"),
};

export const FULL_READING_BIND: {
  readonly $r_arch: ChildBind<"$o1", "reading">;
  readonly $r_ver: ChildBind<"$o1", "reading">;
  readonly $r_rev: ChildBind<"$o1", "reading">;
} = {
  $r_arch: bindChild("reading", "architect"),
  $r_ver: bindChild("reading", "verifier"),
  $r_rev: bindChild("reading", "reviewer"),
};

export const READY_SHAPE: Rec = Object.freeze({ _tag: "Ready", findings: [] });
export const READY_PROOF: Rec = Object.freeze({ _tag: "Ready", findings: [], ran: [PROOF_REF] });
export const READY_BREAK: Rec = Object.freeze({
  _tag: "Ready",
  findings: [],
  testFindings: [],
  priorResolutions: [],
});
export const REOPEN_BREAK: Rec = Object.freeze({
  _tag: "Reopen",
  findings: [FINDING],
  testFindings: [],
  priorResolutions: [],
});
export const FIXED: Rec = Object.freeze({
  title: FINDING.title,
  status: "fixed",
  note: "Empty input now returns a typed error",
});
/** A later-round Ready that resolves the lead's reopen on FINDING. */
export const READY_BREAK_FIXED: Rec = Object.freeze({ ...READY_BREAK, priorResolutions: [FIXED] });
/** A later-round Reopen that keeps FINDING open. */
export const REOPEN_BREAK_STILL_OPEN: Rec = Object.freeze({
  ...REOPEN_BREAK,
  priorResolutions: [{ ...FIXED, status: "still-open", note: "Empty input still throws" }],
});

export const cheapSeat = <C extends string>(
  c: C,
): {
  readonly binding: "case";
  readonly role: "reviewer";
  readonly case: C;
  readonly labels: { readonly rung: "cheap" };
} => ({ binding: "case", role: "reviewer", case: c, labels: { rung: "cheap" } });

export function driveToShaped(
  o: DriveOutcomeOptions,
): ScenarioBuilder<BuildingCases, OutcomeSeats> {
  const design = o.design ?? SMALL_DESIGN;
  const [s0, ...sRest] = o.stories.map(storyId);
  if (s0 === undefined) throw new Error(`${o.id}: no stories`);

  const base = storyScenario({
    id: scenarioId(o.id),
    title: o.title,
    stories: [s0, ...sRest],
    origin: { kind: "compiled-from-config", config: o.config },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: o.project,
        data: {
          project: o.project,
          title: o.title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: o.project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: o.project,
    });

  const designIn = {
    case: "$o1",
    seat: "$architect",
    payload: { _tag: "Design", ...design },
  } as const;
  const shapedOpt = { expect: { states: { $o1: "shaped" } } } as const;
  if (design.estimatedLines > 1000 && design.changeKind !== "move") {
    const j = base
      .answer(designIn, {
        bind: { $ds: bindChild("design-size") },
        expect: { states: { $o1: "design-size-judging" } },
      })
      .bindSeat("$ds_cheap", cheapSeat("$ds"));
    const jIn = {
      case: "$ds",
      seat: "$ds_cheap",
      payload: judgeAnswer("one", DESIGN_SIZE_EVIDENCE),
    } as const;
    return j.answer(jIn, shapedOpt);
  }
  return base.answer(designIn, shapedOpt);
}

export function driveToBuilding(
  o: DriveOutcomeOptions,
): ScenarioBuilder<BuildingCases, OutcomeSeats> {
  return driveToShaped(o).answer(
    { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
    { expect: { states: { $o1: "building" } } },
  );
}

/** For a project whose readers are `full`, with a design that changes shape: Go moves to proving. */
export function driveToProving(
  o: DriveOutcomeOptions,
): ScenarioBuilder<BuildingCases, OutcomeSeats> {
  return driveToShaped(o).answer(
    { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
    { expect: { states: { $o1: "proving" } } },
  );
}

function isNonGithubRepo(config: AdmittedGuildConfig, repoName: string): boolean {
  for (const project of config.projects) {
    for (const r of project.repos) {
      if (r.data.id === repoName) {
        return classifyRepoRemote(r.data.remote)["_tag"] === "NonGitHub";
      }
    }
  }
  return false;
}

/** For a project whose readers are `full`, with a design that changes shape: three readings. */
export function driveToFullReading(
  o: DriveOutcomeOptions,
): ScenarioBuilder<FullReadingCases, OutcomeSeats> {
  const design = o.design ?? SMALL_DESIGN;
  const repo = o.repo ?? `${o.project}-svc`;
  const head = o.head ?? "head-a";
  const approved = design.changeKind !== "move" ? Math.max(1000, design.estimatedLines) : 1000;
  const built = driveToProving(o)
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$ver_proof", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    );
  const resIn = { case: "$o1", seat: "$builder", payload: buildResult(repo, head) } as const;
  if (design.changeKind === "move" || isNonGithubRepo(o.config, repo)) {
    return built.answer(resIn, { bind: FULL_READING_BIND, expect: { states: { $o1: "reading" } } });
  }
  return built
    .answer(resIn, { expect: { states: { $o1: "result-sizing" } } })
    .worldEvent(checkEv("result.prod-size", { repo, head, maxLines: approved, attempt: "" }), {
      bind: FULL_READING_BIND,
      expect: { states: { $o1: "reading" } },
    });
}

export function driveToReading(
  o: DriveOutcomeOptions,
): ScenarioBuilder<ReadingCases, OutcomeSeats> {
  const design = o.design ?? SMALL_DESIGN;
  const repo = o.repo ?? `${o.project}-svc`;
  const head = o.head ?? "head-a";
  const resLines = o.resultLines ?? 180;
  const proofDone = driveToBuilding(o);
  const resIn = {
    case: "$o1",
    seat: "$builder",
    payload: buildResult(repo, head, resLines),
  } as const;
  const approved = design.changeKind !== "move" ? Math.max(1000, design.estimatedLines) : 1000;
  if (design.changeKind === "move" || isNonGithubRepo(o.config, repo) || o.prodSizeObserved) {
    return proofDone.answer(resIn, { bind: READING_BIND, expect: { states: { $o1: "reading" } } });
  }
  return proofDone
    .answer(resIn, { expect: { states: { $o1: "result-sizing" } } })
    .worldEvent(checkEv("result.prod-size", { repo, head, maxLines: approved, attempt: "" }), {
      bind: READING_BIND,
      expect: { states: { $o1: "reading" } },
    });
}

export function driveToMerging(
  o: DriveOutcomeOptions,
): ScenarioBuilder<ReadingCases, OutcomeSeats> {
  return driveToReading(o)
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_rev", seat: "$rev_r", payload: READY_BREAK },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    );
}

type ScopedOutcomeBuilder = ScenarioBuilder<
  { readonly $c: string },
  { readonly $lead: string; readonly $builder: string }
>;
const checkEv = (check: string, args: Rec, ok = true) => ({
  kind: "check" as const,
  check,
  args,
  ok,
});

function runReadingRoundSteps(
  sub: ScopedOutcomeBuilder,
  o: {
    readonly repo: string;
    readonly head: string;
    readonly maxLines?: number;
    readonly reviewerPayload?: Rec;
    readonly afterReading?: "accept" | "reopen";
    readonly recheck?: ReadingScope;
    readonly expectReading?: boolean;
  },
) {
  const done = sub
    .answer({ case: "$c", seat: "$builder", payload: buildResult(o.repo, o.head) })
    .worldEvent(
      checkEv("result.prod-size", {
        repo: o.repo,
        head: o.head,
        maxLines: o.maxLines ?? 1000,
        attempt: "",
      }),
      {
        bind: { $rr: bindChildOn("$c", "reading", "reviewer") },
        ...(o.expectReading ? { expect: { states: { $c: "reading" } } } : {}),
      },
    )
    .bindSeat("$rrs", { binding: "case", role: "reviewer", case: "$rr" })
    .answer({ case: "$rr", seat: "$rrs", payload: o.reviewerPayload ?? READY_BREAK });
  if (o.afterReading === "accept") {
    return done.answer({ case: "$c", seat: "$lead", payload: { _tag: "Accept", decisions: [] } });
  }
  if (o.afterReading === "reopen") {
    return done.answer(
      {
        case: "$c",
        seat: "$lead",
        payload: {
          _tag: "Reopen",
          decisions: [],
          findings: [FINDING],
          recheck: o.recheck ?? "reviewer",
        },
      },
      o.expectReading ? { expect: { states: { $c: "building" } } } : {},
    );
  }
  return done;
}

export function driveReadingRound<
  C extends Record<string, string>,
  S extends Record<string, string>,
>(
  b: ScenarioBuilder<C, S>,
  o: {
    readonly case: keyof C & string;
    readonly lead: keyof S & string;
    readonly builder: keyof S & string;
    readonly prefix: string;
    readonly repo: string;
    readonly head: string;
    readonly reviewerPayload?: Rec;
    readonly afterReading?: "accept" | "reopen";
    readonly recheck?: ReadingScope;
    readonly expectReading?: boolean;
  },
): ScenarioBuilder<C, S> {
  return b.withScope(
    o.prefix,
    { cases: { $c: o.case }, seats: { $lead: o.lead, $builder: o.builder } },
    (sub) => runReadingRoundSteps(sub, o),
  );
}

export function driveOutcome<C extends Record<string, string>, S extends Record<string, string>>(
  b: ScenarioBuilder<C, S>,
  o: {
    readonly case: keyof C & string;
    readonly lead: keyof S & string;
    readonly builder?: keyof S & string;
    readonly prefix: string;
    readonly project: string;
    readonly repo?: string;
    readonly head: string;
    readonly from?: "designing" | "shaped";
    readonly to: "building" | "released" | "closing" | "closed";
    readonly reviewerPayload?: Rec;
    readonly afterMerge?: "released" | "seen-checking";
    readonly checkRegressionBlock?:
      | boolean
      | { readonly readings: Readonly<Record<string, number>> };
    readonly prune?: string;
    readonly healthReadings?: Readonly<Record<string, number>>;
  },
): ScenarioBuilder<C, S> {
  const repo = o.repo ?? `${o.project}-svc`;
  const runScoped = <NC extends Record<string, string>, NS extends Record<string, string>>(
    fn: (withBuilder: ScopedOutcomeBuilder) => ScenarioBuilder<NC, NS>,
  ): ScenarioBuilder<C, S> =>
    o.builder !== undefined
      ? b.withScope(
          o.prefix,
          { cases: { $c: o.case }, seats: { $lead: o.lead, $builder: o.builder } },
          fn,
        )
      : b.withScope(o.prefix, { cases: { $c: o.case }, seats: { $lead: o.lead } }, (sub) =>
          fn(sub.bindSeat("$builder", { binding: "case", role: "builder", case: "$c" })),
        );
  const toBuilt = (withBuilder: ScopedOutcomeBuilder) => {
    const shaped =
      (o.from ?? "shaped") === "designing"
        ? withBuilder
            .bindSeat("$architect", {
              binding: "field",
              role: "architect",
              field: "project",
              value: o.project,
            })
            .answer({
              case: "$c",
              seat: "$architect",
              payload: { _tag: "Design", ...SMALL_DESIGN },
            })
        : withBuilder;
    return shaped.answer(
      { case: "$c", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $c: "building" } } },
    );
  };
  if (o.to === "building") return runScoped(toBuilt);
  return runScoped((withBuilder) => {
    const merged = runReadingRoundSteps(toBuilt(withBuilder), {
      repo,
      head: o.head,
      ...(o.reviewerPayload !== undefined ? { reviewerPayload: o.reviewerPayload } : {}),
      afterReading: "accept",
    })
      .worldEvent(checkEv("ci.green", { repo, head: o.head, after: "", at: "head" }))
      .answer({ case: "$c", seat: "$lead", payload: { _tag: "Merge", decisions: [] } })
      .worldEvent(checkEv("github.merged", { repo, head: o.head }))
      .worldEvent(checkEv("ci.green", { repo, head: o.head, after: "", at: "merge-commit" }))
      .worldEvent(
        checkEv("release.published", { repo, head: o.head, attempt: "" }),
        o.afterMerge !== undefined ? { expect: { states: { $c: o.afterMerge } } } : {},
      );
    if (o.to === "released") return merged;
    const prune = o.prune ?? "Removed legacy path";
    const atClosing = merged.worldEvent(
      checkEv("production.seen", { project: o.project, head: o.head }),
    );
    const block = o.checkRegressionBlock;
    const failed = checkEv("health.no-regression", { repo, head: o.head }, false);
    const checked = block
      ? atClosing
          .worldEvent(
            typeof block === "object"
              ? { ...failed, evidence: { readings: block.readings } }
              : failed,
          )
          .answer(
            { case: "$c", seat: "$lead", payload: { _tag: "Close", prune } },
            {
              expect: {
                result: { ok: false, code: "UNSATISFIED_NEED" },
                states: { $c: "closing" },
              },
            },
          )
      : atClosing;
    const health = checkEv("health.no-regression", { repo, head: o.head });
    const healthy = checked.worldEvent(
      o.healthReadings !== undefined
        ? { ...health, evidence: { readings: o.healthReadings } }
        : health,
    );
    return o.to === "closed"
      ? healthy.answer(
          { case: "$c", seat: "$lead", payload: { _tag: "Close", prune } },
          { expect: { states: { $c: "closed" } } },
        )
      : healthy;
  });
}

export const driveOutcomeToClosing = <
  C extends { readonly $o1: string } & Record<string, string>,
  S extends { readonly $lead: "lead"; readonly $builder: "builder" } & Record<string, string>,
>(
  b: ScenarioBuilder<C, S>,
  project: string,
  head: string,
  from: "designing" | "shaped",
): ScenarioBuilder<C, S> =>
  driveOutcome(b, {
    case: "$o1",
    lead: "$lead",
    builder: "$builder",
    prefix: "o1",
    project,
    head,
    from,
    to: "closing",
  });
