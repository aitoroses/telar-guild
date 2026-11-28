import {
  areaId,
  kindId,
  projectId,
  repoId,
  testConfig,
  testConfigInput,
  type AdmittedGuildConfig,
  type ProductionCheck,
  type ScopedSettings,
} from "../../config/index.ts";
import { storyScenario } from "./builder.ts";
import { scenarioId, storyId, type StoryScenarioBuilder } from "./types.ts";

type Rec = Readonly<Record<string, unknown>>;

export interface OutcomeProjectSpec {
  readonly id: string;
  readonly area?: string;
  readonly repo?: string;
  readonly protocols?: readonly [string, ...string[]];
  readonly productionReady?: boolean;
  readonly productionCheck?: ProductionCheck;
  readonly overrides?: ScopedSettings;
}

export function outcomeConfig(projects: readonly OutcomeProjectSpec[]): AdmittedGuildConfig {
  const base = testConfigInput();
  const baseRepo = base.projects[0]?.repos[0];
  if (baseRepo === undefined) throw new Error("base config missing repo");
  const areas = [...new Set(projects.map((p) => p.area ?? p.id))];
  return testConfig({
    accounts: base.accounts.map((a) =>
      a.allowedAreas ? { ...a, allowedAreas: areas.map(areaId) } : a,
    ),
    areas: areas.map((a) => ({ id: areaId(a), folder: `areas/${a}` })),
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
            remote: `git@example.invalid:team/${repo}.git`,
            ...(p.productionCheck !== undefined ? { productionCheck: p.productionCheck } : {}),
          },
        ],
        doneWhen: `${p.id} passes checks and is observed`,
        productionReady: p.productionReady ?? true,
        ...(p.protocols !== undefined ? { protocols: p.protocols } : {}),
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

export interface DesignFixture {
  readonly summary: string;
  readonly removes: string;
  readonly plan: readonly { readonly title: string; readonly estLines: number }[];
  readonly estimatedLines: number;
}

export const SMALL_DESIGN: DesignFixture = Object.freeze({
  summary: "Replace legacy dispatch with typed table",
  removes: "Removes legacy switch block and duplicate helper",
  plan: [{ title: "Add typed table and remove switch", estLines: 240 }] as const,
  estimatedLines: 240,
});

export const LARGE_DESIGN: DesignFixture = Object.freeze({
  summary: "Rewrite pipeline with typed boundaries",
  removes: "Removes hand-written wire decoder and fallback layer",
  plan: [
    { title: "Introduce schema boundary", estLines: 650 },
    { title: "Wire runtime and delete legacy decoder", estLines: 550 },
  ] as const,
  estimatedLines: 1200,
});

export const buildResult = (repo: string, head: string, changedLines = 180): Rec => ({
  repo,
  head,
  changedLines,
  removedLines: 60,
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
  readonly $arch: "architect";
};
export type BuildingCases = { readonly $o1: string; readonly $proof: "proof" };
export type ReadingCases = BuildingCases & {
  readonly $r_arch: "reading";
  readonly $r_ver: "reading";
  readonly $r_rev: "reading";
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
  readonly designReview?: boolean;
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

export const READING_BIND: {
  readonly $r_arch: ChildBind<"$o1", "reading">;
  readonly $r_ver: ChildBind<"$o1", "reading">;
  readonly $r_rev: ChildBind<"$o1", "reading">;
} = {
  $r_arch: bindChild("reading", "architect"),
  $r_ver: bindChild("reading", "verifier"),
  $r_rev: bindChild("reading", "reviewer"),
};

export const cheapSeat = <C extends string>(
  c: C,
): {
  readonly binding: "case";
  readonly role: "reviewer";
  readonly case: C;
  readonly labels: { readonly rung: "cheap" };
} => ({ binding: "case", role: "reviewer", case: c, labels: { rung: "cheap" } });

export function driveToBuilding(
  o: DriveOutcomeOptions,
): StoryScenarioBuilder<BuildingCases, OutcomeSeats> {
  const design = o.design ?? SMALL_DESIGN;
  const review = o.designReview !== false;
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
      { states: { $o1: "designing" } },
    )
    .bindSeat("$lead", { binding: "scope", role: "lead", scope: o.project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$arch", { binding: "all", role: "architect" });

  const designIn = { case: "$o1", seat: "$builder", payload: { ...design } } as const;
  const drOpt = {
    bind: { $dr: bindChild("reading", "architect") },
    expect: { states: { $o1: "design-review" } },
  } as const;
  const readyDr = (
    x: StoryScenarioBuilder<{ readonly $o1: string; readonly $dr: "reading" }, OutcomeSeats>,
  ) =>
    x.answer(
      { case: "$dr", seat: "$arch", payload: { _tag: "Ready", findings: [] } },
      { expect: { states: { $dr: "ready", $o1: "shaped" } } },
    );
  const shaped: StoryScenarioBuilder<{ readonly $o1: string }, OutcomeSeats> = (() => {
    if (design.estimatedLines > 1000) {
      const j = base
        .answer(designIn, {
          bind: { $ds: bindChild("design-size") },
          expect: { states: { $o1: "design-size-judging" } },
        })
        .bindSeat("$ds_cheap", cheapSeat("$ds"));
      const jIn = { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("one") } as const;
      return review
        ? readyDr(j.answer(jIn, drOpt))
        : j.answer(jIn, { expect: { states: { $o1: "shaped" } } });
    }
    return review
      ? readyDr(base.answer(designIn, drOpt))
      : base.answer(designIn, { expect: { states: { $o1: "shaped" } } });
  })();
  return shaped.answer(
    { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
    {
      bind: { $proof: bindChild("proof") },
      expect: { states: { $o1: "building", $proof: "writing" } },
    },
  );
}

export function driveToReading(
  o: DriveOutcomeOptions,
): StoryScenarioBuilder<ReadingCases, OutcomeSeats> {
  const repo = o.repo ?? `${o.project}-svc`;
  const head = o.head ?? "head-a";
  const resLines = o.resultLines ?? 180;
  const proofDone = driveToBuilding(o)
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$proof" })
    .answer(
      { case: "$proof", seat: "$ver_proof", payload: { scenarios: [PROOF_REF] } },
      { expect: { states: { $proof: "written" } } },
    );
  const resIn = {
    case: "$o1",
    seat: "$builder",
    payload: buildResult(repo, head, resLines),
  } as const;
  return resLines > 1000
    ? proofDone
        .answer(resIn, {
          bind: { $rs: bindChild("result-size") },
          expect: { states: { $o1: "size-judging" } },
        })
        .bindSeat("$rs_cheap", cheapSeat("$rs"))
        .answer(
          { case: "$rs", seat: "$rs_cheap", payload: judgeAnswer("one") },
          { bind: READING_BIND, expect: { states: { $rs: "settled-one", $o1: "reading" } } },
        )
    : proofDone.answer(resIn, { bind: READING_BIND, expect: { states: { $o1: "reading" } } });
}

export function driveToMerging(
  o: DriveOutcomeOptions,
): StoryScenarioBuilder<ReadingCases, OutcomeSeats> {
  return driveToReading(o)
    .bindSeat("$ver_r", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rev_r", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_arch", seat: "$arch", payload: { _tag: "Ready", findings: [] } },
      { expect: { states: { $r_arch: "ready" } } },
    )
    .answer(
      {
        case: "$r_ver",
        seat: "$ver_r",
        payload: { _tag: "Ready", findings: [], ran: [PROOF_REF] },
      },
      { expect: { states: { $r_ver: "ready" } } },
    )
    .answer(
      {
        case: "$r_rev",
        seat: "$rev_r",
        payload: { _tag: "Ready", findings: [], testFindings: [] },
      },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept" } },
      { expect: { states: { $o1: "merging" } } },
    );
}

export function driveShapedToClosing(
  b: StoryScenarioBuilder<
    { readonly $o1: string },
    { readonly $lead: "lead"; readonly $builder: "builder"; readonly $arch: "architect" }
  >,
  project: string,
  head: string,
): StoryScenarioBuilder<
  { readonly $o1: string },
  { readonly $lead: "lead"; readonly $builder: "builder"; readonly $arch: "architect" }
> {
  const repo = `${project}-svc`;
  return b
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go" } },
      { bind: { $p1: bindChild("proof") } },
    )
    .bindSeat("$vp1", { binding: "case", role: "verifier", case: "$p1" })
    .answer({ case: "$p1", seat: "$vp1", payload: { scenarios: [PROOF_REF] } })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(repo, head) },
      { bind: READING_BIND },
    )
    .bindSeat("$v1", { binding: "case", role: "verifier", case: "$r_ver" })
    .bindSeat("$rv1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_arch", seat: "$arch", payload: { _tag: "Ready", findings: [] } })
    .answer({
      case: "$r_ver",
      seat: "$v1",
      payload: { _tag: "Ready", findings: [], ran: [PROOF_REF] },
    })
    .answer({
      case: "$r_rev",
      seat: "$rv1",
      payload: { _tag: "Ready", findings: [], testFindings: [] },
    })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Accept" } })
    .worldEvent({ kind: "check", check: "ci.green", args: { repo, head }, ok: true })
    .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Merge" } })
    .worldEvent({ kind: "check", check: "production.seen", args: { project, head }, ok: true })
    .worldEvent({ kind: "check", check: "health.no-regression", args: { repo, head }, ok: true });
}
