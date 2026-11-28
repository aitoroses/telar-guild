import { describe, expect, it } from "vitest";
import * as scenarios from "../index.ts";
import {
  nonNegativeInt,
  scenario,
  scenarioId,
  storyId,
  storyScenario,
  type CaseBindingDescriptor,
  type ScenarioV1,
} from "../index.ts";

describe("ScenarioId, StoryId, NonNegativeInt, and public surface", () => {
  it("accepts valid values, rejects malformed inputs, and hides internal constants", () => {
    expect([
      scenarioId("t3/check-gated_release.v1"),
      storyId("story-1"),
      storyId("story-64"),
      nonNegativeInt(0),
      nonNegativeInt(Number.MAX_SAFE_INTEGER),
    ]).toEqual(["t3/check-gated_release.v1", "story-1", "story-64", 0, Number.MAX_SAFE_INTEGER]);
    for (const bad of ["BadId", ""]) expect(() => scenarioId(bad)).toThrow();
    for (const bad of ["story-0", "story-65", "story-999", "story-abc"])
      expect(() => storyId(bad)).toThrow();
    for (const bad of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, Number.NaN])
      expect(() => nonNegativeInt(bad)).toThrow();
    expect(
      ["SCENARIO_ID_PATTERN", "STORY_ID_PATTERN", "EMPTY_BINDINGS"].some((k) => k in scenarios),
    ).toBe(false);
  });
});

