import { describe, expect, it } from "vitest";
import {
  scenario,
  scenarioId,
  storyId,
  type CaseBindingDescriptor,
  type ScenarioV1,
} from "../index.ts";

describe("ScenarioId and StoryId invariants", () => {
  it("accepts valid ids and rejects malformed or out-of-range ids", () => {
    expect(scenarioId("t3/check-gated_release.v1")).toBe("t3/check-gated_release.v1");
    expect(storyId("story-1")).toBe("story-1");
    expect(storyId("story-64")).toBe("story-64");
    for (const bad of ["BadId", ""]) {
      expect(() => scenarioId(bad)).toThrow();
    }
    for (const bad of ["story-0", "story-65", "story-999", "story-abc"]) {
      expect(() => storyId(bad)).toThrow();
    }
  });
});

describe("ScenarioBuilder wire emission and templates", () => {
  it("emits decl aliases without $ and ref aliases with $ across every step kind", () => {
    const built: ScenarioV1 = scenario({
      id: scenarioId("t3/full-builder-wire"),
      title: "exercises every typed builder step",
      stories: [storyId("story-1")],
      spec: "./spec.json",
    })
      .world({ clockStart: "2026-01-01T00:00:00Z" })
      .config({ team: "demo" })
      .open("$c1", { protocol: "conversation", data: { title: "t" } }, { states: { $c1: "open" } })
      .bindSeat("$s1", { binding: "case", role: "chief-of-staff", case: "$c1" })
      .bindSeat("$s2", { binding: "scope", role: "lead", scope: "alpha" })
      .bindSeat("$s3", { binding: "all", role: "user" })
      .roleAvailability({ role: "user", available: false, reason: "away" })
      .answer(
        { case: "$c1", seat: "$s1", payload: { _tag: "Order" } },
        {
          note: "opens child outcome",
          bind: {
            $o1: { kind: "case", protocol: "outcome", parent: "$c1" },
            $lead: { kind: "seat", role: "lead", case: "$c1" },
          },
          expect: {
            states: { $o1: "ordered" },
            seatDebts: { $lead: [{ case: "$o1", shape: "outcome-answer" }] },
            views: { $lead: { visibleCases: ["$o1"], caseData: { $o1: { ok: true } } } },
          },
        },
      )
      .answer({ case: "$o1", seat: "$lead", payload: { _tag: "Done" } })
      .message({
        case: "$c1",
        seat: "$s1",
        toRole: "user",
        messageKind: "ask-brief",
        payload: { text: "hi" },
      })
      .closeSeat("$s3")
      .clock({ advanceMs: 1000 })
      .clock({ at: "2026-01-01T00:01:00Z" })
      .worldEvent({
        kind: "check",
        check: "release.ci-green",
        args: { version: "1.0.0" },
        ok: true,
      })
      .extension({ kind: "guild.config-check", rawConfig: {} })
      .cancel({ case: "$c1", reason: "done" }, { phases: { $c1: "cancelled" } })
      .build();

    expect(built.format).toBe("telar.scenario/1");
    expect("replay" in built).toBe(false);
    expect(built.steps[0]?.input).toMatchObject({ kind: "open", as: "c1" });
    expect(built.steps[0]?.expect).toEqual({ states: { $c1: "open" } });
    expect(built.steps[1]?.input).toMatchObject({
      kind: "bind-seat",
      binding: "case",
      case: "$c1",
      as: "s1",
    });
    expect(built.steps[5]?.bind).toEqual({
      o1: { kind: "case", protocol: "outcome", parent: "$c1" },
      lead: { kind: "seat", role: "lead", case: "$c1" },
    });
  });

  it("refuses zero-step build()", () => {
    expect(() =>
      scenario({ id: scenarioId("t3/empty"), title: "empty", spec: "./spec.json" }).build(),
    ).toThrow("at least one step");
  });
});

describe("ScenarioBuilder compile-time alias & F2 binding guards", () => {
  it("forbids unbound/widened aliases, open key patterns, optional binds, no-bind widening, and untyped step()", () => {
    const base = scenario({
      id: scenarioId("t3/type-guards"),
      title: "compile-fail type guards",
      spec: "./spec.json",
    })
      .open("$c1", { protocol: "conversation" })
      .bindSeat("$s1", { binding: "case", role: "chief-of-staff", case: "$c1" });
    type C1 = { readonly $c1: "conversation" };
    const widenedAlias: string = "$dyn";
    const openPatternAlias: `$c-${string}` = "$c-1";
    const widenedBindMap: Record<string, CaseBindingDescriptor<C1>> = {
      $x: { kind: "case", protocol: "outcome", parent: "$c1" },
    };
    const emptyOpenPatternMap: Record<`$child-${string}`, CaseBindingDescriptor<C1>> = {};
    const optionalBindMap: { readonly $opt?: CaseBindingDescriptor<C1> } = {};
    const answerInput = { case: "$c1", seat: "$s1", payload: {} } as const;

    // @ts-expect-error unbound case alias rejected in cancel
    base.cancel({ case: "$c9", reason: "nope" });
    // @ts-expect-error unbound case alias rejected in expect.states
    base.clock({ advanceMs: 1 }, { states: { $c9: "open" } });
    // @ts-expect-error plain string alias rejected in open
    base.open(widenedAlias, { protocol: "conversation" });
    // @ts-expect-error open template-literal alias rejected in open
    base.open(openPatternAlias, { protocol: "conversation" });
    // @ts-expect-error plain string alias rejected in bindSeat
    base.bindSeat(widenedAlias, { binding: "all", role: "user" });

    // F2: widened string map rejected, and unbound alias stays rejected
    // @ts-expect-error widened string map is forbidden in answer bind
    const afterWidened = base.answer(answerInput, { bind: widenedBindMap });
    // @ts-expect-error widened map must never bind arbitrary aliases
    afterWidened.cancel({ case: "$x", reason: "unbound" });

    // F2: empty Record<`$child-${string}`, CaseDescriptor> rejected, and unbound alias stays rejected
    // @ts-expect-error open template-literal key pattern is forbidden in answer bind
    const afterOpenPattern = base.answer(answerInput, { bind: emptyOpenPatternMap });
    // @ts-expect-error open key pattern must never bind $child-1
    afterOpenPattern.cancel({ case: "$child-1", reason: "unbound" });

    // F2: optional descriptor key rejected, and unbound alias stays rejected
    // @ts-expect-error optional descriptor key is forbidden in answer bind
    const afterOptional = base.answer(answerInput, { bind: optionalBindMap });
    // @ts-expect-error optional descriptor must never bind $opt
    afterOptional.cancel({ case: "$opt", reason: "unbound" });

    // F2: no-bind answer leaves bound aliases unchanged
    const afterNoBind = base.answer(answerInput);
    // @ts-expect-error no-bind answer must not introduce $child
    afterNoBind.cancel({ case: "$child", reason: "unbound" });

    // F2: explicit widened type argument omitting options fails
    // @ts-expect-error bind overload requires options with a literal bind map
    base.answer<Record<string, CaseBindingDescriptor<C1>>>(answerInput);

    // @ts-expect-error no untyped public step() escape hatch exists
    expect(base.step).toBeUndefined();
  });
});
