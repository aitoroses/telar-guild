import { absent } from "telar/scenario";
import { SIZE_REFERENCE, bindChild, outcomeConfig, prodSizeOk } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Add blind verifier proving gate, convergent reviewer
// priorFindings/priorResolutions", written from the order alone. Every payload is spelled out
// here so the proof does not lean on fixtures the build changes.

const FULL = "full";
const ALPHA = "alpha";

const INVARIANTS = ["Every request reaching dispatch is typed"] as const;
const OUT_OF_SCOPE = ["Transport retries"] as const;

const design = (changeKind: "new-shape" | "same-shape") => ({
  _tag: "Design",
  decisions: [],
  summary: "Require a typed request at the public dispatch boundary",
  removes: "Removes legacy switch block and duplicate helper",
  plan: [{ title: "Add typed table and remove switch", estLines: 240 }],
  estimatedLines: 240,
  sizeReference: SIZE_REFERENCE,
  changeKind,
  invariants: [...INVARIANTS],
  outOfScope: [...OUT_OF_SCOPE],
});

const built = (repo: string, head: string) => ({
  _tag: "Built",
  decisions: [],
  repo,
  head,
  prodChangedLines: 180,
  totalChangedLines: 360,
  removedLines: 60,
  realStartCheck: { command: "just check", result: "All checks passed from a fresh clone" },
});

const PROOF_SCENARIO = { kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" };
const PROOF_CHECK = {
  title: "Untyped request is refused",
  setup: "pnpm install --frozen-lockfile",
  command: "pnpm exec vitest run dispatch",
  expected: "1 passed, 0 failed",
};
const PROOF_ANSWER = { _tag: "Written", scenarios: [PROOF_SCENARIO], checks: [PROOF_CHECK] };

const FINDING = {
  title: "Edge case missing in handler",
  detail: "Empty input path throws instead of returning a typed error",
  evidence: [],
};
const RESOLVED = {
  title: FINDING.title,
  status: "fixed",
  note: "Empty input now returns a typed error",
};

const readyBreak = (priorResolutions: readonly unknown[]) => ({
  _tag: "Ready",
  findings: [],
  testFindings: [],
  priorResolutions,
});
const reopenBreak = {
  _tag: "Reopen",
  findings: [FINDING],
  testFindings: [],
  priorResolutions: [],
};
const leadReopen = { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" };

const LEAD_ESCALATION = {
  _tag: "LeadEscalation",
  title: "Proof blocked",
  doneWhen: "Chief of staff decides",
  area: FULL,
  question: "Is the order provable as written?",
};

const ciGreen = (repo: string, head: string, ok: boolean) =>
  ({ kind: "check", check: "ci.green", args: { repo, head, after: "", at: "head" }, ok }) as const;

// Reopens while reading, merging and after CI failed share one bound, so alpha allows two.
const cfg = outcomeConfig([
  { id: ALPHA, overrides: { maxReopenRounds: 2 } },
  { id: FULL, overrides: { readers: "full" } },
]);

function start(id: string, title: string, story: string, project: string) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId(story)],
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
    });
}

const toProving = (id: string, title: string) =>
  start(id, title, "story-13", FULL)
    .answer(
      { case: "$o1", seat: "$architect", payload: design("new-shape") },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      {
        expect: {
          states: { $o1: "proving" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "proof" }, equals: 0 }],
          },
        },
      },
    )
    .bindSeat("$verifier", { binding: "case", role: "verifier", case: "$o1" });

const toAlphaReading = (id: string, title: string) =>
  start(id, title, "story-21", ALPHA)
    .answer(
      { case: "$o1", seat: "$architect", payload: design("new-shape") },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: built("alpha-svc", "head-a") })
    .worldEvent(prodSizeOk("alpha-svc", "head-a"), {
      bind: { $r1: bindChild("reading", "reviewer") },
      expect: {
        states: { $o1: "reading" },
        data: {
          $r1: {
            priorFindings: [],
            invariants: [...INVARIANTS],
            outOfScope: [...OUT_OF_SCOPE],
          },
        },
      },
    })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" });

