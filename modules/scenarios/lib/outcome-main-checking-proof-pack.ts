import { GO } from "./delivery-decisions.ts";
import {
  FINDING,
  READY_BREAK,
  READY_BREAK_FIXED,
  SMALL_DESIGN,
  bindChild,
  bindChildOn,
  buildResult,
  driveReadingRound,
  driveToMerging,
  outcomeFixture,
} from "./outcome-template.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "an outcome waits for green CI on its merge commit", written from its
// doneWhen, invariants and outOfScope alone. After github.merged an outcome on a repo with CI
// waits in main-checking for ci.green at the merge commit. Green continues to today's released
// paths with no agent turn. Red gives main-failed, where the lead answers RetryCi, Reopen or,
// once a shared bound is reached, LoopEscalation. A repo without CI never waits there.

type At = "head" | "merge-commit";
const ci = (repo: string, head: string, at: At, ok: boolean, after = "") =>
  ({ kind: "check", check: "ci.green", args: { repo, head, after, at }, ok }) as const;
const merged = (repo: string, head: string) =>
  ({ kind: "check", check: "github.merged", args: { repo, head }, ok: true }) as const;
const released = (repo: string, head: string, attempt = "") =>
  ({ kind: "check", check: "release.published", args: { repo, head, attempt }, ok: true }) as const;
const awaitRelease = (repo: string, head: string, attempt = "") => ({
  check: "release.published",
  args: { repo, head, attempt },
});
const seen = (project: string, head: string) =>
  ({ kind: "check", check: "production.seen", args: { project, head }, ok: true }) as const;
const awaitMain = (repo: string, head: string, after = "") => ({
  check: "ci.green",
  args: { repo, head, after, at: "merge-commit" },
});
const step = (from: string, to: string) => ({ kind: "step-taken", case: "$o1", from, to }) as const;

const t = (m: number) => `2026-01-01T00:${String(m).padStart(2, "0")}:00Z`;
const MERGE = { _tag: "Merge", decisions: [] } as const;
const REOPEN = { _tag: "Reopen", decisions: [], findings: [FINDING], recheck: "reviewer" } as const;
const END = { _tag: "EndAtReleased", decisions: [], reason: "Nothing to observe" } as const;
const CLOSE = { _tag: "Close", prune: "Removed legacy path" } as const;

const cfg = outcomeFixture([
  { id: "alpha" },
  { id: "beta", measureCommand: ["just", "measure"] },
  { id: "health-na", productionReady: false },
  { id: "measured", productionReady: false, measureCommand: ["just", "measure"] },
  { id: "no-ci", productionReady: false, ci: { _tag: "NotApplicable", reason: "manual repo" } },
]);

/** Reading accepted, CI green on the reviewed head, merged: the outcome waits in main-checking. */
function toMainChecking(o: {
  readonly id: string;
  readonly title: string;
  readonly stories: readonly [string, ...string[]];
  readonly project: string;
  readonly head: string;
}) {
  const repo = `${o.project}-svc`;
  return driveToMerging({ ...o, config: cfg() })
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { result: { ok: false, code: "UNSATISFIED_NEED" }, states: { $o1: "merging" } } },
    )
    .worldEvent(ci(repo, o.head, "head", true))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged(repo, o.head), {
      expect: {
        states: { $o1: "main-checking" },
        world: { awaitedChecks: [awaitMain(repo, o.head)] },
        trail: { scope: "step", contains: [step("merge-requested", "main-checking")] },
      },
    });
}

