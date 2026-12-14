import { testConfig } from "../../config/index.ts";
import { improvements, improvementHistory } from "../../queries/index.ts";
import { bindChildOn, driveOutcome } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import { CLARITY_CLEAR_ANSWER, type NamedScenarioFile } from "./tracer-fixtures.ts";

const project = "demo-app";
const repo = "api-service";
const reason = "A repeated failure justifies a small guard";
const finding = {
  _tag: "Propose",
  key: "duplicate-import",
  title: "Reject duplicate imports",
  target: repo,
  change: "Run the existing duplicate check in the standard verification command",
  doneWhen:
    "A new contributor can find the command in AGENTS.md and catch both past failures before review",
  subtraction: "Remove the manual review reminder and the separate command",
  risk: "hygiene",
  evidence: [{ kind: "pr", id: "42", title: "Second duplicate" }],
  baseline: "Two reviews reopened for duplicate imports in ten changes",
  signal: "Reviews reopened for duplicate imports",
  criterion: "No duplicate import reopens in the next ten comparable changes",
} as const;
const retroFinding = { ...finding, category: "process" };
const approved = {
  _tag: "Accept",
  reason,
  decisions: [
    {
      decision: "Enable the check",
      why: reason,
      evidence: [{ kind: "user-message", id: "msg-9", title: "User requested the check" }],
    },
  ],
} as const;
const submitted = { _tag: "Submit", summary: "Prevent duplicates" } as const;
const invalid = { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } } as const;
const launch = (id: string, title: string, tiered = false) =>
  storyScenario({
    id: scenarioId("guild/" + id),
    title,
    stories: [storyId(tiered ? "story-64" : "story-63")],
    origin: {
      kind: "compiled-from-config",
      config: testConfig({
        retro: { maxProposals: 2 },
        garden: { maxProposals: 1 },
        improvements: { approval: tiered ? "tiered" : "user" },
      }),
    },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$a", { protocol: "area", data: { area: "core" } })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });
const openRetro = (id: string, title: string) =>
  launch(id, title)
    .answer(
      { case: "$a", seat: "$cos", payload: { _tag: "OpenRetro", project } },
      { bind: { $r: bindChildOn("$a", "retro", "retro") } },
    )
    .bindSeat("$retro", { binding: "case", role: "retro", case: "$r" });

const { _tag, ...details } = finding;
const expected = {
  ...details,
  after: [],
  assessments: [],
  at: 1767225600000,
  category: null,
  project,
  result: null,
  ritual: "c-000003",
  run: "c-000002",
};
export function improvementScenarios(): readonly NamedScenarioFile[] {
  const clean = openRetro("improvement-clean", "A clean retro finishes without triage")
    .answer(
      { case: "$r", seat: "$retro", payload: { _tag: "Clean", summary: "No recurring problems" } },
      { expect: { states: { $r: "closed" } } },
    )
    .build();
  const duplicate = openRetro(
    "improvement-duplicate",
    "A duplicate key cannot be submitted twice, and the chief can cancel the draft",
  )
    .answer({ case: "$r", seat: "$retro", payload: retroFinding })
    .answer({ case: "$r", seat: "$retro", payload: retroFinding })
    .answer(
      { case: "$r", seat: "$retro", payload: submitted },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" } } },
    )
    .answer(
      {
        case: "$r",
        seat: "$cos",
        payload: { _tag: "Cancel", reason: "Combine the overlapping drafts" },
      },
      { expect: { states: { $r: "cancelled" } } },
    )
    .build();
  const delivery = openRetro(
    "improvement-adoption",
    "The chief considers the highest priority proposal first and needs evidence of approval to order work",
  )
    .answer({ case: "$r", seat: "$retro", payload: { ...retroFinding, evidence: [] } }, invalid)
    .answer({
      case: "$r",
      seat: "$retro",
      payload: { ...retroFinding, key: "review", title: "Add a second review" },
    })
    .answer({ case: "$r", seat: "$retro", payload: retroFinding })
    .answer(
      { case: "$r", seat: "$retro", payload: { ...retroFinding, key: "third" } },
      { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } },
    )
    .answer(
      { case: "$r", seat: "$retro", payload: submitted },
      {
        bind: { $topic: bindChildOn("$a", "conversation", "topic") },
        expect: { states: { $r: "triaging-2" } },
      },
    )
    .answer(
      {
        case: "$r",
        seat: "$cos",
        payload: { ...approved, decisions: [{ decision: "Enable", why: reason, evidence: [] }] },
      },
      { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
    )
    .answer(
      { case: "$r", seat: "$cos", payload: approved },
      {
        bind: {
          $i: bindChildOn("$a", "improvement", "chief-of-staff"),
          $o: { kind: "case", protocol: "outcome", forRole: "lead", index: -1 },
        },
        expect: {
          states: { $r: "triaging-1", $i: "delivering" },
          caseData: { $i: { project, title: finding.title, doneWhen: finding.doneWhen } },
        },
      },
    )
    .answer({ case: "$r", seat: "$cos", payload: { _tag: "Decline", reason: "" } }, invalid)
    .answer(
      {
        case: "$r",
        seat: "$cos",
        payload: { _tag: "Decline", reason: "The compiler catches these" },
      },
      { expect: { states: { $r: "closed", $o: "designing" } } },
    )
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: project });
  const observation = {
    before: "2 reopens in ten changes",
    after: "0 reopens in ten comparable changes",
    evidence: finding.evidence,
    reason,
    sampleSize: 10,
  };
  const retroRow = {
    ...expected,
    action: null,
    state: "closed",
    category: "process",
    empiricalEvidence: null,
    layerShift: null,
    mode: "retro",
    repo: null,
  };
  const adoption = driveOutcome(delivery, {
    case: "$o",
    lead: "$lead",
    prefix: "ship",
    project,
    repo,
    head: "guard-head",
    from: "designing",
    to: "closed",
  })
    .answer(
      {
        case: "$i",
        seat: "$cos",
        payload: { _tag: "Inconclusive", ...observation, waitFor: ["$topic"] },
      },
      { expect: { states: { $i: "sampling" } } },
    )
    .answer(
      {
        case: "$topic",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Follow-up data arrived" },
      },
      { expect: { states: { $i: "measuring" } } },
    )
    .answer(
      { case: "$i", seat: "$cos", payload: { _tag: "Effective", ...observation } },
      { expect: { states: { $i: "closed" } } },
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: { _tag: "OpenOutcomeRetro", project, targetOutcome: "$o" },
      },
      {
        bind: { $target: bindChildOn("$a", "retro", "retro") },
        expect: { states: { $target: "analyzing" } },
      },
    )
    .answer(
      { case: "$target", seat: "$retro", payload: { _tag: "Clean", summary: "No findings" } },
      { expect: { result: { ok: false, code: "SEAT_NOT_ELIGIBLE" } } },
    )
    .bindSeat("$fresh", { binding: "case", role: "retro", case: "$target" })
    .answer({ case: "$target", seat: "$fresh", payload: { _tag: "Clean", summary: "No findings" } })
    .build();
  const garden = launch(
    "improvement-weeds",
    "The chief can accept measured reversible weeds under tiered approval",
    true,
  )
    .answer(
      { case: "$a", seat: "$cos", payload: { _tag: "OpenGarden", project, repo, mode: "weeds" } },
      { bind: { $g: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$gardener", { binding: "case", role: "gardener", case: "$g" })
    .answer({
      case: "$g",
      seat: "$gardener",
      payload: {
        ...finding,
        layerShift: "Review to type check",
        empiricalEvidence: "Two past duplicates rejected and the clean sample passed",
      },
    })
    .answer({ case: "$g", seat: "$gardener", payload: submitted })
    .answer(
      { case: "$g", seat: "$cos", payload: { _tag: "AcceptHygiene", reason } },
      {
        bind: { $i: bindChildOn("$a", "improvement", "chief-of-staff") },
        expect: { states: { $g: "closed", $i: "delivering" } },
      },
    )
    .build();
  const challenge = launch(
    "improvement-challenge",
    "A challenge requires a prompt and user approval even under tiered delegation. A deferred review returns when its dependency ends",
    true,
  )
    .answer(
      { case: "$a", seat: "$cos", payload: { _tag: "OpenChallenge", project, repo, prompt: "" } },
      invalid,
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: { _tag: "OpenChallenge", project, repo, prompt: "Halve the import count" },
      },
      { bind: { $g: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$gardener", { binding: "case", role: "gardener", case: "$g" })
    .answer({
      case: "$g",
      seat: "$gardener",
      payload: {
        ...finding,
        layerShift: "Review to type check",
        empiricalEvidence: "The sample passed",
      },
    })
    .answer(
      { case: "$g", seat: "$gardener", payload: submitted },
      { bind: { $topic: bindChildOn("$a", "conversation", "topic") } },
    )
    .answer(
      { case: "$g", seat: "$cos", payload: { _tag: "AcceptHygiene", reason } },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" } } },
    )
    .answer(
      { case: "$g", seat: "$cos", payload: { _tag: "Defer", after: ["$topic"], reason } },
      {
        bind: { $i: bindChildOn("$a", "improvement", "chief-of-staff") },
        expect: { states: { $i: "deferred" } },
      },
    )
    .answer(
      {
        case: "$topic",
        seat: "$cos",
        payload: {
          _tag: "AskNonReserved",
          operation: { _tag: "AcceptScope", project, scopeId: "$g" },
          brief: {
            headline: "Catch repeated imports",
            context: "Two duplicated inputs reached review.",
            ask: "Should we add the guard?",
            options: [
              { id: "guard", label: "Add guard", consequence: "Reject duplicates" },
              { id: "skip", label: "Wait", consequence: "Keep manual review" },
            ],
            recommendation: { optionId: "guard", reason },
            evidence: finding.evidence,
            urgency: "normal",
          },
        },
      },
      { bind: { $clarity: bindChildOn("$topic", "clarity") } },
    )
    .bindSeat("$reader", {
      binding: "case",
      role: "reviewer",
      case: "$clarity",
      labels: { rung: "cheap" },
    })
    .answer(
      { case: "$clarity", seat: "$reader", payload: CLARITY_CLEAR_ANSWER },
      { expect: { states: { $topic: "waiting-on-you" } } },
    )
    .answer({
      case: "$topic",
      seat: "$cos",
      payload: { _tag: "UserReply", reply: "Wait for a better result." },
    })
    .answer(
      { case: "$topic", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Consulted" } },
      { expect: { states: { $i: "due" } } },
    )
    .answer(
      {
        case: "$i",
        seat: "$cos",
        payload: { _tag: "Decline", reason: "The experiment did not meet the objective" },
      },
      { expect: { states: { $i: "declined" } } },
    )
    .build();
  return [
    { scenario: duplicate, fileName: "improvement-duplicate.scenario.json" },
    { scenario: challenge, fileName: "improvement-challenge.scenario.json" },
    { scenario: clean, fileName: "improvement-clean.scenario.json" },
    {
      scenario: adoption,
      fileName: "improvement-adoption.scenario.json",
      queryProofs: [
        {
          view: improvementHistory,
          args: { project },
          rows: [
            {
              ...retroRow,
              case: "c-000004",
              improvement: "c-000004",
              outcome: "c-000005",
              outcomeState: "closed",
              decision: "f-000041",
              proposal: "f-000026",
              reason,
              disposition: "accepted",
              result: "Effective",
              after: ["c-000003"],
              assessments: [
                { ...observation, fact: "f-000147", result: "Inconclusive" },
                { ...observation, fact: "f-000157", result: "Effective" },
              ],
            },
            {
              ...retroRow,
              case: "c-000002",
              key: "review",
              title: "Add a second review",
              improvement: null,
              outcome: null,
              outcomeState: null,
              decision: "f-000050",
              proposal: "f-000016",
              reason: "The compiler catches these",
              disposition: "declined",
            },
          ],
        },
      ],
    },
    {
      scenario: garden,
      fileName: "improvement-weeds.scenario.json",
      queryProofs: [
        {
          view: improvements,
          args: { project },
          rows: [
            {
              ...expected,
              action: "deliver",
              case: "c-000005",
              decision: "f-000035",
              disposition: "accepted",
              empiricalEvidence: "Two past duplicates rejected and the clean sample passed",
              improvement: "c-000004",
              layerShift: "Review to type check",
              mode: "weeds",
              outcome: "c-000005",
              outcomeState: "designing",
              proposal: "f-000018",
              reason,
              repo,
              state: "delivering",
            },
          ],
        },
      ],
    },
  ];
}
