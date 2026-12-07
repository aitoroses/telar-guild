import { outcomeConfig } from "./outcome-template.ts";
import { scenarioId, storyId } from "./stories.ts";
import { storyScenario } from "./story-scenario.ts";
import type { NamedScenarioFile } from "./tracer-fixtures.ts";

// Proof for the order "a queued Note names the cases it waits for, and the host wakes the chief
// when they end", written from its doneWhen, invariants and outOfScope alone. The held note is the
// talking answer Hold { understood, after } (the lead's decision at Go: telar refuses two steps
// answering the same variant, so Note keeps its shape). While any case in `after` is open nothing
// reaches the chief of staff. On the host pass that ends the last of them, one message reaches the
// chief of staff, once. A Note without `after` appends to notes and opens nothing, as today.

const cfg = outcomeConfig([{ id: "beta" }]);
const toChief = { kind: "message-recorded", to_role: "chief-of-staff" } as const;
const conversation = (title: string) =>
  ({
    protocol: "conversation",
    data: { kind: "subject", title, doneWhen: `${title} is done`, area: "beta", notes: [] },
  }) as const;
const note = (understood: string) => ({ _tag: "Note", understood }) as const;
const hold = (understood: string, after: readonly string[]) =>
  ({ _tag: "Hold", understood, after }) as const;
const closeRequest = (reason: string) => ({ _tag: "CloseRequest", reason }) as const;
const nothingToChief = { trail: { scope: "step", absent: [toChief] } } as const;
const onceToChief = {
  trail: {
    scope: "step",
    contains: [toChief],
    counts: [{ match: toChief, equals: 1 }],
  },
} as const;

const start = (id: string, title: string) =>
  storyScenario({
    id: scenarioId(id),
    title,
    stories: [storyId("story-2")],
    origin: { kind: "compiled-from-config", config: cfg },
  })
    .open("$c1", conversation("Queue holder"))
    .open("$c2", conversation("First awaited case"))
    .open("$c3", conversation("Second awaited case"))
    .open("$c4", conversation("Plain note holder"))
    .bindSeat("$cos", { binding: "all", role: "chief-of-staff" });

export function buildNoteHoldProofScenarios(): readonly NamedScenarioFile[] {
  const wakesOnLastEnd = start(
    "guild/story-2-held-note-wakes-chief-when-awaited-case-ends",
    "Story 2: a Hold naming a case in after reaches the chief of staff, once, on the pass that ends that case and not before",
  )
    .answer(
      { case: "$c1", seat: "$cos", payload: hold("Order the CLI ADR", ["$c2"]) },
      { expect: { states: { $c1: "talking", $c2: "talking" }, ...nothingToChief } },
    )
    // An unrelated case ending does not wake it.
    .answer(
      { case: "$c3", seat: "$cos", payload: closeRequest("Unrelated") },
      { expect: { states: { $c3: "closed", $c2: "talking" }, ...nothingToChief } },
    )
    // The named case ends: the very pass that ends it wakes the chief.
    .answer(
      { case: "$c2", seat: "$cos", payload: closeRequest("Awaited case done") },
      { expect: { states: { $c2: "closed" }, ...onceToChief } },
    )
    // Exactly once: nothing further reaches the chief afterwards.
    .answer(
      { case: "$c1", seat: "$cos", payload: note("Later plain note") },
      { expect: { states: { $c1: "talking" }, ...nothingToChief } },
    )
    // A Note without after is only appended to notes: it opens nothing, and no case ending wakes
    // the chief for it.
    .answer(
      { case: "$c4", seat: "$cos", payload: note("Plain note kept as is") },
      {
        expect: {
          states: { $c4: "talking" },
          data: { $c4: { notes: ["Plain note kept as is"] } },
          trail: { scope: "step", absent: [{ kind: "case-opened" }, toChief] },
        },
      },
    )
    .answer(
      { case: "$c4", seat: "$cos", payload: closeRequest("Closes with no hold on it") },
      { expect: { states: { $c4: "closed" }, ...nothingToChief } },
    )
    .build();

  const waitsForAll = start(
    "guild/story-2-held-note-waits-for-every-named-case",
    "Story 2: a Hold naming two cases wakes the chief of staff only when the last of them has ended",
  )
    .answer(
      { case: "$c1", seat: "$cos", payload: hold("Order both follow-ups", ["$c2", "$c3"]) },
      { expect: { states: { $c1: "talking" }, ...nothingToChief } },
    )
    .answer(
      { case: "$c3", seat: "$cos", payload: closeRequest("Second case done first") },
      { expect: { states: { $c3: "closed", $c2: "talking" }, ...nothingToChief } },
    )
    .answer(
      { case: "$c2", seat: "$cos", payload: closeRequest("Last awaited case done") },
      { expect: { states: { $c2: "closed" }, ...onceToChief } },
    )
    .build();

  return [
    {
      fileName: "540-story-2-held-note-wakes-chief-when-awaited-case-ends.scenario.json",
      scenario: wakesOnLastEnd,
    },
    {
      fileName: "541-story-2-held-note-waits-for-every-named-case.scenario.json",
      scenario: waitsForAll,
    },
  ];
}