/** From main-checking, red CI on the merge commit gives main-failed, and nothing closes it. */
function toMainFailed(o: Parameters<typeof toMainChecking>[0]) {
  const repo = `${o.project}-svc`;
  return toMainChecking(o)
    .worldEvent(ci(repo, o.head, "merge-commit", false), {
      expect: {
        states: { $o1: "main-failed" },
        trail: { scope: "step", contains: [step("main-checking", "main-failed")] },
      },
    })
    .worldEvent(seen(o.project, o.head), { expect: { states: { $o1: "main-failed" } } })
    .answer(
      { case: "$o1", seat: "$lead", payload: END },
      { expect: { result: { ok: false }, states: { $o1: "main-failed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: CLOSE },
      { expect: { result: { ok: false }, states: { $o1: "main-failed" } } },
    );
}

export function buildOutcomeMainCheckingProofScenarios(): readonly NamedScenarioFile[] {
  const greenAutoCloses = toMainChecking({
    id: "guild/story-17-main-checking-green-auto-closes",
    title:
      "Story 17: after merge the outcome waits in main-checking, green CI moves it to release-waiting, and release.published releases and auto-closes it with no agent turn",
    stories: ["story-17", "story-18"],
    project: "health-na",
    head: "head-green",
  })
    .worldEvent(ci("health-na-svc", "head-green", "merge-commit", true), {
      expect: {
        states: { $o1: "release-waiting" },
        world: { awaitedChecks: [awaitRelease("health-na-svc", "head-green")] },
        trail: {
          scope: "step",
          contains: [step("main-checking", "release-waiting")],
        },
      },
    })
    .worldEvent(released("health-na-svc", "head-green"), {
      expect: {
        states: { $o1: "closed" },
        world: { awaitedChecks: [] },
        trail: {
          scope: "step",
          contains: [step("release-waiting", "released"), step("released", "closed")],
        },
      },
    })
    .build();

  const greenSeenAndEnd = toMainChecking({
    id: "guild/story-17-main-checking-green-to-seen-checking",
    title:
      "Story 17: green CI on the merge commit moves a production-ready outcome to release-waiting, and release.published moves it to seen-checking with no lead answer",
    stories: ["story-17", "story-18"],
    project: "alpha",
    head: "head-seen",
  })
    .worldEvent(ci("alpha-svc", "head-seen", "merge-commit", true), {
      expect: {
        states: { $o1: "release-waiting" },
        trail: { scope: "step", contains: [step("main-checking", "release-waiting")] },
      },
    })
    .worldEvent(released("alpha-svc", "head-seen"), {
      expect: {
        states: { $o1: "seen-checking" },
        trail: { scope: "step", contains: [step("release-waiting", "released")] },
      },
    })
    .build();

  const greenEndAtReleased = toMainChecking({
    id: "guild/story-17-main-checking-green-then-end-at-released",
    title:
      "Story 17: a measured repo waits in main-checking, refuses EndAtReleased there, and after green CI and release.published ends at released and closes",
    stories: ["story-17", "story-18"],
    project: "measured",
    head: "head-measured",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: END },
      { expect: { result: { ok: false }, states: { $o1: "main-checking" } } },
    )
    .worldEvent(ci("measured-svc", "head-measured", "merge-commit", true), {
      expect: { states: { $o1: "release-waiting" } },
    })
    .worldEvent(released("measured-svc", "head-measured"), {
      expect: { states: { $o1: "released" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: END },
      { expect: { states: { $o1: "closing" } } },
    )
    .build();

  const redReopens = driveReadingRound(
    toMainFailed({
      id: "guild/story-17-main-failed-reopen-fix-forward",
      title:
        "Story 17: red CI on the merge commit gives main-failed, which never closes, and Reopen sends the outcome back to building for a fix-forward",
      stories: ["story-17"],
      project: "alpha",
      head: "head-red",
    }).answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      {
        expect: {
          states: { $o1: "building" },
          data: { $o1: { readingScope: "reviewer", priorFindings: [FINDING] } },
        },
      },
    ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "fix",
      repo: "alpha-svc",
      head: "head-fix",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
    },
  )
    .worldEvent(ci("alpha-svc", "head-fix", "head", true))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged("alpha-svc", "head-fix"), { expect: { states: { $o1: "main-checking" } } })
    .worldEvent(ci("alpha-svc", "head-fix", "merge-commit", true), {
      expect: { states: { $o1: "release-waiting" } },
    })
    .worldEvent(released("alpha-svc", "head-fix"), {
      expect: { states: { $o1: "seen-checking" } },
    })
    .build();

  const redRetries = toMainFailed({
    id: "guild/story-17-main-failed-retry-ci",
    title:
      "Story 17: RetryCi at main-failed reruns CI on the merge commit, returns to main-checking, and a green rerun moves to release-waiting then releases on release.published",
    stories: ["story-17"],
    project: "alpha",
    head: "head-flaky",
  })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: "2026-01-01T00:05:00Z" } },
      {
        expect: {
          states: { $o1: "main-checking" },
          data: { $o1: { ciAfter: "2026-01-01T00:05:00Z" } },
          world: {
            awaitedChecks: [awaitMain("alpha-svc", "head-flaky", "2026-01-01T00:05:00Z")],
          },
        },
      },
    )
    .worldEvent(ci("alpha-svc", "head-flaky", "merge-commit", true, "2026-01-01T00:05:00Z"), {
      expect: {
        states: { $o1: "release-waiting" },
        trail: { scope: "step", contains: [step("main-checking", "release-waiting")] },
      },
    })
    .worldEvent(released("alpha-svc", "head-flaky"), {
      expect: {
        states: { $o1: "seen-checking" },
        trail: { scope: "step", contains: [step("release-waiting", "released")] },
      },
    })
    .build();

  // One CI retry is spent at ci-failed before the merge; two more at main-failed reach the
  // shared bound of 3, and LoopEscalation from main-failed recovers through an extra reopen.
  const retryBound = driveToMerging({
    id: "guild/story-17-main-failed-shared-ci-retry-bound",
    title:
      "Story 17: CI retries at ci-failed and main-failed share one bound, and LoopEscalation from main-failed recovers through an extra reopen",
    stories: ["story-15", "story-17"],
    config: cfg(),
    project: "beta",
    head: "head-b",
  })
    .worldEvent(ci("beta-svc", "head-b", "head", false), {
      expect: { states: { $o1: "ci-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: t(5) } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ci("beta-svc", "head-b", "head", true, t(5)))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged("beta-svc", "head-b"), { expect: { states: { $o1: "main-checking" } } })
    .worldEvent(ci("beta-svc", "head-b", "merge-commit", false, t(5)), {
      expect: { states: { $o1: "main-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "LoopEscalation", question: "Too early" } },
      { expect: { result: { ok: false }, states: { $o1: "main-failed" } } },
    )
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: t(10) } },
      { expect: { states: { $o1: "main-checking" } } },
    )
    .worldEvent(ci("beta-svc", "head-b", "merge-commit", false, t(10)), {
      expect: { states: { $o1: "main-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: t(15) } },
      { expect: { states: { $o1: "main-checking" } } },
    )
    .worldEvent(ci("beta-svc", "head-b", "merge-commit", false, t(15)), {
      expect: { states: { $o1: "main-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "RetryCi", after: t(20) } },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "main-failed" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "Three CI runs failed on the merge commit" },
      },
      {
        bind: { $esc1: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc1: "talking" },
          data: { $o1: { escalatedFrom: "main-failed" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$esc1", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Fix forward" } },
      { expect: { states: { $esc1: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .build();

  // The team bound is one. A Reopen from merging spends the merge reopen bound, so Reopen at
  // main-failed reaches it and LoopEscalation from main-failed recovers through GrantExtraReopen.
  const reopenBound = driveReadingRound(
    driveToMerging({
      id: "guild/story-17-main-failed-shared-reopen-bound",
      title:
        "Story 17: merge reopens share one bound across merging and main-failed, LoopEscalation from main-failed recovers through an extra reopen, and that extra reopen is one-shot",
      stories: ["story-15", "story-17"],
      config: cfg(),
      project: "alpha",
      head: "head-r1",
    }).answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { states: { $o1: "building" } } },
    ),
    {
      case: "$o1",
      lead: "$lead",
      builder: "$builder",
      prefix: "r2",
      repo: "alpha-svc",
      head: "head-r2",
      reviewerPayload: READY_BREAK_FIXED,
      afterReading: "accept",
    },
  )
    .worldEvent(ci("alpha-svc", "head-r2", "head", true))
    .answer(
      { case: "$o1", seat: "$lead", payload: MERGE },
      { expect: { states: { $o1: "merge-requested" } } },
    )
    .worldEvent(merged("alpha-svc", "head-r2"), { expect: { states: { $o1: "main-checking" } } })
    .worldEvent(ci("alpha-svc", "head-r2", "merge-commit", false), {
      expect: { states: { $o1: "main-failed" } },
    })
    .answer(
      { case: "$o1", seat: "$lead", payload: REOPEN },
      { expect: { result: { ok: false, code: "BOUND_REACHED" }, states: { $o1: "main-failed" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: {
          _tag: "LoopEscalation",
          question: "The merge commit is red and reopens are spent",
        },
      },
      {
        bind: { $esc: bindChild("escalation") },
        expect: {
          states: { $o1: "escalated", $esc: "talking" },
          data: { $o1: { escalatedFrom: "main-failed" } },
        },
      },
    )
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer(
      { case: "$esc", seat: "$cos", payload: { _tag: "CloseRequest", reason: "Fix forward" } },
      { expect: { states: { $esc: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o1", seat: "$builder", payload: buildResult("alpha-svc", "head-r3") },
      {
        bind: { $r3: bindChild("reading", "reviewer") },
        expect: { states: { $o1: "reading" } },
      },
    )
    .bindSeat("$rev3", { binding: "case", role: "reviewer", case: "$r3" })
    .answer({ case: "$r3", seat: "$rev3", payload: READY_BREAK_FIXED })
    .answer(
      { case: "$o1", seat: "$lead", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o1: "merging" } } },
    )
    .worldEvent(ci("alpha-svc", "head-r3", "head", true))
    .answer({ case: "$o1", seat: "$lead", payload: MERGE })
    .worldEvent(merged("alpha-svc", "head-r3"), { expect: { states: { $o1: "main-checking" } } })
    .worldEvent(ci("alpha-svc", "head-r3", "merge-commit", false), {
      expect: { states: { $o1: "main-failed" } },
    })
    .answer(
      {
        case: "$o1",
        seat: "$lead",
        payload: { _tag: "LoopEscalation", question: "The extra fix round left main red" },
      },
      { bind: { $esc2: bindChild("escalation") }, expect: { states: { $o1: "escalated" } } },
    )
    .answer(
      { case: "$esc2", seat: "$cos", payload: { _tag: "CloseRequest", reason: "No more rounds" } },
      { expect: { states: { $esc2: "closed", $o1: "escalated" } } },
    )
    .answer(
      {
        case: "$o1",
        seat: "$cos",
        payload: { _tag: "GrantExtraReopen", findings: [FINDING], recheck: "reviewer" },
      },
      { expect: { result: { ok: false }, states: { $o1: "escalated" } } },
    )
    .build();

  // A CI repo waits in main-checking while a repo without CI passes straight to closed.
  const noCiSkips = toMainChecking({
    id: "guild/story-17-no-ci-repo-skips-main-checking",
    title:
      "Story 17: a CI repo waits in main-checking after merge while a repo without CI checks passes straight to released and closed",
    stories: ["story-17", "story-18"],
    project: "alpha",
    head: "head-ci",
  })
    .open(
      "$o2",
      {
        protocol: "outcome",
        scope: "no-ci",
        data: {
          project: "no-ci",
          title: "Repo without CI",
          doneWhen: "Merged without awaiting ci.green",
          subtraction: "Remove unused script",
        },
      },
      { expect: { states: { $o2: "designing" } } },
    )
    .bindSeat("$lead2", { binding: "field", role: "lead", field: "project", value: "no-ci" })
    .bindSeat("$arch2", { binding: "field", role: "architect", field: "project", value: "no-ci" })
    .bindSeat("$builder2", { binding: "case", role: "builder", case: "$o2" })
    .answer({ case: "$o2", seat: "$arch2", payload: { _tag: "Design", ...SMALL_DESIGN } })
    .answer({ case: "$o2", seat: "$lead2", payload: GO })
    .answer(
      { case: "$o2", seat: "$builder2", payload: buildResult("no-ci-svc", "head-noci") },
      {
        bind: { $r_noci: bindChildOn("$o2", "reading", "reviewer") },
      },
    )
    .worldEvent({
      kind: "check",
      check: "result.diff",
      args: { repo: "no-ci-svc", head: "head-noci" },
      ok: true,
    })
    .bindSeat("$rev_noci", { binding: "case", role: "reviewer", case: "$r_noci" })
    .answer({ case: "$r_noci", seat: "$rev_noci", payload: READY_BREAK })
    .answer(
      { case: "$o2", seat: "$lead2", payload: { _tag: "Accept", decisions: [] } },
      { expect: { states: { $o2: "merging" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead2", payload: MERGE },
      { expect: { states: { $o2: "merge-requested" } } },
    )
    .worldEvent(merged("no-ci-svc", "head-noci"), {
      expect: {
        states: { $o1: "main-checking", $o2: "release-waiting" },
        world: {
          awaitedChecks: [
            awaitMain("alpha-svc", "head-ci"),
            awaitRelease("no-ci-svc", "head-noci"),
          ],
        },
        trail: { absent: [{ kind: "step-taken", case: "$o2", to: "main-failed" }] },
      },
    })
    .worldEvent(released("no-ci-svc", "head-noci"), {
      expect: {
        states: { $o1: "main-checking", $o2: "closed" },
        world: { awaitedChecks: [awaitMain("alpha-svc", "head-ci")] },
      },
    })
    .build();

  return [
    {
      fileName: "114-story-17-main-checking-green-auto-closes.scenario.json",
      scenario: greenAutoCloses,
    },
    {
      fileName: "115-story-17-main-checking-green-to-seen-checking.scenario.json",
      scenario: greenSeenAndEnd,
    },
    {
      fileName: "116-story-17-main-checking-green-then-end-at-released.scenario.json",
      scenario: greenEndAtReleased,
    },
    { fileName: "117-story-17-main-failed-reopen-fix-forward.scenario.json", scenario: redReopens },
    { fileName: "118-story-17-main-failed-retry-ci.scenario.json", scenario: redRetries },
    {
      fileName: "119-story-17-main-failed-shared-ci-retry-bound.scenario.json",
      scenario: retryBound,
    },
    {
      fileName: "120-story-17-main-failed-shared-reopen-bound.scenario.json",
      scenario: reopenBound,
    },
    { fileName: "121-story-17-no-ci-repo-skips-main-checking.scenario.json", scenario: noCiSkips },
  ];
}
