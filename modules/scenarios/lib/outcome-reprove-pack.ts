import { SIZE_REFERENCE, bindChild, outcomeConfig, prodSizeOk } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Reprove sends back an existing proof only, and the verifier can keep a disputed check or scenario
// with a reason on it that the outcome records and the next readings carry (ADR 0089).

const FULL = "full";
const ALPHA = "alpha";

const design = (changeKind: "new-shape" | "same-shape") => ({
  _tag: "Design",
  decisions: [],
  summary: "Require a typed request at the public dispatch boundary",
  removes: "Removes legacy switch block and duplicate helper",
  plan: [{ title: "Add typed table and remove switch", estLines: 240 }],
  estimatedLines: 240,
  sizeReference: SIZE_REFERENCE,
  changeKind,
  invariants: ["Every request reaching dispatch is typed"],
  outOfScope: ["Transport retries"],
});

const BUILT = {
  _tag: "Built",
  decisions: [],
  repo: "full-svc",
  head: "head-1",
  prodChangedLines: 180,
  totalChangedLines: 360,
  removedLines: 60,
  realStartCheck: { command: "just check", result: "All checks passed from a fresh clone" },
};

const CHECK = {
  title: "Untyped request is refused",
  setup: "pnpm install --frozen-lockfile",
  command: "pnpm exec vitest run dispatch",
  expected: "1 passed, 0 failed",
};
const SCENARIO = { kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" };
const PROOF = { _tag: "Written", scenarios: [SCENARIO], checks: [CHECK] };
const CHECK_FINDING = {
  proof: CHECK.title,
  order: "Transport retries",
  detail: "The check exercises retries, which the order leaves out of scope",
};
const KEPT_CHECK = {
  ...CHECK,
  reply:
    "Kept: the check sends one untyped request and never retries, so it proves the typed boundary the invariant names.",
};
const SCENARIO_FINDING = {
  proof: SCENARIO.title,
  order: "Transport retries",
  detail: "The scenario replays a dropped request, which the order leaves out of scope",
};
const KEPT_SCENARIO = {
  ...SCENARIO,
  reply:
    "Kept: the scenario sends each request once and asserts only that an untyped one is refused at dispatch.",
};
const reprove = (finding: typeof CHECK_FINDING) => ({
  _tag: "Reprove",
  findings: [finding],
  decisions: [],
});

const cfg = outcomeConfig([{ id: FULL, overrides: { readers: "full" } }]);

function toShaped(
  id: string,
  title: string,
  project: string,
  changeKind: "new-shape" | "same-shape",
) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-13")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: project,
        data: {
          project,
          title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: project,
    })
    .answer(
      { case: "$o1", seat: "$architect", payload: design(changeKind) },
      { expect: { states: { $o1: "shaped" } } },
    );
}

// Go skipped proving, so there is no proof to send back.
const skipsProving = (
  id: string,
  title: string,
  project: string,
  changeKind: "new-shape" | "same-shape",
) =>
  toShaped(id, title, project, changeKind)
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove(CHECK_FINDING) },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "building" },
          data: { $o1: { proofChecks: [], proofFindings: [] } },
        },
      },
    )
    .build();

// The lead disputes one proof item, the verifier keeps it with a reply, and the outcome and both
// readings carry the kept proof beside the finding.
const keepsDisputed = (
  id: string,
  title: string,
  finding: typeof CHECK_FINDING,
  kept: {
    _tag: "Written";
    scenarios: readonly (typeof SCENARIO)[];
    checks: readonly (typeof CHECK)[];
  },
) => {
  const carried = {
    proofScenarios: kept.scenarios,
    proofChecks: kept.checks,
    proofFindings: [finding],
  };
  return toShaped(id, title, FULL, "new-shape")
    .bindSeat("$verifier", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: PROOF },
      { expect: { states: { $o1: "building" }, data: { $o1: { proofChecks: [CHECK] } } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove(finding) },
      { expect: { states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: kept },
      { expect: { states: { $o1: "building" }, data: { $o1: carried } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: BUILT })
    .worldEvent(prodSizeOk("full-svc", "head-1"), {
      bind: {
        $r_ver: bindChild("reading", "verifier"),
        $r_rev: bindChild("reading", "reviewer"),
      },
      expect: { states: { $o1: "reading" }, data: { $r_ver: carried, $r_rev: carried } },
    })
    .build();
};

export function buildOutcomeReproveScenarios(): readonly NamedScenarioFile[] {
  const sameShape = skipsProving(
    "guild/story-13-reprove-refused-on-same-shape",
    "Story 13: a same-shape outcome with readers full skipped proving, so Reprove is refused while building",
    FULL,
    "same-shape",
  );
  const reviewerPath = skipsProving(
    "guild/story-13-reprove-refused-on-reviewer-path",
    "Story 13: a new-shape outcome with readers reviewer skipped proving, so Reprove is refused while building",
    ALPHA,
    "new-shape",
  );

  const keepsCheck = keepsDisputed(
    "guild/story-13-verifier-keeps-a-check-with-a-reason",
    "Story 13: on a reprove the verifier keeps the disputed check and says why in its reply, the outcome records it and the next readings carry it beside the findings",
    CHECK_FINDING,
    { _tag: "Written", scenarios: [SCENARIO], checks: [KEPT_CHECK] },
  );
  const keepsScenario = keepsDisputed(
    "guild/story-13-verifier-keeps-a-scenario-with-a-reason",
    "Story 13: on a reprove the verifier keeps the disputed scenario and says why in its reply, with no reply on the check, the outcome records it and the next readings carry it beside the findings",
    SCENARIO_FINDING,
    { _tag: "Written", scenarios: [KEPT_SCENARIO], checks: [CHECK] },
  );

  return [
    { fileName: "125-story-13-reprove-refused-on-same-shape.scenario.json", scenario: sameShape },
    {
      fileName: "126-story-13-reprove-refused-on-reviewer-path.scenario.json",
      scenario: reviewerPath,
    },
    {
      fileName: "127-story-13-verifier-keeps-a-check-with-a-reason.scenario.json",
      scenario: keepsCheck,
    },
    {
      fileName: "128-story-13-verifier-keeps-a-scenario-with-a-reason.scenario.json",
      scenario: keepsScenario,
    },
  ];
}
