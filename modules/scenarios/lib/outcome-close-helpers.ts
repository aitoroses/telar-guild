import { REDESIGN_REASON } from "./delivery-decisions.ts";
import type { ScenarioBuilder, TelarScenarioV1 } from "telar/scenario";
import {
  FINDING,
  FULL_READING_BIND,
  PROOF_ANSWER,
  REOPEN_BREAK,
  REOPEN_BREAK_STILL_OPEN,
  SMALL_DESIGN,
  bindChild,
  buildResult,
  driveOutcome,
  driveReadingRound,
  driveToBuilding,
  driveToProving,
  type OutcomeSeats,
  type ReadingCases,
} from "./outcome-template.ts";

import { NO_FACTS } from "./outcome-checks.ts";

export function driveDesignReopen<
  C extends Record<string, string>,
  S extends Record<string, string>,
>(
  b: ScenarioBuilder<C, S>,
  o: {
    readonly case: keyof C & string;
    readonly lead: keyof S & string;
    readonly architect: keyof S & string;
    readonly prefix: string;
    readonly reopen?: boolean;
  },
): ScenarioBuilder<C, S> {
  return b.withScope(
    o.prefix,
    { cases: { $c: o.case }, seats: { $lead: o.lead, $architect: o.architect } },
    (sub) => {
      const shaped = sub.answer(
        { case: "$c", seat: "$architect", payload: { _tag: "Design", ...SMALL_DESIGN } },
        { expect: { states: { $c: "shaped" } } },
      );
      return o.reopen === false
        ? shaped
        : shaped.answer(
            {
              case: "$c",
              seat: "$lead",
              payload: { _tag: "ReopenDesign", decisions: REDESIGN_REASON, findings: [FINDING] },
            },
            { expect: { states: { $c: "designing" } } },
          );
    },
  );
}

export type ReopenRoundSeats = OutcomeSeats & { readonly $rev1: "reviewer" };
export type LastRoundCases = ReadingCases & { readonly $rl_rev: "reading" };
export type LastRoundSeats = ReopenRoundSeats & { readonly $revl: "reviewer" };

export function reopenFirstRound(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
): ScenarioBuilder<ReadingCases, ReopenRoundSeats> {
  return b
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer({ case: "$r_rev", seat: "$rev1", payload: REOPEN_BREAK })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    );
}