describe("ScenarioBuilder wire emission, clock refinement, and ADR 0033 story boundary", () => {
  it("emits decl aliases without $ and ref aliases with $ across every step kind", () => {
    const built: ScenarioV1 = storyScenario({
      id: scenarioId("t3/full-builder-wire"),
      title: "exercises every typed builder step",
      stories: [storyId("story-1")],
      origin: { kind: "plugin-config", config: { team: "demo" }, spec: "./spec.json" },
    })
      .world({ clockStart: "2026-01-01T00:00:00Z" })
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
            trail: { contains: [{ kind: "case-opened", case: "$o1" }] },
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
      .clock({ advanceMs: nonNegativeInt(1000) })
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
    expect(built.config).toEqual({ team: "demo" });
    expect(built.stories).toEqual(["story-1"]);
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

  it("refuses zero-step build(), invalid clocks, duplicate/bare aliases, and unconfigured story scenarios at runtime", () => {
    const empty = scenario({ id: scenarioId("t3/empty"), title: "empty", spec: "./spec.json" });
    expect(() => empty.build()).toThrow("at least one step");
    const withCase = empty.open("$case", { protocol: "release" });
    const bothClock = { at: "2026-01-01T00:00:00Z", advanceMs: nonNegativeInt(0) };
    // @ts-expect-error negative advanceMs is not a NonNegativeInt
    expect(() => withCase.clock({ advanceMs: -1 })).toThrow();
    // @ts-expect-error ClockInput variants are mutually exclusive
    expect(() => withCase.clock(bothClock)).toThrow();
    // @ts-expect-error bare alias without $ is forbidden
    expect(() => withCase.open("case", { protocol: "release" })).toThrow();
    // @ts-expect-error duplicate alias $case is forbidden
    expect(() => withCase.open("$case", { protocol: "release" })).toThrow();
    // @ts-expect-error duplicate alias across case and seat namespaces is forbidden
    expect(() => withCase.bindSeat("$case", { binding: "all", role: "owner" })).toThrow();
    const id = scenarioId("t3/bad");
    const stories = [storyId("story-1")] as const;
    expect(() =>
      // @ts-expect-error engine-fixture scenario() forbids stories; use storyScenario() with config
      scenario({ id, title: "bad", spec: "./s.json", stories }),
    ).toThrow();
    expect(() =>
      storyScenario({
        id,
        title: "bad",
        stories: [storyId("story-1")],
        origin: { kind: "plugin-config", config: "", spec: "./s.json" },
      }),
    ).toThrow();
    const emptyStories = [] as const;
    const pluginOrigin = {
      kind: "plugin-config",
      config: { team: "d" },
      spec: "./s.json",
    } as const;
    expect(() =>
      // @ts-expect-error storyScenario requires at least one story
      storyScenario({ id, title: "bad", stories: emptyStories, origin: pluginOrigin }),
    ).toThrow();
    expect(() =>
      storyScenario({
        id,
        title: "bad",
        stories: [storyId("story-1")],
        origin: { kind: "compiled-from-config", configId: "", spec: "./s.json" },
      }),
    ).toThrow();
  });
});

describe("ScenarioBuilder compile-time alias, F2 binding, and F5 expectation guards", () => {
  it("forbids unbound/widened aliases, non-fresh extra expect keys, unbound trail refs, and F2 widenings", () => {
    const base = scenario({
      id: scenarioId("t3/type-guards"),
      title: "guards",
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
    const zero = nonNegativeInt(0);

    // @ts-expect-error unbound case alias rejected in cancel
    base.cancel({ case: "$c9", reason: "nope" });
    // @ts-expect-error unbound case alias rejected in expect.states
    base.clock({ advanceMs: zero }, { states: { $c9: "open" } });
    const nonFreshStates = { $c1: "open", $ghost: "open" };
    // @ts-expect-error non-fresh states object with extra unbound key $ghost is forbidden
    base.clock({ advanceMs: zero }, { states: nonFreshStates });
    const nonFreshPhases = { $c1: "open" as const, $ghost: "open" as const };
    // @ts-expect-error non-fresh phases object with extra unbound key $ghost is forbidden
    base.clock({ advanceMs: zero }, { phases: nonFreshPhases });
    const badTrail = { contains: [{ kind: "case-opened", case: "$ghost" }] } as const;
    // @ts-expect-error unbound $ghost in trail.contains.case is forbidden
    base.clock({ advanceMs: zero }, { trail: badTrail });
    const badNested = { absent: [{ kind: "check-observed", payload: { ref: "$ghost" } }] } as const;
    // @ts-expect-error unbound $ghost in nested trail matcher is forbidden
    base.clock({ advanceMs: zero }, { trail: badNested });
    // @ts-expect-error unbound $ghost in expect.data is forbidden
    base.clock({ advanceMs: zero }, { data: { $c1: { previous: "$ghost" } } });
    // @ts-expect-error plain string alias rejected in open
    base.open(widenedAlias, { protocol: "conversation" });
    // @ts-expect-error open template-literal alias rejected in open
    base.open(openPatternAlias, { protocol: "conversation" });
    // @ts-expect-error plain string alias rejected in bindSeat
    base.bindSeat(widenedAlias, { binding: "all", role: "user" });

    // @ts-expect-error widened string map is forbidden in answer bind
    const afterWidened = base.answer(answerInput, { bind: widenedBindMap });
    // @ts-expect-error widened map must never bind arbitrary aliases
    afterWidened.cancel({ case: "$x", reason: "unbound" });
    // @ts-expect-error open template-literal key pattern is forbidden in answer bind
    const afterOpenPattern = base.answer(answerInput, { bind: emptyOpenPatternMap });
    // @ts-expect-error open key pattern must never bind $child-1
    afterOpenPattern.cancel({ case: "$child-1", reason: "unbound" });
    // @ts-expect-error optional descriptor key is forbidden in answer bind
    const afterOptional = base.answer(answerInput, { bind: optionalBindMap });
    // @ts-expect-error optional descriptor must never bind $opt
    afterOptional.cancel({ case: "$opt", reason: "unbound" });
    expect(() =>
      // @ts-expect-error duplicate alias in answer bind is forbidden
      base.answer(answerInput, { bind: { $c1: { kind: "case", protocol: "outcome" } } }),
    ).toThrow(/Duplicate/);
    const afterNoBind = base.answer(answerInput);
    // @ts-expect-error no-bind answer must not introduce $child
    afterNoBind.cancel({ case: "$child", reason: "unbound" });
    // @ts-expect-error bind overload requires options with a literal bind map
    base.answer<Record<string, CaseBindingDescriptor<C1>>>(answerInput);
    // @ts-expect-error no untyped public step() escape hatch exists
    expect(base.step).toBeUndefined();
  });
});
