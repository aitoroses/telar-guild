import {
  READING_BIND,
  READY_BREAK,
  bindChild,
  bindChildOn,
  driveToBuilding,
  driveToProving,
  driveToReading,
  outcomeConfig,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a case-bound seat's provider dialog becomes a consult, answered back into
// the dialog" (c-000268), written from its doneWhen, invariants and outOfScope before any build.
// A relayed dialog is the asking seat's own answer, so each scenario answers Ask as that seat.
// Every payload is spelled out here so the proof does not lean on fixtures the build changes.
//
// Invariants proved here:
// - A builder's question is owed by the architect, who may Forward it to the lead.
// - A verifier's or reviewer's question is owed by the lead, never the architect.
// - The asker owes nothing while its case is consulting.
// - An older consult never returns the asker's case for a newer question.
// - A doubt settled by the default answer rule ends as a Decision on Built, never as a consult.

const question = {
  id: "q1",
  prompt: "Speed up the slow guide script, or raise its test timeout?",
  options: [
    { label: "Speed up the script", detail: "Shorten what the slow test runs" },
    { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
  ],
  multiSelect: false,
} as const;

const ask = (interaction: string) => ({ _tag: "Ask", interaction, questions: [question] }) as const;

const ANSWER = {
  _tag: "Answer",
  answers: [{ questionId: "q1", choice: ["Speed up the script"] }],
  decisions: [
    {
      decision: "Speed up the script",
      why: "A slow test is shortened, never given a longer limit",
      evidence: [],
    },
  ],
} as const;
const FORWARD = { _tag: "Forward", decisions: [] } as const;
const CLOSE = { _tag: "Close", decisions: [] } as const;
const withdraw = (interaction: string) =>
  ({
    _tag: "Withdraw",
    interaction,
    resolution: "The User chose Speed up the script in the thread",
  }) as const;

const SPEED_UP = {
  decision: "Speed up verify-guide.sh",
  why: "Default answer rule: shorten a slow test, never raise the limit",
  evidence: [{ kind: "case", id: "c-000183", title: "The builder doubt the rule settles" }],
} as const;

const built = (repo: string, head: string, decisions: readonly unknown[] = []) => ({
  _tag: "Built",
  decisions,
  repo,
  head,
  prodChangedLines: 180,
  totalChangedLines: 360,
  removedLines: 60,
  realStartCheck: { command: "just check", result: "All checks passed from a fresh clone" },
});

const PROOF_ANSWER = {
  _tag: "Written",
  scenarios: [{ kind: "case", id: "proof-scenario-1", title: "Typed dispatch proof" }],
  checks: [
    {
      title: "Untyped request is refused",
      setup: "pnpm install --frozen-lockfile",
      command: "pnpm exec vitest run dispatch",
      expected: "1 passed, 0 failed",
    },
  ],
} as const;

const REFUSED = { result: { ok: false } } as const;

function builderAsksTwice(): NamedScenarioFile {
  const project = "kappa";
  const scenario = driveToBuilding({
    id: "guild/story-12-builder-ask-consult-forwarded-then-asked-again",
    title:
      "Story 12: a builder's relayed question opens a consult the architect owes and forwards to the lead, the answer returns the outcome to building, and a second question repeats the cycle",
    stories: ["story-12"],
    config: outcomeConfig([{ id: project }]),
    project,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_b1") },
      {
        bind: { $c1: bindChild("consult") },
        expect: {
          states: { $o1: "consulting", $c1: "asked" },
          data: {
            $o1: { consultFrom: "building" },
            $c1: {
              project,
              asker: "builder",
              owner: "architect",
              interaction: "pint_b1",
              questions: [question],
            },
          },
          seatDebts: { $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
        },
      },
    )
    // The lead does not answer a consult the architect owes.
    .answer({ case: "$c1", seat: "$lead", payload: ANSWER }, { expect: { ...REFUSED } })
    .answer(
      { case: "$c1", seat: "$architect", payload: FORWARD },
      {
        expect: {
          states: { $c1: "lead-asked", $o1: "consulting" },
          seatDebts: { $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
        },
      },
    )
    // Once forwarded, the architect no longer answers it.
    .answer({ case: "$c1", seat: "$architect", payload: ANSWER }, { expect: { ...REFUSED } })
    .answer(
      { case: "$c1", seat: "$lead", payload: ANSWER },
      {
        expect: {
          states: { $c1: "answered", $o1: "building" },
          data: { $c1: { answers: ANSWER.answers } },
        },
      },
    )
    // A second question opens a new consult; the answered one does not return the outcome.
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_b2") },
      {
        bind: { $c2: bindChild("consult") },
        expect: {
          states: { $o1: "consulting", $c1: "answered", $c2: "asked" },
          data: { $c2: { asker: "builder", owner: "architect", interaction: "pint_b2" } },
          seatDebts: { $builder: [{ case: "$o1", shape: "outcome-build-result" }] },
        },
      },
    )
    .answer(
      { case: "$c2", seat: "$architect", payload: ANSWER },
      { expect: { states: { $c2: "answered", $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: built(`${project}-svc`, "head-a") },
      {
        bind: READING_BIND,
        expect: {
          states: { $o1: "reading" },
          trail: {
            scope: "all",
            counts: [{ match: { kind: "case-opened", protocol: "consult" }, equals: 2 }],
          },
        },
      },
    )
    .build();
  return {
    fileName: "114-story-12-builder-ask-consult-forwarded-then-asked-again.scenario.json",
    scenario,
  };
}

function verifierAsksInProving(): NamedScenarioFile {
  const project = "lambda";
  const scenario = driveToProving({
    id: "guild/story-13-verifier-ask-in-proving-owed-by-lead",
    title:
      "Story 13: a verifier's relayed question while proving opens a consult the lead owes and the architect cannot answer, and its answer returns the outcome to proving",
    stories: ["story-13", "story-12"],
    config: outcomeConfig([{ id: project, overrides: { readers: "full" } }]),
    project,
  })
    .bindSeat("$ver", { binding: "case", role: "verifier", case: "$o1" })
    .answer(
      { case: "$o1", seat: "$ver", payload: ask("pint_v1") },
      {
        bind: { $c1: bindChild("consult") },
        expect: {
          states: { $o1: "consulting", $c1: "asked" },
          data: {
            $o1: { consultFrom: "proving" },
            $c1: { project, asker: "verifier", owner: "lead", interaction: "pint_v1" },
          },
          seatDebts: { $ver: [{ case: "$o1", shape: "proof-written" }] },
        },
      },
    )
    // Readers are blind: the architect neither answers nor forwards a reader's question.
    .answer({ case: "$c1", seat: "$architect", payload: ANSWER }, { expect: { ...REFUSED } })
    .answer({ case: "$c1", seat: "$architect", payload: FORWARD }, { expect: { ...REFUSED } })
    .answer(
      { case: "$c1", seat: "$lead", payload: ANSWER },
      { expect: { states: { $c1: "answered", $o1: "proving" } } },
    )
    .answer(
      { case: "$o1", seat: "$ver", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building" } } },
    )
    .build();
  return {
    fileName: "115-story-13-verifier-ask-in-proving-owed-by-lead.scenario.json",
    scenario,
  };
}

function reviewerAsksInReading(): NamedScenarioFile {
  const project = "mu";
  const scenario = driveToReading({
    id: "guild/story-14-reviewer-ask-in-reading-owed-by-lead",
    title:
      "Story 14: a reviewer's relayed question opens a consult on its reading that the lead owes and the architect cannot answer, and its answer returns the reading to the reviewer",
    stories: ["story-14", "story-12"],
    config: outcomeConfig([{ id: project }]),
    project,
  })
    .bindSeat("$rev", { binding: "case", role: "reviewer", case: "$r_rev" })
    .answer(
      { case: "$r_rev", seat: "$rev", payload: ask("pint_r1") },
      {
        bind: { $c1: bindChildOn("$r_rev", "consult") },
        expect: {
          states: { $o1: "reading", $r_rev: "consulting-reviewer", $c1: "asked" },
          data: { $c1: { project, asker: "reviewer", owner: "lead", interaction: "pint_r1" } },
          seatDebts: { $rev: [{ case: "$r_rev", shape: "break-reading" }] },
        },
      },
    )
    .answer({ case: "$c1", seat: "$architect", payload: ANSWER }, { expect: { ...REFUSED } })
    .answer(
      { case: "$c1", seat: "$lead", payload: ANSWER },
      { expect: { states: { $c1: "answered", $r_rev: "reading-reviewer" } } },
    )
    .answer(
      { case: "$r_rev", seat: "$rev", payload: READY_BREAK },
      { expect: { states: { $r_rev: "ready" } } },
    )
    .build();
  return {
    fileName: "116-story-14-reviewer-ask-in-reading-owed-by-lead.scenario.json",
    scenario,
  };
}

function builderWithdrawsThenAsksAgain(): NamedScenarioFile {
  const project = "nu";
  const scenario = driveToBuilding({
    id: "guild/story-12-builder-withdraw-and-older-consult-never-returns",
    title:
      "Story 12: a dialog answered in the thread first is withdrawn back to building, and closing that older consult never returns the outcome from a newer question",
    stories: ["story-12"],
    config: outcomeConfig([{ id: project }]),
    project,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_w1") },
      { bind: { $c1: bindChild("consult") }, expect: { states: { $o1: "consulting" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: withdraw("pint_w1") },
      { expect: { states: { $o1: "building", $c1: "asked" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: ask("pint_w2") },
      {
        bind: { $c2: bindChild("consult") },
        expect: { states: { $o1: "consulting", $c1: "asked", $c2: "asked" } },
      },
    )
    // The owner closes the moot consult; the outcome waits for the newer one.
    .answer(
      { case: "$c1", seat: "$architect", payload: CLOSE },
      { expect: { states: { $c1: "withdrawn", $c2: "asked", $o1: "consulting" } } },
    )
    .answer(
      { case: "$c2", seat: "$architect", payload: ANSWER },
      { expect: { states: { $c2: "answered", $o1: "building" } } },
    )
    .build();
  return {
    fileName: "117-story-12-builder-withdraw-and-older-consult-never-returns.scenario.json",
    scenario,
  };
}

function defaultRuleDecidesOnBuilt(): NamedScenarioFile {
  const project = "xi";
  const scenario = driveToBuilding({
    id: "guild/story-12-default-rule-doubt-ends-as-built-decision",
    title:
      "Story 12: a doubt the default answer rule settles ends as a Decision on the builder's Built, and no consult opens",
    stories: ["story-12"],
    config: outcomeConfig([{ id: project }]),
    project,
  })
    .answer(
      { case: "$o1", seat: "$builder", payload: built(`${project}-svc`, "head-a", [SPEED_UP]) },
      {
        bind: READING_BIND,
        expect: {
          states: { $o1: "reading" },
          data: {
            $o1: {
              decisions: [
                { role: "architect", decisions: [] },
                { role: "lead", decisions: [] },
                { role: "builder", decisions: [SPEED_UP] },
              ],
            },
          },
          trail: { scope: "all", absent: [{ kind: "case-opened", protocol: "consult" }] },
        },
      },
    )
    .build();
  return {
    fileName: "118-story-12-default-rule-doubt-ends-as-built-decision.scenario.json",
    scenario,
  };
}

export function buildOutcomeConsultProofScenarios(): readonly NamedScenarioFile[] {
  return [
    builderAsksTwice(),
    verifierAsksInProving(),
    reviewerAsksInReading(),
    builderWithdrawsThenAsksAgain(),
    defaultRuleDecidesOnBuilt(),
  ];
}
