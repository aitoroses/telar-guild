import { absent } from "telar/scenario";
import {
  DESIGN_SIZE_EVIDENCE,
  SIZE_REFERENCE,
  bindChild,
  cheapSeat,
  judgeAnswer,
  outcomeConfig,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "Switch PR sizing to prodChangedLines, retire sizeLimit, and add structured
// design and builder realStartCheck", updated for ADR 0110 (observed result.prod-size, hard 1,000
// cap, size-refused, required sizeReference and design-size evidence).

const PROJECT = "alpha";
const REPO = "alpha-svc";

const REAL_START = { command: "just check", result: "All checks passed from a fresh clone" };
const INVARIANTS = ["Every prod file stays under 1,000 lines"] as const;
const prodSizeOk = (head: string, maxLines = 1000, ok = true, attempt = "") => ({
  kind: "check" as const,
  check: "result.prod-size",
  args: { repo: REPO, head, maxLines, attempt },
  ok,
});

const design = (estimatedLines: number, extra: Readonly<Record<string, unknown>> = {}) => ({
  _tag: "Design",
  decisions: [],
  summary: "Count production lines when sizing a pull request",
  removes: "Removes the second size bound",
  plan: [{ title: "One change", estLines: estimatedLines }],
  estimatedLines,
  sizeReference: SIZE_REFERENCE,
  changeKind: "new-shape",
  invariants: [...INVARIANTS],
  outOfScope: ["Routing"],
  ...extra,
});

const built = (head: string, prodChangedLines: number, totalChangedLines: number) => ({
  _tag: "Built",
  decisions: [],
  repo: REPO,
  head,
  prodChangedLines,
  totalChangedLines,
  removedLines: 40,
  realStartCheck: REAL_START,
});

const withoutKey = (rec: Readonly<Record<string, unknown>>, key: string) =>
  Object.fromEntries(Object.entries(rec).filter(([k]) => k !== key));

function start(id: string, title: string) {
  return storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-16")],
    origin: { kind: "compiled-from-config", config: outcomeConfig([{ id: PROJECT }]) },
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
    });
}