export function buildOutcomeProvingProofScenarios(): readonly NamedScenarioFile[] {
  const provingGate = toProving(
    "guild/story-13-proving-gate-before-build",
    "Story 13: with readers full and a new shape, Go moves to proving and no build runs until the verifier's proof is on the outcome",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("full-svc", "head-early") },
      { expect: { result: { ok: false }, states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: { scenarios: [PROOF_SCENARIO] } },
      { expect: { result: { ok: false }, states: { $o1: "proving" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$verifier",
        payload: { ...PROOF_ANSWER, checks: [{ ...PROOF_CHECK, expected: "" }] },
      },
      { expect: { result: { ok: false }, states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: PROOF_ANSWER },
      {
        expect: {
          states: { $o1: "building" },
          data: {
            $o1: {
              proofScenarios: [PROOF_SCENARIO],
              proofChecks: [PROOF_CHECK],
              priorFindings: [],
              head: absent,
            },
          },
        },
      },
    )
    .answer({ case: "$o1", seat: "$builder", payload: built("full-svc", "head-1") })
    .worldEvent(prodSizeOk("full-svc", "head-1"), {
      bind: {
        $r_arch: bindChild("reading", "architect"),
        $r_ver: bindChild("reading", "verifier"),
        $r_rev: bindChild("reading", "reviewer"),
      },
      expect: {
        states: { $o1: "reading" },
        data: {
          $r_ver: {
            proofChecks: [PROOF_CHECK],
            invariants: [...INVARIANTS],
            outOfScope: [...OUT_OF_SCOPE],
            priorFindings: [],
          },
          $r_rev: {
            proofChecks: [PROOF_CHECK],
            invariants: [...INVARIANTS],
            priorFindings: [],
          },
        },
      },
    })
    .build();

  const provingIsBlind = toProving(
    "guild/story-13-proving-verifier-sees-no-head",
    "Story 13: while proving, the verifier reads the order on the outcome and no head exists",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "proving" },
          data: { $o1: { head: absent, repo: absent } },
        },
      },
    )
    .build();

  const provingOwesTheLeadNothing = start(
    "guild/story-21-proving-owes-the-lead-nothing",
    "Story 21: while proving, the lead owes nothing and cannot escalate, the same as in building",
    "story-21",
    FULL,
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: design("new-shape") },
      { expect: { states: { $o1: "shaped" } } },
    )
    .bindSeat("$verifier", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      {
        expect: {
          states: { $o1: "proving" },
          seatDebts: { $lead: [], $verifier: [{ case: "$o1", shape: "proof-written" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: LEAD_ESCALATION },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "proving" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "escalation" }, equals: 0 }],
          },
        },
      },
    )
    .build();

  const sameShapeSkipsProving = start(
    "guild/story-21-same-shape-skips-proving",
    "Story 21: with readers full, a same-shape design goes straight to building with no proving state",
    "story-21",
    FULL,
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: design("same-shape") },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  const reviewerPathSkipsProving = start(
    "guild/story-21-reviewer-path-skips-proving",
    "Story 21: with readers reviewer, a new-shape design goes straight to building with no proving state",
    "story-21",
    ALPHA,
  )
    .answer(
      { case: "$o1", seat: "$architect", payload: design("new-shape") },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  const secondRoundConverges = toAlphaReading(
    "guild/story-21-second-round-converges-on-prior-findings",
    "Story 21: after a Reopen, the next reviewer reading carries the prior findings and answers each one",
  )
    .answer(
      {
        case: "$r1",
        seat: "$rev1",
        payload: { _tag: "Reopen", findings: [FINDING], testFindings: [] },
      },
      { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
    )
    .answer({ case: "$r1", seat: "$rev1", payload: reopenBreak })
    .answer(
      { case: "$o1", seat: "$lead", payload: leadReopen },
      { expect: { states: { $o1: "building" }, data: { $o1: { priorFindings: [FINDING] } } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: built("alpha-svc", "head-b") })
    .worldEvent(prodSizeOk("alpha-svc", "head-b"), {
      bind: { $r2: bindChild("reading", "reviewer") },
      expect: {
        states: { $o1: "reading" },
        data: { $r2: { priorFindings: [FINDING], invariants: [...INVARIANTS] } },
      },
    })
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer(
      { case: "$r2", seat: "$rev2", payload: readyBreak([RESOLVED]) },
      { expect: { states: { $r2: "ready" }, data: { $r2: { priorResolutions: [RESOLVED] } } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .build();

  const mergingAndCiReopensRecord = toAlphaReading(
    "guild/story-21-merging-and-ci-reopens-record-prior-findings",
    "Story 21: a Reopen while merging or after CI failed records its findings for the next reading",
  )
    .answer({ case: "$r1", seat: "$rev1", payload: readyBreak([]) })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: leadReopen },
      { expect: { states: { $o1: "building" }, data: { $o1: { priorFindings: [FINDING] } } } },
    )
    .answer({ case: "$o1", seat: "$builder", payload: built("alpha-svc", "head-c") })
    .worldEvent(prodSizeOk("alpha-svc", "head-c"), {
      bind: { $r2: bindChild("reading", "reviewer") },
      expect: { data: { $r2: { priorFindings: [FINDING] } } },
    })
    .bindSeat("$rev2", { binding: "case", role: "reviewer", case: "$r2" })
    .answer({ case: "$r2", seat: "$rev2", payload: readyBreak([RESOLVED]) })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ciGreen("alpha-svc", "head-c", false), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { ...leadReopen, findings: [{ ...FINDING, title: "CI fails on lint" }] },
      },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { priorFindings: [{ ...FINDING, title: "CI fails on lint" }] } },
        },
      },
    )
    .build();

  return [
    { fileName: "103-story-13-proving-gate.scenario.json", scenario: provingGate },
    { fileName: "104-story-13-proving-is-blind.scenario.json", scenario: provingIsBlind },
    {
      fileName: "105-story-21-same-shape-skips-proving.scenario.json",
      scenario: sameShapeSkipsProving,
    },
    {
      fileName: "106-story-21-reviewer-path-skips-proving.scenario.json",
      scenario: reviewerPathSkipsProving,
    },
    {
      fileName: "107-story-21-second-round-converges.scenario.json",
      scenario: secondRoundConverges,
    },
    {
      fileName: "108-story-21-reopens-record-prior-findings.scenario.json",
      scenario: mergingAndCiReopensRecord,
    },
    {
      fileName: "113-story-21-proving-owes-the-lead-nothing.scenario.json",
      scenario: provingOwesTheLeadNothing,
    },
  ];
}
