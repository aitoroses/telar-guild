import { GO } from "./delivery-decisions.ts";
import { pendingFindings } from "../../world/index.ts";
import {
  FINDING,
  FULL_READING_BIND,
  READY_PROOF,
  READY_SHAPE,
  REOPEN_BREAK,
  SIZE_REFERENCE,
  bindChild,
  outcomeFixture,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Guild reprove: the lead sends a proof that misreads the order back to the
// verifier" (c-000294), written from its doneWhen, invariants and outOfScope alone. Every payload
// is spelled out here so the proof does not lean on fixtures the build changes.

const FULL = "full";
const REPO = "full-svc";

const INVARIANTS = ["Every request reaching dispatch is typed"] as const;
const OUT_OF_SCOPE = ["Transport retries"] as const;

const DESIGN = {
  _tag: "Design",
  decisions: [],
  summary: "Require a typed request at the public dispatch boundary",
  removes: "Removes legacy switch block and duplicate helper",
  plan: [{ title: "Add typed table and remove switch", estLines: 240 }],
  estimatedLines: 240,
  sizeReference: SIZE_REFERENCE,
  changeKind: "new-shape",
  invariants: [...INVARIANTS],
  outOfScope: [...OUT_OF_SCOPE],
};

const built = (head: string) => ({
  _tag: "Built",
  decisions: [],
  repo: REPO,
  head,
  prodChangedLines: 180,
  totalChangedLines: 360,
  removedLines: 60,
  realStartCheck: { command: "just check", result: "All checks passed from a fresh clone" },
});

const PROOF_SCENARIO = { kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" };
const MISREAD_CHECK = {
  title: "Transport retry is refused",
  setup: "pnpm install --frozen-lockfile",
  command: "pnpm exec vitest run dispatch-retry",
  expected: "1 passed, 0 failed",
};
const PROOF = { _tag: "Written", scenarios: [PROOF_SCENARIO], checks: [MISREAD_CHECK] };

const CHANGED_CHECK = {
  title: "Untyped request is refused",
  setup: "pnpm install --frozen-lockfile",
  command: "pnpm exec vitest run dispatch",
  expected: "1 passed, 0 failed",
};
const CHANGED_PROOF = { _tag: "Written", scenarios: [PROOF_SCENARIO], checks: [CHANGED_CHECK] };

const PROOF_FINDING = {
  proof: MISREAD_CHECK.title,
  order: "Transport retries",
  detail: "The check proves retries, which the order leaves out of scope",
};
const reprove = (findings: readonly unknown[]) => ({ _tag: "Reprove", findings, decisions: [] });

const cfg = outcomeFixture([{ id: FULL, overrides: { readers: "full" } }]);

// designing -> shaped -> proving, before any proof exists.
function toProving(id: string, title: string) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-13")],
    origin: { kind: "compiled-from-config", config: cfg() },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open(
      "$o1",
      {
        protocol: "outcome",
        scope: FULL,
        data: {
          project: FULL,
          title,
          doneWhen: "Checks green and observed",
          subtraction: "Remove superseded code path",
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: FULL })
    .bindSeat("$builder", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: FULL })
    .bindSeat("$verifier", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$architect", payload: DESIGN },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "proving" } } },
    );
}

// A building outcome waits on the builder alone: the lead's Reprove is optional and owes nothing.
const writeProof = {
  expect: {
    states: { $o1: "building" },
    data: { $o1: { proofChecks: [MISREAD_CHECK] } },
    seatDebts: { $lead: [], $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
  },
} as const;

// designing -> shaped -> proving -> building, with the misreading proof on the outcome.
const toBuilding = (id: string, title: string) =>
  toProving(id, title).answer({ case: "$o1", seat: "$verifier", payload: PROOF }, writeProof);

// building -> Reprove -> proving -> the verifier's rewritten proof -> building.
const reproveRound = (id: string, title: string) =>
  toBuilding(id, title)
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove([PROOF_FINDING]) },
      {
        expect: {
          states: { $o1: "proving" },
          data: { $o1: { proofFindings: [PROOF_FINDING] } },
          seatDebts: { $verifier: [{ case: "$o1", shape: "proof-written" }] },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: CHANGED_PROOF },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "proving" },
          data: { $o1: { proofChecks: [MISREAD_CHECK] } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-early") },
      { expect: { result: { ok: false }, states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: CHANGED_PROOF },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { proofChecks: [CHANGED_CHECK], proofScenarios: [PROOF_SCENARIO] } },
        },
      },
    );

