import { GO } from "./delivery-decisions.ts";
import type { TelarScenarioV1 } from "telar/scenario";
import type { TelarSpecV1 } from "telar/spec";
import { READY_BREAK, SMALL_DESIGN, bindChild, outcomeFixture } from "./outcome-template.ts";
import { storyScenario } from "./story-scenario.ts";
import { scenarioId, storyId } from "./stories.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";
import { currentSpec, legacySpec } from "./upcast-proof-pack.ts";

// An AlreadyMet outcome that recorded Merge under a spec without already-met-released waits in
// merge-requested for a merged pull request that does not exist, as c-000502 does on the live
// trail. After the upcast fills resultKind, already-met-merge-requested-released takes it to
// released with no merged PR. The mutant adopts the same spec without that step and stays put.

const cfg = outcomeFixture([{ id: "beta" }]);
const PROJECT = "beta";
const REPO = "beta-svc";
const HEAD = "head-main";
const STEP = "already-met-merge-requested-released";

const metBy = { kind: "commit", id: HEAD, title: "Order already met on the default branch" };
const ALREADY_MET = { _tag: "AlreadyMet", repo: REPO, head: HEAD, metBy } as const;
const ACCEPT = { _tag: "Accept", decisions: [] } as const;
const MERGE = { _tag: "Merge", decisions: [] } as const;
const CI_GREEN = {
  kind: "check",
  check: "ci.green",
  args: { repo: REPO, head: HEAD, after: "", at: "head" },
  ok: true,
} as const;

/** The current spec without the step under proof. */
function withoutStep(): TelarSpecV1 {
  const spec = currentSpec();
  const outcome = spec.protocols["outcome"];
  if (outcome === undefined) throw new Error("upcast merge-requested: the spec has no outcome");
  const [first, ...rest] = outcome.steps.filter((s) => s.name !== STEP);
  if (first === undefined) throw new Error("upcast merge-requested: the outcome has no steps");
  return {
    ...spec,
    protocols: { ...spec.protocols, outcome: { ...outcome, steps: [first, ...rest] } },
  };
}

/** An AlreadyMet outcome taken to merge-requested under the legacy spec, then the adoption of `target`. */
function stuckAtMergeRequested(id: string, title: string, target: TelarSpecV1): TelarScenarioV1 {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-12")],
    origin: { kind: "plugin-config", config: cfg(), spec: legacySpec() },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .answer({ case: "$o1", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o1", seat: "$lead", payload: GO })
    .answer(
      { case: "$o1", seat: "$builder", payload: ALREADY_MET },
      {
        bind: { $m_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$rev_m", { binding: "case", role: "reviewer", case: "$m_rev" })
    .answer({ case: "$m_rev", seat: "$rev_m", payload: READY_BREAK })
    .answer(
      { case: "$o1", seat: "$lead", payload: ACCEPT },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(CI_GREEN)
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" }, data: { $o1: { head: HEAD, metBy } } } },
    )
    .adopt(
      { spec: target },
      {
        expect: {
          states: { $o1: "seen-checking" },
          data: { $o1: { resultKind: "already-met" } },
          trail: {
            scope: "step",
            contains: [
              { kind: "step-taken", case: "$o1", from: "merge-requested", to: "released" },
            ],
          },
        },
      },
    )
    .build();
}

const ID = "guild/story-12-already-met-outcome-upcast-out-of-merge-requested";
const TITLE =
  "Story 12: an AlreadyMet outcome that recorded Merge before already-met-released existed adopts the current spec with its upcaster and leaves merge-requested for released with no merged pull request";

export function buildUpcastMergeRequestedScenarios(): readonly NamedScenarioFile[] {
  return [
    {
      fileName: "615-story-12-already-met-outcome-upcast-out-of-merge-requested.scenario.json",
      scenario: stuckAtMergeRequested(ID, TITLE, currentSpec()),
    },
    {
      fileName: "616-story-12-mutant-no-already-met-exit-leaves-merge-requested.scenario.json",
      scenario: stuckAtMergeRequested(
        `${ID}-mutant`,
        `${TITLE} (mutant without ${STEP})`,
        withoutStep(),
      ),
      failsWith: "steps[12] states.$o1:",
    },
  ];
}
