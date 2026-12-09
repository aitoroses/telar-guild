import { testConfig, testConfigInput } from "../../config/index.ts";
import {
  READY_BREAK,
  SMALL_DESIGN,
  bindChild,
  outcomeConfig,
  prodSizeOk,
} from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

const input = testConfigInput();
const PROJECT = input.projects[0]?.id ?? "alpha";
const REPO = input.projects[0]?.repos[0]?.id ?? "alpha-repo";
const design = { _tag: "Design", ...SMALL_DESIGN, changeKind: "same-shape" } as const;
const go = { _tag: "Go", decisions: [] } as const;

const openOutcome = (title: string) => ({
  protocol: "outcome" as const,
  scope: PROJECT,
  data: {
    project: PROJECT,
    title,
    doneWhen: "Checks green and observed",
    subtraction: "Remove superseded code path",
  },
});

const built = (head: string) => ({
  _tag: "Built" as const,
  repo: REPO,
  head,
  prodChangedLines: 20,
  totalChangedLines: 30,
  removedLines: 5,
  realStartCheck: { command: "just check", result: "passed" },
  decisions: [],
});

export function buildIdealExperienceScenarios(): readonly NamedScenarioFile[] {
  const limitedCfg = testConfig({ ...input, slots: { build: 2 } });
  const unlimitedCfg = testConfig(input);

  // 5 outcomes ready, slots.build = 2: 2 build, 3 wait in going (FIFO), and a reopened outcome
  // takes the next free build slot ahead of new outcomes still waiting in going.
  const fiveOutcomesFifoAndReopenPriority = storyScenario({
    id: scenarioId("guild/story-12-slot-build-five-outcomes-fifo-and-reopen-priority"),
    title:
      "Story 12: with slots.build at 2, 5 ready outcomes run 2 at a time in FIFO order and a reopened outcome jumps ahead of new ones",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: limitedCfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", openOutcome("Outcome 1"), { expect: { states: { $o1: "designing" } } })
    .open("$o2", openOutcome("Outcome 2"), { expect: { states: { $o2: "designing" } } })
    .open("$o3", openOutcome("Outcome 3"), { expect: { states: { $o3: "designing" } } })
    .open("$o4", openOutcome("Outcome 4"), { expect: { states: { $o4: "designing" } } })
    .open("$o5", openOutcome("Outcome 5"), { expect: { states: { $o5: "designing" } } })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .answer({ case: "$o1", seat: "$architect", payload: design })
    .answer({ case: "$o2", seat: "$architect", payload: design })
    .answer({ case: "$o3", seat: "$architect", payload: design })
    .answer({ case: "$o4", seat: "$architect", payload: design })
    .answer({ case: "$o5", seat: "$architect", payload: design })
    .answer(
      { case: "$o1", seat: "$lead", payload: go },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: go },
      { expect: { states: { $o2: "building" } } },
    )
    .answer({ case: "$o3", seat: "$lead", payload: go }, { expect: { states: { $o3: "going" } } })
    .answer({ case: "$o4", seat: "$lead", payload: go }, { expect: { states: { $o4: "going" } } })
    .answer(
      { case: "$o5", seat: "$lead", payload: go },
      {
        expect: {
          states: {
            $o1: "building",
            $o2: "building",
            $o3: "going",
            $o4: "going",
            $o5: "going",
          },
          debts: { $o3: {}, $o4: {}, $o5: {} },
        },
      },
    )
    .bindSeat("$b1", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    // $o1 finishes building -> slot frees -> $o3 (oldest in going) enters building.
    .answer({ case: "$o1", seat: "$b1", payload: built("head-o1-r1") })
    .worldEvent(prodSizeOk(REPO, "head-o1-r1"), {
      bind: { $r1: bindChild("reading", "reviewer") },
      expect: {
        states: {
          $o1: "reading",
          $o2: "building",
          $o3: "building",
          $o4: "going",
          $o5: "going",
        },
      },
    })
    .bindSeat("$rev1", { binding: "case", role: "reviewer", case: "$r1" })
    .answer(
      { case: "$r1", seat: "$rev1", payload: READY_BREAK },
      { expect: { states: { $r1: "ready" } } },
    )
    // Lead reopens $o1 while $o2 and $o3 occupy both build slots -> $o1 waits in reopening.
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "Reopen",
          findings: [{ title: "Missing edge case", detail: "Handle empty input", evidence: [] }],
          recheck: "reviewer",
          decisions: [],
        },
      },
      {
        expect: {
          states: {
            $o1: "reopening",
            $o2: "building",
            $o3: "building",
            $o4: "going",
            $o5: "going",
          },
        },
      },
    )
    // $o2 finishes building -> reopened $o1 takes the slot ahead of $o4 and $o5.
    .answer({ case: "$o2", seat: "$b2", payload: built("head-o2-r1") })
    .worldEvent(prodSizeOk(REPO, "head-o2-r1"), {
      expect: {
        states: {
          $o1: "building",
          $o2: "reading",
          $o3: "building",
          $o4: "going",
          $o5: "going",
        },
      },
    })
    // $o3 finishes building -> $o4 enters building ahead of $o5 (FIFO).
    .bindSeat("$b3", { binding: "case", role: "builder", case: "$o3" })
    .answer({ case: "$o3", seat: "$b3", payload: built("head-o3-r1") })
    .worldEvent(prodSizeOk(REPO, "head-o3-r1"), {
      expect: {
        states: {
          $o1: "building",
          $o2: "reading",
          $o3: "reading",
          $o4: "building",
          $o5: "going",
        },
      },
    })
    .build();

  // Unset slots.build -> unlimited concurrent builds.
  const buildSlotUnlimited = storyScenario({
    id: scenarioId("guild/story-12-slot-build-unlimited-when-unset"),
    title: "Story 12: when slots.build is unset, all outcomes sent to build enter building at once",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: unlimitedCfg },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", openOutcome("Unlimited 1"))
    .open("$o2", openOutcome("Unlimited 2"))
    .open("$o3", openOutcome("Unlimited 3"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: PROJECT })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: PROJECT,
    })
    .answer({ case: "$o1", seat: "$architect", payload: design })
    .answer({ case: "$o2", seat: "$architect", payload: design })
    .answer({ case: "$o3", seat: "$architect", payload: design })
    .answer({ case: "$o1", seat: "$lead", payload: go })
    .answer({ case: "$o2", seat: "$lead", payload: go })
    .answer(
      { case: "$o3", seat: "$lead", payload: go },
      { expect: { states: { $o1: "building", $o2: "building", $o3: "building" } } },
    )
    .build();

  // Generic telar wait: builder waits on a sibling outcome, cycle is rejected, and closing the
  // awaited outcome clears the wait automatically without any per-shape Await variant.
  const genericWaitAndCycleRejection = storyScenario({
    id: scenarioId("guild/story-12-generic-wait-and-cycle-rejection"),
    title:
      "Story 12: telar generic wait parks a building outcome until its target ends and rejects wait cycles",
    stories: [storyId("story-12")],
    origin: { kind: "compiled-from-config", config: outcomeConfig([{ id: "beta" }]) },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", {
      protocol: "outcome",
      scope: "beta",
      data: {
        project: "beta",
        title: "Prerequisite outcome",
        doneWhen: "Lands first",
        subtraction: "None",
      },
    })
    .open("$o2", {
      protocol: "outcome",
      scope: "beta",
      data: {
        project: "beta",
        title: "Dependent outcome",
        doneWhen: "Lands second",
        subtraction: "None",
      },
    })
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: "beta" })
    .bindSeat("$architect", {
      binding: "field",
      role: "architect",
      field: "project",
      value: "beta",
    })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer({ case: "$o2", seat: "$architect", payload: design })
    .answer(
      { case: "$o2", seat: "$lead", payload: go },
      { expect: { states: { $o2: "building" } } },
    )
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .wait(
      {
        case: "$o2",
        seat: "$b2",
        targets: [{ kind: "case", case: "$o1" }],
        reason: "Needs prerequisite outcome to finish",
      },
      {
        expect: {
          states: { $o2: "building" },
          trail: { contains: [{ kind: "case-wait-recorded", case: "$o2" }] },
        },
      },
    )
    // Mutual wait cycle is rejected by telar with WAIT_CYCLE.
    .wait(
      {
        case: "$o1",
        seat: "$architect",
        targets: [{ kind: "case", case: "$o2" }],
        reason: "Circular wait",
      },
      {
        expect: {
          result: { ok: false, code: "WAIT_CYCLE" },
        },
      },
    )
    // Withdrawing $o1 settles the wait on $o2 in the same batch.
    .answer(
      { case: "$o1", seat: "$cos", payload: { _tag: "Withdraw", reason: "No longer needed" } },
      {
        expect: {
          states: { $o1: "withdrawn", $o2: "building" },
          trail: { contains: [{ kind: "case-wait-cleared", case: "$o2" }] },
        },
      },
    )
    .build();

  return [
    {
      fileName: "702-story-12-slot-build-five-outcomes-fifo-and-reopen-priority.scenario.json",
      scenario: fiveOutcomesFifoAndReopenPriority,
    },
    {
      fileName: "703-story-12-slot-build-unlimited-when-unset.scenario.json",
      scenario: buildSlotUnlimited,
    },
    {
      fileName: "704-story-12-generic-wait-and-cycle-rejection.scenario.json",
      scenario: genericWaitAndCycleRejection,
    },
  ];
}