export function buildOutcomeReproveProofScenarios(): readonly NamedScenarioFile[] {
  const returnsToProving = reproveRound(
    "guild/story-13-proof-reprove-returns-to-proving",
    "Story 13: while building, the lead's Reprove with one finding returns the outcome to proving, the verifier's changed check replaces the proof, and the next result is read against it",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-1") },
      {
        bind: {
          $r_ver: bindChild("reading", "verifier"),
          $r_rev: bindChild("reading", "reviewer"),
        },
        expect: {
          states: { $o1: "reading" },
          data: {
            $r_ver: { proofChecks: [CHANGED_CHECK] },
            $r_rev: { proofChecks: [CHANGED_CHECK] },
          },
        },
      },
    )
    .build();

  const refusals = toProving(
    "guild/story-13-proof-reprove-refusals",
    "Story 13: only the lead reproves, only from building, with at least one finding that names the proof and quotes the order, and the builder never writes the proof",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove([PROOF_FINDING]) },
      { expect: { result: { ok: false }, states: { $o1: "proving" } } },
    )
    .answer({ case: "$o1", seat: "$verifier", payload: PROOF }, writeProof)
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove([]) },
      { expect: { result: { ok: false }, states: { $o1: "building" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: reprove([{ proof: PROOF_FINDING.proof, detail: PROOF_FINDING.detail }]),
      },
      { expect: { result: { ok: false }, states: { $o1: "building" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: reprove([{ order: PROOF_FINDING.order, detail: PROOF_FINDING.detail }]),
      },
      { expect: { result: { ok: false }, states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: reprove([PROOF_FINDING]) },
      { expect: { result: { ok: false }, states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: CHANGED_PROOF },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "building" },
          data: { $o1: { proofChecks: [MISREAD_CHECK] } },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove([PROOF_FINDING]) },
      { expect: { states: { $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$verifier", payload: CHANGED_PROOF },
      {
        expect: { states: { $o1: "building" } },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-1") },
      { expect: { states: { $o1: "reading" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove([PROOF_FINDING]) },
      {
        expect: {
          result: { ok: false },
          states: { $o1: "reading" },
          data: { $o1: { proofChecks: [CHANGED_CHECK] } },
        },
      },
    )
    .build();

  const secondReproveEscalates = reproveRound(
    "guild/story-13-proof-second-reprove-escalates",
    "Story 13: a second Reprove on one outcome hits its bound, the lead owes nothing yet can still escalate, and a redesign grant answers it from building",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: reprove([PROOF_FINDING]) },
      {
        expect: {
          result: { ok: false, code: "BOUND_REACHED" },
          states: { $o1: "building" },
          data: { $o1: { proofChecks: [CHANGED_CHECK] } },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "The proof still misreads the order" },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "building" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      {
        case: "$esc",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "The order is unclear, redesign it" },
      },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: {
          _tag: "GrantExtraDesignReopen",
          findings: [
            {
              title: "Order unclear",
              kind: "contract-violation",
              basis: "The order excludes retries",
              impact: "The proposed check requires excluded behavior",
              detail: "Lead and verifier read the order differently twice",
              evidence: [],
            },
          ],
        },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .build();

  // The findings a seat owing on the outcome still has to act on, once each: while the lead judges
  // the round, the proof finding and the closed reviewer reading's finding; after the lead's
  // Reopen, the proof finding and the reopened finding.
  const judging = (id: string, title: string) =>
    reproveRound(id, title)
      .answer(
        { case: "$o1", seat: "$builder", payload: built("head-1") },
        {
          bind: FULL_READING_BIND,
          expect: { states: { $o1: "reading" } },
        },
      )
      .bindSeat("$arch1", { binding: "case", role: "architect", case: "$r_arch" })
      .answer({ case: "$r_arch", seat: "$arch1", payload: READY_SHAPE })
      .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
      .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
      .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$r_ver" })
      .answer({ case: "$r_ver", seat: "$ver1", payload: READY_PROOF });
  const pendingWhileJudging = judging(
    "guild/story-13-proof-pending-findings-while-the-lead-judges",
    "Story 13: while the lead judges a round, the outcome's pending findings name the proof finding and the closed reading's finding once each",
  ).build();
  const pendingAfterReopen = judging(
    "guild/story-13-proof-pending-findings-after-reopen",
    "Story 13: after the lead's Reopen, the outcome's pending findings name the proof finding and the reopened finding once each",
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .build();
  // escalate-reading keeps the outcome in reading: it is no state change, so the closed readings'
  // findings stay pending after it.
  const pendingAfterEscalation = judging(
    "guild/story-13-proof-pending-findings-after-escalate-reading",
    "Story 13: after the lead escalates while judging a round, the outcome's pending findings still name the proof finding and the closed reading's finding once each",
  )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Clarify scope",
          doneWhen: "Chief of staff clarifies",
          area: "alpha",
          question: "Should checkout include refunds?",
        },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $o1: "reading" } } },
    )
    .build();
  const proofRow = {
    case: "c-000001",
    field: "proofFindings",
    title: PROOF_FINDING.proof,
    detail: PROOF_FINDING.detail,
  } as const;

  return [
    {
      fileName: "136-story-13-pending-findings-while-the-lead-judges.scenario.json",
      scenario: pendingWhileJudging,
      queryProofs: [
        {
          view: pendingFindings,
          args: { case: "c-000001" },
          rows: [
            proofRow,
            { case: "c-000004", field: "findings", title: FINDING.title, detail: FINDING.detail },
          ],
        },
      ],
    },
    {
      fileName: "137-story-13-pending-findings-after-reopen.scenario.json",
      scenario: pendingAfterReopen,
      queryProofs: [
        {
          view: pendingFindings,
          args: { case: "c-000001" },
          rows: [
            {
              case: "c-000001",
              field: "priorFindings",
              title: FINDING.title,
              detail: FINDING.detail,
            },
            proofRow,
          ],
        },
      ],
    },
    {
      fileName: "138-story-13-pending-findings-after-escalate-reading.scenario.json",
      scenario: pendingAfterEscalation,
      queryProofs: [
        {
          view: pendingFindings,
          args: { case: "c-000001" },
          rows: [
            proofRow,
            { case: "c-000004", field: "findings", title: FINDING.title, detail: FINDING.detail },
          ],
        },
      ],
    },
    {
      fileName: "122-story-13-reprove-returns-to-proving.scenario.json",
      scenario: returnsToProving,
    },
    { fileName: "123-story-13-reprove-refusals.scenario.json", scenario: refusals },
    {
      fileName: "124-story-13-second-reprove-escalates.scenario.json",
      scenario: secondReproveEscalates,
    },
  ];
}
