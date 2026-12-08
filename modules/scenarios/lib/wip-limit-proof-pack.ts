import { PROOF_ANSWER, SMALL_DESIGN, buildResult, outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "A work-in-progress limit: at most N outcomes building or proving at once, the
// rest wait standing", written from its doneWhen, invariants and outOfScope alone. With
// maxInFlightOutcomes at 2 and five outcomes that got Go, two build and three wait in going with no
// debt and no stuck seat, and each starts, in the order of its Go, as a slot frees. A project limit
// holds per project. A slot frees when an outcome leaves building or proving (a built result,
// awaiting, withdrawn) and a move from proving to building keeps it. With no limit set, every Go
// builds at once, as before.

const ALPHA = "alpha";
const BETA = "beta";
const FULL = "full";
const GO = { _tag: "Go", decisions: [] } as const;
const WITHDRAW = { _tag: "Withdraw", reason: "Nobody wants this work any more" } as const;
const HEAD = "head-a";

const limited = (limit: number) => outcomeConfig([{ id: ALPHA }], { maxInFlightOutcomes: limit });
const noLimit = outcomeConfig([{ id: ALPHA }]);

const order = (title: string, project: string) => ({
  protocol: "outcome",
  scope: project,
  data: {
    project,
    title,
    doneWhen: "Checks green and observed",
    subtraction: "Remove superseded code path",
  },
});
const designing = (o: string) => ({ expect: { states: { [o]: "designing" } } }) as const;
const shaped = (o: string) => ({ expect: { states: { [o]: "shaped" } } }) as const;
const built = (repo: string) => buildResult(repo, HEAD);

/** Nobody owes anything on a waiting outcome and its seat has nothing to answer. */
const standing = (o: string, b: string) =>
  ({ debts: { [o]: {} }, seatDebts: { [b]: [] } }) as const;

export function buildWipLimitProofScenarios(): readonly NamedScenarioFile[] {
  const start = (id: string, title: string, config: ReturnType<typeof outcomeConfig>) =>
    storyScenario({
      id: scenarioId(id),
      title,
      stories: [storyId("story-12")],
      origin: { kind: "compiled-from-config", config },
    }).world({ clockStart: "2026-01-01T00:00:00Z" });

  // Five outcomes, limit 2. They get Go in the order 1, 2, 5, 4, 3, so FIFO is not case-id order.
  const five = start(
    "guild/story-12-wip-limit-two-builds-three-wait-and-start-in-go-order",
    "Story 12: with the limit at 2 and five outcomes that got Go, two build and three wait in going with no debt, and each starts in the order of its Go as a slot frees",
    limited(2),
  )
    .open("$o1", order("one", ALPHA), designing("$o1"))
    .open("$o2", order("two", ALPHA), designing("$o2"))
    .open("$o3", order("three", ALPHA), designing("$o3"))
    .open("$o4", order("four", ALPHA), designing("$o4"))
    .open("$o5", order("five", ALPHA), designing("$o5"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: ALPHA })
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: ALPHA })
    .bindSeat("$b1", { binding: "case", role: "builder", case: "$o1" })
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .bindSeat("$b3", { binding: "case", role: "builder", case: "$o3" })
    .bindSeat("$b4", { binding: "case", role: "builder", case: "$o4" })
    .bindSeat("$b5", { binding: "case", role: "builder", case: "$o5" })
    .answer({ case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o1"))
    .answer({ case: "$o2", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o2"))
    .answer({ case: "$o3", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o3"))
    .answer({ case: "$o4", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o4"))
    .answer({ case: "$o5", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o5"))
    .answer(
      { case: "$o1", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building" } } },
    )
    .answer(
      { case: "$o5", seat: "$lead", payload: GO },
      {
        expect: {
          states: { $o1: "building", $o2: "building", $o5: "going" },
          ...standing("$o5", "$b5"),
        },
      },
    )
    .answer(
      { case: "$o4", seat: "$lead", payload: GO },
      {
        expect: {
          states: { $o1: "building", $o2: "building", $o5: "going", $o4: "going" },
          ...standing("$o4", "$b4"),
        },
      },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: GO },
      {
        expect: {
          states: {
            $o1: "building",
            $o2: "building",
            $o3: "going",
            $o4: "going",
            $o5: "going",
          },
          phases: { $o3: "open", $o4: "open", $o5: "open" },
          debts: { $o3: {}, $o4: {}, $o5: {} },
          seatDebts: { $lead: [], $b3: [], $b4: [], $b5: [] },
        },
      },
    )
    // The first slot frees: the earliest Go that waits (5) builds, not the lowest case id (3).
    .answer(
      { case: "$o1", seat: "$b1", payload: built(`${ALPHA}-svc`) },
      {
        expect: {
          states: {
            $o1: "reading",
            $o2: "building",
            $o5: "building",
            $o4: "going",
            $o3: "going",
          },
          debts: { $o4: {}, $o3: {} },
          seatDebts: { $b4: [], $b3: [], $lead: [] },
        },
      },
    )
    .answer(
      { case: "$o2", seat: "$b2", payload: built(`${ALPHA}-svc`) },
      {
        expect: {
          states: {
            $o2: "reading",
            $o5: "building",
            $o4: "building",
            $o3: "going",
          },
          debts: { $o3: {} },
          seatDebts: { $b3: [] },
        },
      },
    )
    .answer(
      { case: "$o5", seat: "$b5", payload: built(`${ALPHA}-svc`) },
      {
        expect: {
          states: { $o5: "reading", $o4: "building", $o3: "building" },
        },
      },
    )
    .build();

  // No limit set: nothing waits and behaviour is the one before the limit existed.
  const unlimited = start(
    "guild/story-12-wip-limit-unset-builds-every-go-at-once",
    "Story 12: with no limit set every outcome that got Go builds at once and none waits in going",
    noLimit,
  )
    .open("$o1", order("one", ALPHA), designing("$o1"))
    .open("$o2", order("two", ALPHA), designing("$o2"))
    .open("$o3", order("three", ALPHA), designing("$o3"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: ALPHA })
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: ALPHA })
    .answer({ case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o1"))
    .answer({ case: "$o2", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o2"))
    .answer({ case: "$o3", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o3"))
    .answer(
      { case: "$o1", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building" } } },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building", $o3: "building" } } },
    )
    .build();

  // A project limit holds per project: alpha has room for one, installation for three.
  const perProject = start(
    "guild/story-12-wip-limit-per-project-caps-one-project-only",
    "Story 12: a project limit of 1 keeps a second outcome of that project waiting while the installation has room, and it builds once the first leaves building",
    outcomeConfig([{ id: ALPHA, overrides: { maxInFlightOutcomes: 1 } }, { id: BETA }], {
      maxInFlightOutcomes: 3,
    }),
  )
    .open("$a1", order("alpha one", ALPHA), designing("$a1"))
    .open("$b1", order("beta one", BETA), designing("$b1"))
    .open("$a2", order("alpha two", ALPHA), designing("$a2"))
    .bindSeat("$leadA", { binding: "field", role: "lead", field: "project", value: ALPHA })
    .bindSeat("$leadB", { binding: "field", role: "lead", field: "project", value: BETA })
    .bindSeat("$archA", { binding: "field", role: "architect", field: "project", value: ALPHA })
    .bindSeat("$archB", { binding: "field", role: "architect", field: "project", value: BETA })
    .bindSeat("$ba1", { binding: "case", role: "builder", case: "$a1" })
    .bindSeat("$bb1", { binding: "case", role: "builder", case: "$b1" })
    .bindSeat("$ba2", { binding: "case", role: "builder", case: "$a2" })
    .answer({ case: "$a1", seat: "$archA", payload: { ...SMALL_DESIGN } }, shaped("$a1"))
    .answer({ case: "$b1", seat: "$archB", payload: { ...SMALL_DESIGN } }, shaped("$b1"))
    .answer({ case: "$a2", seat: "$archA", payload: { ...SMALL_DESIGN } }, shaped("$a2"))
    .answer(
      { case: "$a1", seat: "$leadA", payload: GO },
      { expect: { states: { $a1: "building" } } },
    )
    .answer(
      { case: "$b1", seat: "$leadB", payload: GO },
      { expect: { states: { $a1: "building", $b1: "building" } } },
    )
    .answer(
      { case: "$a2", seat: "$leadA", payload: GO },
      {
        expect: {
          states: { $a1: "building", $b1: "building", $a2: "going" },
          ...standing("$a2", "$ba2"),
        },
      },
    )
    // Another project's outcome leaving building does not free alpha's slot.
    .answer(
      { case: "$b1", seat: "$bb1", payload: built(`${BETA}-svc`) },
      { expect: { states: { $b1: "reading", $a1: "building", $a2: "going" } } },
    )
    .answer(
      { case: "$a1", seat: "$ba1", payload: built(`${ALPHA}-svc`) },
      { expect: { states: { $a1: "reading", $a2: "building" } } },
    )
    .build();

  // An outcome awaiting a waiting sibling frees its slot, so the wait cannot deadlock.
  const awaiting = start(
    "guild/story-12-wip-limit-await-frees-the-slot-so-the-awaited-outcome-starts",
    "Story 12: a building outcome that awaits an outcome waiting for a slot frees its own, so the awaited outcome builds",
    limited(2),
  )
    .open("$o1", order("one", ALPHA), designing("$o1"))
    .open("$o2", order("two", ALPHA), designing("$o2"))
    .open("$o3", order("three", ALPHA), designing("$o3"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: ALPHA })
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: ALPHA })
    .bindSeat("$b2", { binding: "case", role: "builder", case: "$o2" })
    .answer({ case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o1"))
    .answer({ case: "$o2", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o2"))
    .answer({ case: "$o3", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o3"))
    .answer(
      { case: "$o1", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building" } } },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building", $o3: "going" } } },
    )
    .answer(
      {
        case: "$o2",
        seat: "$b2",
        payload: {
          _tag: "Await",
          cases: ["$o3"],
          reason: "The build needs the third outcome's change first",
          decisions: [],
        },
      },
      { expect: { states: { $o1: "building", $o2: "awaiting", $o3: "building" } } },
    )
    .build();

  // Withdraw frees the slot of a building outcome.
  const withdrawn = start(
    "guild/story-12-wip-limit-withdraw-frees-the-slot",
    "Story 12: withdrawing a building outcome frees its slot and the next waiting outcome builds",
    limited(2),
  )
    .open("$o1", order("one", ALPHA), designing("$o1"))
    .open("$o2", order("two", ALPHA), designing("$o2"))
    .open("$o3", order("three", ALPHA), designing("$o3"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: ALPHA })
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: ALPHA })
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" })
    .answer({ case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o1"))
    .answer({ case: "$o2", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o2"))
    .answer({ case: "$o3", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o3"))
    .answer(
      { case: "$o1", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building" } } },
    )
    .answer(
      { case: "$o2", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building" } } },
    )
    .answer(
      { case: "$o3", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "building", $o2: "building", $o3: "going" } } },
    )
    .answer(
      { case: "$o1", seat: "$cos", payload: WITHDRAW },
      { expect: { states: { $o1: "withdrawn", $o2: "building", $o3: "building" } } },
    )
    .build();

  // proving -> building keeps the slot: the move admits no extra outcome.
  const proving = storyScenario({
    id: scenarioId("guild/story-12-wip-limit-proving-to-building-keeps-its-slot"),
    title:
      "Story 12: with the limit at 1, an outcome moving from proving to building keeps the slot so the waiting outcome stays waiting until it leaves building",
    stories: [storyId("story-12")],
    origin: {
      kind: "compiled-from-config",
      config: outcomeConfig([{ id: FULL, overrides: { readers: "full" } }], {
        maxInFlightOutcomes: 1,
      }),
    },
  })
    .world({ clockStart: "2026-01-01T00:00:00Z" })
    .open("$o1", order("one", FULL), designing("$o1"))
    .open("$o2", order("two", FULL), designing("$o2"))
    .bindSeat("$lead", { binding: "field", role: "lead", field: "project", value: FULL })
    .bindSeat("$architect", { binding: "field", role: "architect", field: "project", value: FULL })
    .bindSeat("$ver1", { binding: "case", role: "verifier", case: "$o1" })
    .bindSeat("$b1", { binding: "case", role: "builder", case: "$o1" })
    .answer({ case: "$o1", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o1"))
    .answer({ case: "$o2", seat: "$architect", payload: { ...SMALL_DESIGN } }, shaped("$o2"))
    .answer({ case: "$o1", seat: "$lead", payload: GO }, { expect: { states: { $o1: "proving" } } })
    .answer(
      { case: "$o2", seat: "$lead", payload: GO },
      { expect: { states: { $o1: "proving", $o2: "going" }, debts: { $o2: {} } } },
    )
    .answer(
      { case: "$o1", seat: "$ver1", payload: PROOF_ANSWER },
      { expect: { states: { $o1: "building", $o2: "going" }, debts: { $o2: {} } } },
    )
    .answer(
      { case: "$o1", seat: "$b1", payload: built(`${FULL}-svc`) },
      { expect: { states: { $o1: "reading", $o2: "proving" } } },
    )
    .build();

  return [
    { fileName: "801-story-12-wip-limit-two-builds-three-wait.scenario.json", scenario: five },
    { fileName: "802-story-12-wip-limit-unset-builds-all.scenario.json", scenario: unlimited },
    { fileName: "803-story-12-wip-limit-per-project.scenario.json", scenario: perProject },
    { fileName: "804-story-12-wip-limit-await-frees-slot.scenario.json", scenario: awaiting },
    { fileName: "805-story-12-wip-limit-withdraw-frees-slot.scenario.json", scenario: withdrawn },
    { fileName: "806-story-12-wip-limit-proving-keeps-slot.scenario.json", scenario: proving },
  ];
}
