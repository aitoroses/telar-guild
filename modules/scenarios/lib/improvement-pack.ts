import { testConfig } from "../../config/index.ts";
import {
  deliveryBudget,
  improvements,
  improvementHistory,
  investigationCost,
  type objectives,
  retroParticipations,
} from "../../queries/index.ts";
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
const pair = {
  key: finding.key,
  revision: "abc1234",
  task: "Review a duplicate import",
  change: "Point to the duplicate check",
  expected: "Reject and cite the offending import",
  baseline: { grade: "miss", reason: "Accepted without checking", elapsedMs: 200 },
  candidate: { grade: "match", reason: "Cited both lines and rejected", usd: 0.01 },
  evidence: finding.evidence,
} as const;
const trial = { _tag: "Trial", ...pair } as const;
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
const noChild = { scope: "step", absent: [{ kind: "case-opened" }] } as const;
const invalid = { expect: { result: { ok: false, code: "INVALID_ANSWER_SHAPE" } } } as const;
const launch = (id: string, title: string, tiered = false, participation = false) =>
  storyScenario({
    id: scenarioId("guild/" + id),
    title,
    stories: [storyId(tiered ? "story-64" : "story-63")],
    origin: {
      kind: "compiled-from-config",
      config: testConfig({
        retro: {
          maxProposals: 2,
          ...(participation ? { participation: "all" as const } : { interviews: false }),
        },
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
  observations: [],
  observationReason: null,
  at: 1767225600000,
  category: null,
  project,
  result: null,
  ritual: "c-000003",
  run: "c-000002",
};
export function improvementScenarios(
  guildObjectives: ReturnType<typeof objectives>,
): readonly NamedScenarioFile[] {
  const recorded = (id: string) =>
    launch(id, "A builder finishes a turn while delivery continues", false, true)
      .open("$o", {
        protocol: "outcome",
        scope: project,
        data: {
          project,
          title: "Add a check",
          doneWhen: "Catch duplicates",
          subtraction: "Remove manual check",
        },
      })
      .bindSeat("$builder", { binding: "case", role: "builder", case: "$o" })
      .runnerReport({
        seat: "$builder",
        report: {
          ref: "run",
          state: "idle",
          work: [
            {
              id: "w1",
              startedAt: "2026-01-01T00:00:00Z",
              endedAt: "2026-01-01T00:00:01Z",
              evidence: { readings: { usd: 1 }, readingsScope: "turn" },
            },
          ],
        },
      });
  const fact = "f-000013";
  const participationAnswer = {
    _tag: "OpenParticipationRetro",
    project,
    targetOutcome: "c-000002",
    targetWork: fact,
  } as const;
  const inspected = recorded("improvement-participation")
    .answer(
      { case: "$a", seat: "$cos", payload: participationAnswer },
      { bind: { $r: bindChildOn("$a", "retro", "retro") } },
    )
    .bindSeat("$retro", { binding: "case", role: "retro", case: "$r" })
    .answer({
      case: "$r",
      seat: "$retro",
      payload: {
        _tag: "InterviewNote",
        question: "How did you start?",
        recollection: "Read the assignment",
        verification: "Consistent with scope",
        evidence: [{ kind: "fact", id: fact, title: "Turn" }],
      },
    })
    .answer(
      {
        case: "$r",
        seat: "$retro",
        payload: {
          _tag: "Clean",
          summary: "No supported change",
          report: {
            basis: "interview",
            environment: "Checks discoverable",
            assignment: "Scope clear",
            project: "No source snapshot",
            evidence: [{ kind: "fact", id: fact, title: "Completed turn" }],
          },
        },
      },
      { expect: { states: { $r: "closed", $o: "designing" } } },
    )
    .build();
  const clean = openRetro(
    "improvement-clean",
    "Paired trials stay on each investigation without triage",
  )
    .answer(
      {
        case: "$r",
        seat: "$retro",
        payload: {
          _tag: "InterviewNote",
          question: "What happened?",
          recollection: "Done",
          verification: "Consistent",
          evidence: finding.evidence,
        },
      },
      invalid,
    )
    .answer({ case: "$r", seat: "$retro", payload: { ...trial, evidence: [] } }, invalid)
    .answer(
      { case: "$r", seat: "$retro", payload: trial },
      {
        expect: {
          states: { $r: "analyzing" },
          caseData: { $r: { trials: [{ ...pair, fact: "f-000013" }], observations: [] } },
        },
      },
    )
    .answer(
      { case: "$r", seat: "$retro", payload: { _tag: "Clean", summary: "No recurring problems" } },
      { expect: { states: { $r: "closed" }, trail: noChild } },
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: { _tag: "OpenGarden", project, repo, mode: "no-prose" },
      },
      { bind: { $g: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$gardener", { binding: "case", role: "gardener", case: "$g" })
    .answer(
      {
        case: "$g",
        seat: "$gardener",
        payload: { ...trial, candidate: { ...pair.candidate, elapsedMs: -1 } },
      },
      invalid,
    )
    .answer({
      case: "$g",
      seat: "$gardener",
      payload: { ...trial, candidate: { grade: "unknown", reason: "Missing fixture" } },
    })
    .answer(
      {
        case: "$g",
        seat: "$gardener",
        payload: { _tag: "Clean", summary: "Unscored due to missing fixture" },
      },
      { expect: { states: { $g: "closed" } } },
    )
    .answer(
      { case: "$a", seat: "$cos", payload: { _tag: "OpenGarden", project, repo, mode: "garden" } },
      { bind: { $general: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$generalist", { binding: "case", role: "gardener", case: "$general" })
    .answer(
      {
        case: "$general",
        seat: "$generalist",
        payload: { _tag: "Clean", summary: "One clear path" },
      },
      { expect: { states: { $general: "closed" }, trail: noChild } },
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: {
          _tag: "OpenFocusedRetro",
          project,
          targetOutcome: "c-000999",
          prompt: "What changed?",
        },
      },
      { bind: { $focused: bindChildOn("$a", "retro", "retro") } },
    )
    .bindSeat("$analyst", { binding: "case", role: "retro", case: "$focused" })
    .answer(
      {
        case: "$focused",
        seat: "$analyst",
        payload: { _tag: "Clean", summary: "Already addressed" },
      },
      { expect: { states: { $focused: "reporting" }, trail: noChild } },
    )
    .answer(
      { case: "$focused", seat: "$cos", payload: { _tag: "Report", conclusion: "" } },
      invalid,
    )
    .answer(
      {
        case: "$focused",
        seat: "$cos",
        payload: { _tag: "Report", conclusion: "The correction covers this case" },
      },
      {
        expect: {
          states: { $focused: "closed" },
          caseData: {
            $focused: {
              summary: "Already addressed",
              conclusion: "The correction covers this case",
            },
          },
          trail: noChild,
        },
      },
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: { _tag: "OpenChallenge", project, repo, prompt: "Measure import cost" },
      },
      { bind: { $directed: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$reader", { binding: "case", role: "gardener", case: "$directed" })
    .answer(
      {
        case: "$directed",
        seat: "$reader",
        payload: { _tag: "Clean", summary: "No supported change" },
      },
      { expect: { states: { $directed: "reporting" }, trail: noChild } },
    )
    .answer(
      {
        case: "$directed",
        seat: "$cos",
        payload: { _tag: "Report", conclusion: "No isolated measurement" },
      },
      { expect: { states: { $directed: "closed" }, trail: noChild } },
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
  const accepted = (id: string, title: string) =>
    openRetro(id, title)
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
  const delivery = accepted(
    "improvement-adoption",
    "The chief considers the highest priority proposal first and needs evidence of approval to order work",
  );
  const retry = {
    case: "$i",
    seat: "$cos",
    payload: { ...approved, _tag: "RetryDelivery" },
  } as const;
  const replacement = (id: string, title: string) =>
    accepted(id, title)
      .answer(retry, { expect: { result: { ok: false, code: "OPEN_CHILDREN_REMAIN" } } })
      .withdraw(
        { case: "$o", seat: "$cos", reason: "Premature order" },
        { expect: { phases: { $o: "cancelled" }, states: { $i: "delivering" } } },
      )
      .answer(
        {
          ...retry,
          payload: {
            ...retry.payload,
            decisions: [{ decision: "Retry", why: reason, evidence: [] }],
          },
        },
        { expect: { result: { ok: false, code: "MISSING_AUTHORIZATION_EVIDENCE" } } },
      )
      .answer(retry, {
        bind: { $next: { kind: "case", protocol: "outcome", forRole: "lead", index: -1 } },
        expect: {
          states: { $i: "redelivering", $next: "designing" },
          caseData: {
            $next: {
              project,
              title: finding.title,
              doneWhen: finding.doneWhen,
              subtraction: finding.subtraction,
            },
          },
        },
      });
  const recovered = driveOutcome(
    replacement(
      "improvement-retry",
      "An approved replacement goes through ordinary delivery before measurement",
    ),
    {
      case: "$next",
      lead: "$lead",
      prefix: "replacement",
      project,
      repo,
      head: "new-head",
      from: "designing",
      to: "closed",
    },
  )
    .answer(
      {
        case: "$i",
        seat: "$cos",
        payload: { _tag: "AwaitEvidence", reason: "Await a comparable change" },
      },
      { expect: { states: { $i: "observing" } } },
    )
    .build();
  const withdrawal = (id: string, title: string) =>
    replacement(id, title)
      .clock({ advanceMs: 120_000 })
      .withdraw({ case: "$next", seat: "$cos", reason: "Scope withdrawn" });
  const immediate = withdrawal(
    "improvement-withdrawal-instant",
    "Both views stop the clock as soon as the retry is withdrawn",
  ).build();
  const withdrawn = withdrawal(
    "improvement-withdrawn",
    "A second withdrawal awaits its disposition and stops accruing time",
  )
    .clock({ advanceMs: 3_600_000 })
    .build();
  const stopped = withdrawal(
    "improvement-stop",
    "A second withdrawal ends without measurement or another order",
  )
    .clock({ advanceMs: 3_600_000 })
    .answer(
      {
        case: "$i",
        seat: "$cos",
        payload: { _tag: "EndUndelivered", reason: "No delivery remains" },
      },
      { expect: { states: { $i: "undelivered" } } },
    )
    .build();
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
  const parked = driveOutcome(delivery, {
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
      {
        case: "$i",
        seat: "$cos",
        payload: { _tag: "AwaitEvidence", reason: "Need more changes with imports" },
      },
      { expect: { states: { $i: "observing" } } },
    )
    .open("$later", {
      protocol: "outcome",
      scope: project,
      data: {
        project,
        title: "Reorganize imports",
        doneWhen: "Imports checked",
        subtraction: "Remove old imports",
      },
    });
  const reading = { observation: "Duplicate caught before review", evidence: finding.evidence };
  const adoption = driveOutcome(parked, {
    case: "$later",
    lead: "$lead",
    prefix: "later",
    project,
    repo,
    head: "later-head",
    from: "designing",
    to: "closed",
  })
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: { _tag: "OpenOutcomeRetro", project, targetOutcome: "$later" },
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
    .answer({
      case: "$target",
      seat: "$fresh",
      payload: {
        _tag: "Observe",
        improvement: "$i",
        sample: "$o",
        observation: "Delivery itself must not count",
        evidence: finding.evidence,
      },
    })
    .answer({
      case: "$target",
      seat: "$fresh",
      payload: { _tag: "Observe", improvement: "$i", sample: "$later", ...reading },
    })
    .answer(
      { case: "$target", seat: "$fresh", payload: { _tag: "Clean", summary: "No new proposals" } },
      { expect: { states: { $i: "observing", $target: "closed" } } },
    )
    .answer(
      { case: "$i", seat: "$cos", payload: { _tag: "Effective", ...observation } },
      { expect: { states: { $i: "closed" } } },
    )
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
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: {
          _tag: "OpenSourceChallenge",
          project,
          repo,
          prompt: "Explain the import cost",
          source: { revision: "a".repeat(40), files: [{ path: "src/index.ts", line: 12 }] },
        },
      },
      { bind: { $source: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$readerGarden", { binding: "case", role: "gardener", case: "$source" })
    .answer(
      {
        case: "$source",
        seat: "$readerGarden",
        payload: { _tag: "Blocked", summary: "Source unavailable" },
      },
      { expect: { states: { $source: "blocked" } } },
    )
    .answer(
      { case: "$source", seat: "$cos", payload: { _tag: "Cancel", reason: "Revision is missing" } },
      { expect: { states: { $source: "cancelled" } } },
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: {
          _tag: "OpenFocusedRetro",
          project,
          targetOutcome: "c-000999",
          prompt: "Which review decision changed?",
        },
      },
      { bind: { $focused: bindChildOn("$a", "retro", "retro") } },
    )
    .bindSeat("$analyst", { binding: "case", role: "retro", case: "$focused" })
    .answer(
      {
        case: "$focused",
        seat: "$analyst",
        payload: { _tag: "Blocked", summary: "No visible outcome" },
      },
      { expect: { states: { $focused: "blocked" } } },
    )
    .answer(
      {
        case: "$focused",
        seat: "$cos",
        payload: { _tag: "Cancel", reason: "Outside the visible window" },
      },
      { expect: { states: { $focused: "cancelled" } } },
    )
    .answer(
      {
        case: "$a",
        seat: "$cos",
        payload: {
          _tag: "OpenChallenge",
          project,
          repo,
          prompt: "Report only on duplicate imports",
        },
      },
      { bind: { $report: bindChildOn("$a", "garden", "gardener") } },
    )
    .bindSeat("$reporter", { binding: "case", role: "gardener", case: "$report" })
    .answer({
      case: "$report",
      seat: "$reporter",
      payload: {
        ...finding,
        layerShift: "Review to type check",
        empiricalEvidence: "Two reopens",
      },
    })
    .answer(
      { case: "$report", seat: "$reporter", payload: submitted },
      { bind: { $ritual: bindChildOn("$a", "conversation", "topic") } },
    )
    .answer(
      {
        case: "$report",
        seat: "$cos",
        payload: { _tag: "Decline", reason: "Report delivered. No further work requested." },
      },
      { expect: { states: { $report: "closed" } } },
    )
    .answer(
      {
        case: "$ritual",
        seat: "$cos",
        payload: { _tag: "CloseRequest", reason: "Report delivered" },
      },
      { expect: { states: { $report: "closed", $ritual: "closed" } } },
    )
    .build();
  const budgetRow = {
    elapsedMs: 120_000,
    knownUsd: null,
    limitReason: "",
    maxCostUsd: null,
    maxElapsedMinutes: null,
    maxReopenRounds: null,
    mode: "unconfigured",
    project,
    reopens: 0,
    root: "c-000005",
    state: "designing",
    turns: 0,
    unknownTurns: 0,
  };
  const objectiveRow = (next: string) => ({
    acceptance: finding.doneWhen,
    at: 1_767_225_720_000,
    attempts: 2,
    elapsedMs: 120_000,
    evidence: "f-000072",
    interrupted: 0,
    knownUsd: null,
    maxCostUsd: null,
    maxElapsedMinutes: null,
    maxReopenRounds: null,
    next,
    objective: finding.title,
    project,
    reopens: 0,
    risk: "stopped attempt",
    root: "c-000005",
    spec: null,
    state: "designing",
    unknownTurns: 0,
  });
  const withdrawalProofs = (next: string) =>
    [
      { view: deliveryBudget, args: { case: "all" }, rows: [budgetRow] },
      {
        view: investigationCost,
        args: { case: "c-000002" },
        rows: [
          {
            run: "c-000002",
            turns: 0,
            unknownTurns: 0,
            sharedTurns: 0,
            linkedUsd: null,
            wholeTurnsUsd: null,
          },
        ],
      },
      { view: guildObjectives, args: {}, rows: [objectiveRow(next)] },
    ] as const;
  const pending = withdrawalProofs("chief-of-staff: reconcile disposition");
  return [
    {
      scenario: recorded("improvement-participation-due").build(),
      fileName: "improvement-participation-due.scenario.json",
      queryProofs: [
        {
          view: retroParticipations,
          args: {},
          rows: [
            {
              case: "c-000001",
              project,
              role: "builder",
              seat: "s-000002",
              outcome: "c-000002",
              fact,
              signal: "idle",
              answer: participationAnswer,
            },
          ],
        },
      ],
    },
    {
      scenario: inspected,
      fileName: "improvement-participation.scenario.json",
      queryProofs: [{ view: retroParticipations, args: {}, rows: [] }],
    },
    { scenario: duplicate, fileName: "improvement-duplicate.scenario.json" },
    { scenario: challenge, fileName: "improvement-challenge.scenario.json" },
    {
      scenario: clean,
      fileName: "improvement-clean.scenario.json",
      queryProofs: [{ view: improvements, args: { project }, rows: [] }],
    },
    { scenario: recovered, fileName: "improvement-retry.scenario.json" },
    {
      scenario: immediate,
      fileName: "improvement-withdrawal-instant.scenario.json",
      queryProofs: pending,
    },
    {
      scenario: withdrawn,
      fileName: "improvement-withdrawn.scenario.json",
      queryProofs: pending,
    },
    {
      scenario: stopped,
      fileName: "improvement-stop.scenario.json",
      queryProofs: [
        { view: improvements, args: { project }, rows: [] },
        ...withdrawalProofs("final stop (undelivered)"),
      ],
    },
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
              observationReason: "Need more changes with imports",
              observations: [
                { ...reading, improvement: "c-000004", sample: "c-000007", fact: "f-000278" },
              ],
              after: ["c-000003"],
              assessments: [
                { ...observation, fact: "f-000154", result: "Inconclusive" },
                { ...observation, fact: "f-000291", result: "Effective" },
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
