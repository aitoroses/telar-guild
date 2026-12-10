import { buildResult, driveToBuilding, outcomeConfig, prodSizeOk } from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Built admits repo only as an installation repo id", written from its
// doneWhen, invariants and outOfScope alone. A Built or AlreadyMet answer whose repo is an
// owner/name string or any value outside the installation's repos[].id is refused at admission
// with an error naming the allowed ids, the outcome stays in building, and no result.prod-size
// check ever opens for it. An answer with a configured repo id is still admitted.

const cfg = outcomeConfig([{ id: "beta" }]);
const PROJECT = "beta";
const REPO = "beta-svc";
const FOREIGN = "team/beta-svc";
const STRAY = "beta";
const HEAD = "head-r1";
const metBy = { kind: "commit", id: HEAD, title: "Order already met on the default branch" };
const alreadyMet = (repo: string) => ({ _tag: "AlreadyMet", repo, head: HEAD, metBy }) as const;
const REFUSED = { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } as const;
const NO_PROD_SIZE_CHECK = {
  scope: "step",
  absent: [{ kind: "check-observed", check: "result.prod-size" }],
} as const;

export function buildOutcomeRepoIdProofScenarios(): readonly NamedScenarioFile[] {
  const builtRefused = driveToBuilding({
    id: "guild/story-17-built-with-owner-name-repo-is-refused",
    title:
      "Story 17: a Built answer whose repo is owner/name or not an installation repo id is refused at admission and the outcome stays building",
    stories: ["story-17"],
    config: cfg,
    project: PROJECT,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(FOREIGN, HEAD) },
      { expect: { ...REFUSED, states: { $o1: "building" }, trail: NO_PROD_SIZE_CHECK } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(STRAY, HEAD) },
      { expect: { ...REFUSED, states: { $o1: "building" }, trail: NO_PROD_SIZE_CHECK } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(REPO, HEAD) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk(REPO, HEAD), { expect: { states: { $o1: "reading" } } })
    .build();

  const alreadyMetRefused = driveToBuilding({
    id: "guild/story-17-already-met-with-owner-name-repo-is-refused",
    title:
      "Story 17: an AlreadyMet answer whose repo is owner/name or not an installation repo id is refused at admission and the outcome stays building",
    stories: ["story-12", "story-17"],
    config: cfg,
    project: PROJECT,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: alreadyMet(FOREIGN) },
      { expect: { ...REFUSED, states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: alreadyMet(STRAY) },
      { expect: { ...REFUSED, states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: alreadyMet(REPO) },
      { expect: { states: { $o1: "reading" }, data: { $o1: { resultKind: "already-met" } } } },
    )
    .build();

  return [
    {
      fileName: "745-story-17-built-with-owner-name-repo-is-refused.scenario.json",
      scenario: builtRefused,
    },
    {
      fileName: "746-story-17-already-met-with-owner-name-repo-is-refused.scenario.json",
      scenario: alreadyMetRefused,
    },
  ];
}
