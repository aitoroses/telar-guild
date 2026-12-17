import type { ScenarioBuilder, TelarScenarioV1 } from "telar/scenario";
import { deliveryReviews } from "../../queries/index.ts";
import { bindChild, driveOutcome, type outcomeConfig } from "./outcome-template.ts";
import { PART_ONE_REVIEW, startDesignSplit } from "./outcome-split-helpers.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

type Cfg = ReturnType<typeof outcomeConfig>;
const PROJECT = "beta";
const CLOSE_REFUSED = {
  expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "waiting-parts" } },
} as const;
const close = {
  case: "$o1",
  seat: "$lead",
  payload: { _tag: "Close", prune: "Split parent" },
} as const;
// Evidence left empty: the recorded decision names both cases through its replacement field.
const REPLACED = {
  decision: "Part two was delivered by the outcome re-ordered in its place",
  why: "Part two was withdrawn and its work re-ordered as its own outcome",
  evidence: [],
} as const;
const replacePart = {
  case: "$o1",
  seat: "$lead",
  payload: {
    _tag: "ReplacePart",
    replacement: { part: "$p2", by: "$r" },
    decisions: [REPLACED],
  },
} as const;

// A split parent with part one closed and part two withdrawn, plus a separate root outcome $r
// that re-orders part two's work outside the parent. Close is refused before any replacement.
function withdrawnPartSplit(id: string, title: string, cfg: Cfg) {
  const split = startDesignSplit(id, title, ["story-23"], cfg, PROJECT)
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part one",
          doneWhen: "Done",
          after: [],
        },
      },
      { bind: { $p1: bindChild("outcome") } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "SplitPart",
          decisions: [],
          title: "Part two",
          doneWhen: "Done",
          after: [],
        },
      },
      { bind: { $p2: bindChild("outcome") } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "SplitDone" } },
      { expect: { states: { $o1: "waiting-parts" } } },
    );
  return driveOutcome(split, {
    case: "$p1",
    lead: "$lead",
    prefix: "p1",
    project: PROJECT,
    head: "head-p1",
    from: "designing",
    to: "closed",
    reviewerPayload: PART_ONE_REVIEW,
  })
    .cancel(
      { case: "$p2", reason: "Part two re-ordered as its own outcome" },
      { expect: { phases: { $p2: "cancelled" } } },
    )
    .open(
      "$r",
      {
        protocol: "outcome",
        scope: PROJECT,
        data: {
          project: PROJECT,
          title: "Part two, re-ordered",
          doneWhen: "Part two's work delivered",
          subtraction: "Remove superseded legacy module",
        },
      },
      { expect: { states: { $r: "designing" } } },
    )
    .answer(close, CLOSE_REFUSED);
}

const driveReplacementClosed = <
  C extends Record<string, string>,
  S extends { readonly $lead: "lead" } & Record<string, string>,
>(
  b: ScenarioBuilder<C, S>,
) =>
  driveOutcome(b, {
    case: "$r",
    lead: "$lead",
    prefix: "r",
    project: PROJECT,
    head: "head-r",
    from: "designing",
    to: "closed",
  });

export function buildOutcomeSplitReplaceScenarios(cfg: Cfg): readonly NamedScenarioFile[] {
  const replacedByClosed: TelarScenarioV1 = driveReplacementClosed(
    withdrawnPartSplit(
      "guild/story-23-withdrawn-part-replaced-by-closed-outcome",
      "Story 23: a withdrawn part replaced by a closed outcome counts toward parts-done after ReplacePart",
      cfg,
    ),
  )
    .answer(replacePart, {
      expect: {
        states: { $o1: "waiting-parts" },
        data: {
          $o1: {
            partReplacements: [{ part: "$p2", by: "$r" }],
            decisions: [
              { fact: "f-000007", role: "architect", decisions: [] },
              { fact: "f-000020", role: "lead", decisions: [] },
              { fact: "f-000026", role: "lead", decisions: [] },
              {
                fact: "f-000234",
                role: "lead",
                decisions: [REPLACED],
                replacement: { part: "$p2", by: "$r" },
              },
            ],
          },
        },
      },
    })
    .answer(close, { expect: { states: { $o1: "closed" } } })
    .build();

  const withoutReplacement: TelarScenarioV1 = driveReplacementClosed(
    withdrawnPartSplit(
      "guild/story-23-withdrawn-part-without-replacement",
      "Story 23: a withdrawn part with no recorded replacement refuses parts-done even when a closed outcome did its work, and AbandonParts stays the exit",
      cfg,
    ),
  )
    .answer(close, CLOSE_REFUSED)
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "AbandonParts", reason: "No replacement" } },
      {
        expect: {
          states: { $o1: "abandoned" },
          trail: {
            contains: [
              {
                kind: "message-recorded",
                case_id: "$o1",
                message_kind: "attempt-stopped",
                to_role: "chief-of-staff",
              },
            ],
          },
        },
      },
    )
    .build();

  const replacedByOpen: TelarScenarioV1 = withdrawnPartSplit(
    "guild/story-23-withdrawn-part-replaced-by-open-outcome",
    "Story 23: a recorded replacement that has not closed refuses parts-done, also once it is withdrawn",
    cfg,
  )
    .answer(replacePart, { expect: { states: { $o1: "waiting-parts", $r: "designing" } } })
    .answer(close, CLOSE_REFUSED)
    .cancel(
      { case: "$r", reason: "Replacement withdrawn" },
      { expect: { phases: { $r: "cancelled" } } },
    )
    .answer(close, CLOSE_REFUSED)
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "AbandonParts", reason: "Not delivered" } },
      {
        expect: {
          states: { $o1: "abandoned" },
          trail: {
            contains: [
              {
                kind: "message-recorded",
                case_id: "$o1",
                message_kind: "attempt-stopped",
                to_role: "chief-of-staff",
              },
            ],
          },
        },
      },
    )
    .build();

  return [
    {
      fileName: "756-story-23-withdrawn-part-replaced-by-closed-outcome.scenario.json",
      scenario: replacedByClosed,
      queryProofs: [
        {
          view: deliveryReviews,
          args: { case: "c-000003" },
          rows: [
            {
              part: "c-000003",
              attempts: 2,
              rounds: 1,
              rejected: 0,
              interrupted: 0,
              extraReopenUsed: "none",
              interruptedRound: "none",
            },
          ],
        },
      ],
    },
    {
      fileName: "757-story-23-withdrawn-part-without-replacement.scenario.json",
      scenario: withoutReplacement,
    },
    {
      fileName: "758-story-23-withdrawn-part-replaced-by-open-outcome.scenario.json",
      scenario: replacedByOpen,
    },
  ];
}