export function readLastRound(
  b: ScenarioBuilder<ReadingCases, ReopenRoundSeats>,
  repo: string,
  head: string,
): ScenarioBuilder<LastRoundCases, LastRoundSeats> {
  return b
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult(repo, head) },
      {
        bind: { $rl_rev: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$revl", { binding: "case", role: "reviewer", case: "$rl_rev" });
}

export function driveOneReopen(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  repo: string,
  head2: string,
): ScenarioBuilder<LastRoundCases, LastRoundSeats> {
  return readLastRound(reopenFirstRound(b), repo, head2);
}

export function driveTwoReopens(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  repo: string,
  head2: string,
  head3: string,
): ScenarioBuilder<LastRoundCases, LastRoundSeats> {
  const afterR2 = driveReadingRound(reopenFirstRound(b), {
    case: "$o1",
    lead: "$lead",
    builder: "$builder",
    prefix: "r2",
    repo,
    head: head2,
    reviewerPayload: REOPEN_BREAK_STILL_OPEN,
    afterReading: "reopen",
    expectReading: true,
  });
  return readLastRound(afterR2, repo, head3);
}

export function openSecondOutcome(
  b: ScenarioBuilder<ReadingCases, OutcomeSeats>,
  project: string,
  head: string,
  afterMerge: "released" | "seen-checking",
): ScenarioBuilder<
  ReadingCases & { readonly $o2: "outcome" },
  OutcomeSeats & { readonly $lead2: "lead" }
> {
  return driveOutcome(
    b
      .open(
        "$o2",
        {
          protocol: "outcome",
          scope: project,
          data: {
            project,
            title: `Outcome for ${project}`,
            doneWhen: "Merged",
            subtraction: "Drop dead code",
          },
        },
        { expect: { states: { $o2: "designing" } } },
      )
      .bindSeat("$lead2", { binding: "field", role: "lead", field: "project", value: project }),
    {
      case: "$o2",
      lead: "$lead2",
      prefix: "o2",
      project,
      head,
      from: "designing",
      to: "released",
      afterMerge,
    },
  );
}

const STOP_QUESTION = "The builder's workspace is gone and the result cannot be built";
const stopPayload = (question: string) => ({ _tag: "Stop", question }) as const;
const closeRequest = (reason: string) => ({ _tag: "CloseRequest", reason }) as const;
const GRANT_EXTRA_REOPEN = { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" };
const noBuild = {
  _tag: "CannotBuild",
  question: "The measured saving is below the agreed minimum. End this attempt?",
  decisions: [
    {
      decision: "Remove the probes without opening a PR",
      why: "The best measured saving was 4 ms against a required 10 ms.",
      evidence: [{ kind: "file", id: "measurements.txt", title: "Timings" }],
    },
  ],
} as const;
const BUILDING_DEBTS = {
  builder: {
    shape: "outcome-build-result",
    variants: ["AlreadyMet", "Ask", "Built", "CannotBuild"],
  },
};
const STOPPED = { states: { $o1: "escalated" }, data: { $o1: { escalatedFrom: "building" } } };

export function stopScenarios(
  cfg: Parameters<typeof driveToBuilding>[0]["config"],
): Readonly<
  Record<
    | "endEscalation"
    | "grantExtraReopen"
    | "grantExtraDesignReopen"
    | "noNewLeadDebt"
    | "resumeKeepsFullReadings"
    | "refusedWithOpenEscalation",
    TelarScenarioV1
  >
> {
  // Binding the chief of staff is the last step in building, so it checks the debts there: the
  // builder owes its result, and the lead owes nothing, because Stop is an optional step.
  const toBuilding = (id: string, title: string) =>
    driveToBuilding({ id, title, stories: ["story-15"], config: cfg, project: "alpha" }).bindSeat(
      "$cos",
      { binding: "all", role: "chief-of-staff" },
      {
        expect: {
          states: { $o1: "building" },
          debts: { $o1: BUILDING_DEBTS },
          seatDebts: { $lead: [] },
        },
      },
    );

  const endEscalation = toBuilding(
    "guild/stop-building-end-escalation",
    "Story 15: the lead stops an outcome in building, and the chief of staff's EndEscalation closes it with no head, sizing or reading",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer(
      { case: "$esc", seat: "$cos", payload: closeRequest("The work cannot finish") },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "EndEscalation", reason: "The work cannot finish" },
      },
      {
        expect: {
          states: { $o1: "escalation-closed" },
          data: { $o1: { abandonedReason: "The work cannot finish" } },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 0 }],
            absent: [{ kind: "step-taken", case: "$o1", to: "submitted" }],
          },
        },
      },
    )
    .build();

  const grantExtraReopen = toBuilding(
    "guild/stop-building-grant-extra-reopen",
    "Story 15: GrantExtraReopen resumes a stopped build once, a second Stop then EndEscalation closes it, and a second grant is refused",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Resume the build") })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_REOPEN },
      {
        expect: {
          states: { $o1: "building" },
          debts: { $o1: BUILDING_DEBTS },
          seatDebts: { $lead: [] },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: stopPayload("The resumed build cannot finish either"),
      },
      { bind: { $esc2: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc2", seat: "$cos", payload: closeRequest("Stop here") })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_REOPEN },
      {
        expect: {
          result: { ok: false, code: "UNSATISFIED_NEED" },
          states: { $o1: "escalated" },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: { _tag: "EndEscalation", reason: "Stop here" } },
      {
        expect: {
          states: { $o1: "escalation-closed" },
          data: { $o1: { abandonedReason: "Stop here" } },
        },
      },
    )
    .build();

  const grantExtraDesignReopen = toBuilding(
    "guild/stop-building-grant-extra-design-reopen",
    "Story 15: GrantExtraDesignReopen answers a lead's Stop from building and returns the outcome to designing",
  )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload("The design's premise no longer holds") },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Redesign it") })
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraDesignReopen", findings: [FINDING] },
      },
      { expect: { states: { $o1: "designing" } } },
    )
    .build();

  const noNewLeadDebt = toBuilding(
    "guild/stop-building-no-new-lead-debt",
    "Story 15: the lead owes nothing before a builder reports a failed control and hands the decision to the chief",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: noBuild },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { ...STOPPED.states, $esc: "talking" },
          data: { ...STOPPED.data, $esc: { escalationQuestion: noBuild.question } },
          seatDebts: { $builder: [], $lead: [] },
        },
      },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Stop here") })
    .answer(
      { case: "$o1", seat: "$cos", payload: { _tag: "EndEscalation", reason: "Stop here" } },
      {
        expect: {
          states: { $o1: "escalation-closed" },
          trail: {
            scope: "all",
            absent: [
              { kind: "step-taken", case: "$o1", to: "submitted" },
              { kind: "case-opened", protocol: "reading" },
            ],
          },
        },
      },
    )
    .build();

  const refusedWithOpenEscalation = toBuilding(
    "guild/stop-building-refused-with-open-escalation",
    "Story 15: Stop is refused while an escalation the lead raised from consulting is still open",
  )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Ask",
          questions: [
            {
              id: "q1",
              prompt: "Keep the old route or drop it?",
              options: [
                { label: "Keep it", detail: "Leave the old route in place" },
                { label: "Drop it", detail: "Remove the old route" },
              ],
              multiSelect: false,
            },
          ],
        },
      },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $o1: "consulting" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LeadEscalation",
          title: "Old route",
          doneWhen: "Chief of staff decides",
          area: "alpha",
          question: "Is the old route still in use?",
        },
      },
      { bind: { $esc: bindChild("escalation") }, expect: { states: { $esc: "talking" } } },
    )
    .answer(
      {
        case: "$c1",
        seat: "$architect",
        payload: {
          _tag: "Answer",
          answers: [{ questionId: "q1", choice: ["Drop it"], text: "Nothing calls it" }],
          decisions: [],
        },
      },
      { expect: { states: { $o1: "building", $esc: "talking" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: noBuild },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "building" },
          trail: NO_FACTS,
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      {
        expect: {
          result: { ok: false, code: "OPEN_CHILDREN_REMAIN" },
          states: { $o1: "building" },
          trail: NO_FACTS,
        },
      },
    )
    .build();

  const resumeKeepsFullReadings = driveToProving({
    id: "guild/story-15-stopped-build-resume-keeps-full-readings",
    title:
      "Story 15: on a proven outcome, GrantExtraReopen with recheck reviewer resumes a stopped build without narrowing its readings, so the first result opens all three",
    stories: ["story-15"],
    config: cfg,
    project: "full",
  })
    .bindSeat("$ver_proof", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$ver_proof", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$o1", seat: "$lead", payload: stopPayload(STOP_QUESTION) },
      { bind: { $esc: bindChild("escalation") }, expect: STOPPED },
    )
    .answer({ case: "$esc", seat: "$cos", payload: closeRequest("Resume the build") })
    .answer(
      { case: "$o1", seat: "$cos", payload: GRANT_EXTRA_REOPEN },
      { expect: { states: { $o1: "building" }, data: { $o1: { readingScope: "full" } } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("full-svc", "head-resumed") },
      {
        bind: FULL_READING_BIND,
        expect: {
          states: {
            $o1: "reading",
            $r_arch: "reading-architect",
            $r_ver: "reading-verifier",
            $r_rev: "reading-reviewer",
          },
          trail: {
            scope: "step",
            counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 3 }],
          },
        },
      },
    )
    .build();

  return {
    resumeKeepsFullReadings,
    endEscalation,
    grantExtraReopen,
    grantExtraDesignReopen,
    noNewLeadDebt,
    refusedWithOpenEscalation,
  };
}