const toBuilding = (id: string, title: string, estimatedLines = 240) =>
  start(id, title)
    .answer(
      { case: "$o1", seat: "$architect", payload: design(estimatedLines) },
      { expect: { states: { $o1: "shaped" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
      { expect: { states: { $o1: "building" } } },
    );

const refused = (path: string) => ({
  expect: {
    result: { ok: false, code: "INVALID_ANSWER_SHAPE", fields: [{ path, code: "missing" }] },
    states: { $o1: "designing" },
  },
});

export function buildOutcomeProdLinesProofScenarios(): readonly NamedScenarioFile[] {
  const designShape = start(
    "guild/story-16-design-invariants-out-of-scope",
    "Story 16: a design names its invariants and what is out of scope",
  )
    .answer(
      {
        case: "$o1",
        seat: "$architect",
        payload: withoutKey(design(240), "invariants"),
      },
      refused("/invariants"),
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: design(240, { invariants: [] }) },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "designing" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$architect", payload: design(240, { outOfScope: [] }) },
      {
        expect: {
          states: { $o1: "shaped" },
          data: {
            $o1: {
              invariants: [...INVARIANTS],
              outOfScope: [],
              approvedDesignSize: 1000,
              sizeLimit: absent,
            },
          },
        },
      },
    )
    .build();

  const testsDoNotCount = toBuilding(
    "guild/story-16-prod-lines-fit-tests-do-not-count",
    "Story 16: 400 production lines in a 1,600-line PR pass result.prod-size into reading",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-400", 400, 1600) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("head-400", 1000, true), {
      bind: { $r_rev: bindChild("reading", "reviewer") },
      expect: {
        states: { $o1: "reading" },
        data: {
          $o1: {
            head: "head-400",
            prodChangedLines: 400,
            totalChangedLines: 1600,
            realStartCheck: REAL_START,
            changedLines: absent,
          },
        },
      },
    })
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev",
        payload: {
          _tag: "Ready",
          findings: [],
          testFindings: [
            {
              test: { kind: "case", id: "t-1", title: "Snapshot of a constant" },
              kind: "padding",
              reason: "Guards no behavior and passes whatever the code does",
            },
          ],
          priorResolutions: [],
        },
      },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .build();

  const sizeRepairFindings = [
    {
      title: "Split PR into stacked parts",
      detail: "Trim or stack under 1,000 production lines before reading",
      evidence: [],
    },
  ];
  const prodOverBound = toBuilding(
    "guild/story-16-prod-lines-over-bound-judged",
    "Story 16: 1,100 observed production lines are refused into size-refused and Reopen hands lead findings to builder without touching priorFindings",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-1100", 1100, 1100) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("head-1100", 1000, false), {
      expect: {
        states: { $o1: "size-refused" },
        trail: {
          scope: "all",
          counts: [{ match: { kind: "case-opened", protocol: "reading" }, equals: 0 }],
        },
      },
    })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "Reopen",
          findings: sizeRepairFindings,
          recheck: "full",
          decisions: [],
        },
      },
      {
        expect: {
          states: { $o1: "building" },
          views: {
            $builder: {
              caseData: {
                $o1: {
                  sizeFindings: sizeRepairFindings,
                  priorFindings: [],
                },
              },
            },
          },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-600", 600, 600) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("head-600", 1000, true), {
      bind: { $r_rev: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading" } },
    })
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      {
        case: "$r_rev",
        seat: "$rev",
        payload: {
          _tag: "Ready",
          findings: [],
          testFindings: [],
          priorResolutions: [],
        },
      },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .build();

  const judgedDesign = (id: string, title: string) =>
    start(id, title)
      .answer(
        { case: "$o1", seat: "$architect", payload: design(1200) },
        {
          bind: { $ds: bindChild("design-size") },
          expect: { states: { $o1: "design-size-judging" } },
        },
      )
      .bindSeat("$ds_cheap", cheapSeat("$ds"))
      .answer(
        { case: "$ds", seat: "$ds_cheap", payload: judgeAnswer("one", DESIGN_SIZE_EVIDENCE) },
        { expect: { states: { $o1: "shaped" }, data: { $o1: { approvedDesignSize: 1200 } } } },
      )
      .answer(
        { case: "$o1", seat: "$lead", payload: { _tag: "Go", decisions: [] } },
        { expect: { states: { $o1: "building" } } },
      );

  const approvedFits = judgedDesign(
    "guild/story-16-approved-design-size-bounds-result",
    "Story 16: a design judged one at 1,200 lines passes result.prod-size at <= 1,000 production lines",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-900", 900, 3000) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("head-900", 1200, true), {
      bind: { $r_rev: bindChild("reading", "reviewer") },
      expect: { states: { $o1: "reading" } },
    })
    .build();

  const approvedExceeded = judgedDesign(
    "guild/story-16-approved-design-size-exceeded",
    "Story 16: a result over min(approvedDesignSize, 1,000) is refused into size-refused",
  )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-1201", 1201, 1201) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("head-1201", 1200, false), {
      expect: { states: { $o1: "size-refused" } },
    })
    .build();

  const builtShape = toBuilding(
    "guild/story-16-built-reports-counts-and-real-start",
    "Story 16: a Built result reports production and total lines and the real-start check",
  )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: withoutKey(built("head-a", 180, 360), "realStartCheck"),
      },
      {
        expect: {
          result: {
            ok: false,
            code: "INVALID_ANSWER_SHAPE",
            fields: [{ path: "/realStartCheck", code: "missing" }],
          },
          states: { $o1: "building" },
        },
      },
    )
    .answer(
      {
        case: "$o1",
        seat: "$builder",
        payload: {
          _tag: "Built",
          decisions: [],
          repo: REPO,
          head: "head-a",
          changedLines: 180,
          removedLines: 40,
        },
      },
      {
        expect: {
          result: { ok: false, code: "INVALID_ANSWER_SHAPE" },
          states: { $o1: "building" },
        },
      },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: built("head-a", 180, 360) },
      { expect: { states: { $o1: "result-sizing" } } },
    )
    .worldEvent(prodSizeOk("head-a", 1000, true), {
      expect: { states: { $o1: "reading" } },
    })
    .build();

  return [
    { fileName: "97-story-16-design-invariants.scenario.json", scenario: designShape },
    { fileName: "98-story-16-tests-do-not-count.scenario.json", scenario: testsDoNotCount },
    { fileName: "99-story-16-prod-over-bound.scenario.json", scenario: prodOverBound },
    { fileName: "100-story-16-approved-design-fits.scenario.json", scenario: approvedFits },
    { fileName: "101-story-16-approved-design-exceeded.scenario.json", scenario: approvedExceeded },
    { fileName: "102-story-16-built-shape.scenario.json", scenario: builtShape },
  ];
}
