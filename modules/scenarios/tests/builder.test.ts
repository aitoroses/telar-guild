import { describe, expect, it } from "vitest";
import { testConfig, type AdmittedGuildConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import * as scenarios from "../index.ts";
import {
  nonNegativeInt,
  scenario,
  scenarioId,
  stepById,
  stepId,
  stepIdOf,
  storyId,
  storyScenario,
  validateScenarioAgainstPublishedSchema,
  type CaseBindingDescriptor,
  type ScenarioV1,
} from "../index.ts";

describe("ScenarioId, StoryId, NonNegativeInt, and ScenarioBuilder", () => {
  it("accepts valid IDs, rejects malformed values, and hides internals", () => {
    expect([
      scenarioId("t3/check-gated_release.v1"),
      storyId("story-1"),
      storyId("story-64"),
      nonNegativeInt(0),
      nonNegativeInt(Number.MAX_SAFE_INTEGER),
    ]).toEqual(["t3/check-gated_release.v1", "story-1", "story-64", 0, Number.MAX_SAFE_INTEGER]);
    for (const s of ["BadId", ""]) expect(() => scenarioId(s)).toThrow();
    for (const s of ["story-0", "story-65", "story-999", "story-abc"])
      expect(() => storyId(s)).toThrow();
    for (const n of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN])
      expect(() => nonNegativeInt(n)).toThrow();
    expect(
      "EMPTY_BINDINGS" in scenarios ||
        "SCENARIO_ID_PATTERN" in scenarios ||
        "TRACER_SPEC_REL" in scenarios ||
        "TRACER_VALID_BRIEF" in scenarios ||
        "TRACER_SPEND_BRIEF" in scenarios,
    ).toBe(false);
  });

  it("emits decl aliases without $ and ref aliases with $ across every step kind", () => {
    const admitted = testConfig();
    const built: ScenarioV1 = storyScenario({
      id: scenarioId("t3/full-builder-wire"),
      title: "wire",
      stories: [storyId("story-1")],
      origin: { kind: "plugin-config", config: admitted, spec: "./spec.json" },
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
          id: "open-child-outcome",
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
        messageKind: "ask",
        payload: { t: "hi" },
      })
      .closeSeat("$s3")
      .clock({ advanceMs: nonNegativeInt(1000) })
      .clock({ at: "2026-01-01T00:01:00Z" })
      .worldEvent({ kind: "check", check: "release.ci-green", args: { version: "1.0" }, ok: true })
      .extension({ kind: "guild.config-check", rawConfig: {} })
      .cancel({ case: "$c1", reason: "done" }, { phases: { $c1: "cancelled" } })
      .build();
    expect([built.format, "replay" in built, built.config, built.stories]).toEqual([
      "telar.scenario/1",
      false,
      admitted.raw,
      ["story-1"],
    ]);
    const openStep = stepById(built, "open-c1");
    const bindStep = stepById(built, "bind-s1");
    const orderStep = stepById(built, "open-child-outcome");
    expect([openStep.input, openStep.expect, bindStep.input, orderStep.bind]).toMatchObject([
      { kind: "open", as: "c1" },
      { states: { $c1: "open" } },
      { kind: "bind-seat", case: "$c1", as: "s1" },
      {
        o1: { kind: "case", protocol: "outcome", parent: "$c1" },
        lead: { kind: "seat", role: "lead", case: "$c1" },
      },
    ]);
    expect(orderStep.note).toBe("[id:open-child-outcome] opens child outcome");
    expect(built.steps.every((s) => stepIdOf(s) !== undefined)).toBe(true);
  });

  it("assigns stable step ids, refuses duplicate or malformed step ids, and addresses steps by id", () => {
    const base = scenario({ id: scenarioId("t3/step-ids"), title: "ids", spec: "./spec.json" })
      .open("$c1", { protocol: "conversation" }, undefined, { id: "start-c1" })
      .bindSeat("$s1", { binding: "all", role: "user" });
    expect(() =>
      base.clock({ advanceMs: nonNegativeInt(10) }, undefined, { id: "start-c1" }),
    ).toThrow(/Duplicate scenario step id "start-c1"/);
    expect(() =>
      base.clock({ advanceMs: nonNegativeInt(10) }, undefined, { id: "bind-s1" }),
    ).toThrow(/Duplicate scenario step id "bind-s1"/);
    expect(() =>
      base.clock({ advanceMs: nonNegativeInt(10) }, undefined, { id: "Bad Id" }),
    ).toThrow();
    expect(() => stepId("Bad")).toThrow();

    const built = base
      .clock({ advanceMs: nonNegativeInt(5) }, undefined, { id: "tick", note: "advance clock" })
      .cancel({ case: "$c1", reason: "done" })
      .build();
    expect(stepById(built, "tick").note).toBe("[id:tick] advance clock");
    expect(stepIdOf(stepById(built, "tick"))).toBe("tick");
    expect(() => stepById(built, "missing-step")).toThrow(/missing-step/);

    expect(stepIdOf({ note: "[x] hand-written" })).toBeUndefined();
    const proseBrackets: ScenarioV1 = {
      ...built,
      steps: [
        { ...stepById(built, "start-c1"), note: "[x] first hand-written note" },
        { ...stepById(built, "bind-s1"), note: "[x] second hand-written note" },
      ],
    };
    expect(() => validateScenarioAgainstPublishedSchema(proseBrackets)).not.toThrow();

    const withInserted = scenario({
      id: scenarioId("t3/step-ids-inserted"),
      title: "inserted",
      spec: "./spec.json",
    })
      .clock({ advanceMs: nonNegativeInt(1) }, undefined, { id: "preamble" })
      .open("$c1", { protocol: "conversation" }, undefined, { id: "start-c1" })
      .bindSeat("$s1", { binding: "all", role: "user" })
      .clock({ advanceMs: nonNegativeInt(5) }, undefined, { id: "tick" })
      .build();
    expect(stepById(withInserted, "tick").input).toEqual(stepById(built, "tick").input);

    const dupRaw: ScenarioV1 = {
      ...built,
      steps: [
        stepById(built, "start-c1"),
        { ...stepById(built, "bind-s1"), note: "[id:start-c1]" },
      ],
    };
    expect(() => validateScenarioAgainstPublishedSchema(dupRaw)).toThrow(
      /duplicate step id "start-c1"/,
    );

    const scoped = base
      .withScope("sub", { cases: { $c: "$c1" }, seats: { $lead: "$s1" } }, (s) =>
        s
          .bindSeat("$local", { binding: "case", role: "chief-of-staff", case: "$c" })
          .answer(
            {
              case: "$c",
              seat: "$local",
              payload: { _tag: "Note", understood: "$lead", brief: { headline: "$lead" } },
            },
            {
              note: "tell $lead",
              expect: {
                states: { $c: "talking" },
                trail: { contains: [{ kind: "answer-recorded", case: "$c", seat: "$lead" }] },
              },
            },
          )
          .message(
            {
              case: "$c",
              seat: "$lead",
              toRole: "user",
              messageKind: "ask",
              payload: { headline: "$lead", ask: "Ping $lead" },
            },
            undefined,
            { note: "$lead" },
          ),
      )
      .build();
    expect(stepById(scoped, "sub/bind-local").input).toMatchObject({
      kind: "bind-seat",
      case: "$c1",
      as: "sub_local",
    });
    const scopedAns = stepById(scoped, "sub/answer-c-note");
    expect(scopedAns.note).toBe("[id:sub/answer-c-note] tell $lead");
    expect(scopedAns.input).toMatchObject({
      kind: "answer",
      case: "$c1",
      seat: "$sub_local",
      payload: { _tag: "Note", understood: "$lead", brief: { headline: "$lead" } },
    });
    expect(scopedAns.expect).toEqual({
      states: { $c1: "talking" },
      trail: { contains: [{ kind: "answer-recorded", case: "$c1", seat: "$s1" }] },
    });
    const scopedMsg = stepById(scoped, "sub/message-c-ask");
    expect(scopedMsg.note).toBe("[id:sub/message-c-ask] $lead");
    expect(scopedMsg.input).toMatchObject({
      kind: "message",
      case: "$c1",
      seat: "$s1",
      payload: { headline: "$lead", ask: "Ping $lead" },
    });
  });

  it("refuses zero-step build, invalid clocks, widened embedded refs (F4/F5), duplicate aliases, and bad origins", () => {
    const empty = scenario({ id: scenarioId("t3/empty"), title: "empty", spec: "./spec.json" });
    expect(() => empty.build()).toThrow("at least one step");
    const withCase = empty.open("$case", { protocol: "release" });
    const z = nonNegativeInt(0);
    // @ts-expect-error negative advanceMs is not a NonNegativeInt
    expect(() => withCase.clock({ advanceMs: -1 })).toThrow();
    // @ts-expect-error ClockInput variants are mutually exclusive
    expect(() => withCase.clock({ at: "2026-01-01T00:00:00Z", advanceMs: z })).toThrow();
    expect(() => withCase.clock({ at: "xxxxxxxxxxxxxxxxxxxx" })).toThrow(/steps\[1\]\.input\.at/);
    expect(() => withCase.world({ clockStart: "xxxxxxxxxxxxxxxxxxxx" }).build()).toThrow(
      /world\.clockStart/,
    );
    const ghost: string = "$ghost";
    expect(() =>
      withCase.clock({ advanceMs: z }, { data: { $case: { version: ghost } } }).build(),
    ).toThrow(/steps\[1\]\.expect\.data\.\$case\.version/);
    const badAw = { awaitedChecks: [{ check: "release.ci-green", args: { version: ghost } }] };
    expect(() => withCase.clock({ advanceMs: z }, { world: badAw }).build()).toThrow(
      /steps\[1\]\.expect\.world\.awaitedChecks\[0\]\.args\.version/,
    );
    // @ts-expect-error bare alias without $ is forbidden
    expect(() => withCase.open("case", { protocol: "release" })).toThrow();
    // @ts-expect-error duplicate alias $case is forbidden
    expect(() => withCase.open("$case", { protocol: "release" })).toThrow();
    // @ts-expect-error duplicate alias across case and seat namespaces is forbidden
    expect(() => withCase.bindSeat("$case", { binding: "all", role: "owner" })).toThrow();
    const id = scenarioId("t3/bad");
    const stories = [storyId("story-1")] as const;
    const emptyStories = [] as const;
    const admitted = testConfig();
    const pluginOrigin = {
      kind: "plugin-config",
      config: admitted,
      spec: "./s.json",
    } as const;
    // @ts-expect-error engine-fixture scenario() forbids stories
    expect(() => scenario({ id, title: "b", spec: "./s.json", stories })).toThrow();
    const rawOrigin = { kind: "plugin-config", config: { team: "d" }, spec: "./s.json" } as const;
    // @ts-expect-error T3 F8: storyScenario requires an AdmittedGuildConfig, not a raw object
    expect(() => storyScenario({ id, title: "b", stories, origin: rawOrigin })).toThrow(TypeError);
    type SpreadCfg = { readonly [K in keyof AdmittedGuildConfig]: AdmittedGuildConfig[K] };
    // @ts-expect-error T3 F8: spread copy of AdmittedGuildConfig cannot satisfy storyScenario
    const spreadNotAdmitted: SpreadCfg extends AdmittedGuildConfig ? true : false = true;
    expect(spreadNotAdmitted).toBe(true);
    const copiedCfg: unknown = Object.assign({}, admitted, { data: admitted.data });
    expect(() => {
      Reflect.apply(storyScenario, undefined, [
        {
          id,
          title: "b",
          stories,
          origin: { kind: "compiled-from-config", config: copiedCfg },
        },
      ]);
    }).toThrow(TypeError);
    const derived = storyScenario({
      id,
      title: "derived from config",
      stories,
      origin: { kind: "compiled-from-config", config: admitted },
    })
      .open("$c1", { protocol: "conversation" })
      .build();
    expect(derived.spec).toEqual(guildInstallation(admitted).spec);
    expect(() =>
      storyScenario({
        id,
        title: "mismatched spec",
        stories,
        // @ts-expect-error compiled-from-config derives its spec from config and forbids a separate spec
        origin: {
          kind: "compiled-from-config",
          config: admitted,
          spec: "./other.json",
        },
      }),
    ).toThrow(TypeError);
    const noStories = () =>
      // @ts-expect-error storyScenario requires at least one story
      storyScenario({ id, title: "b", stories: emptyStories, origin: pluginOrigin });
    expect(noStories).toThrow();
    const badId = { kind: "compiled-from-config", configId: "demo", spec: "./s.json" } as const;
    // @ts-expect-error T3 F8: configId string is no longer accepted without AdmittedGuildConfig
    expect(() => storyScenario({ id, title: "b", stories, origin: badId })).toThrow(TypeError);

    const proto: unknown = Object.getPrototypeOf(admitted);
    const ctor: unknown =
      typeof proto === "object" && proto !== null ? Reflect.get(proto, "constructor") : undefined;
    const directFake: unknown =
      typeof ctor === "function"
        ? Reflect.construct(ctor, [admitted.data, admitted.projects, admitted.raw])
        : undefined;
    expect(() => {
      Reflect.apply(storyScenario, undefined, [
        {
          id,
          title: "b",
          stories,
          origin: { kind: "plugin-config", config: directFake, spec: "./s.json" },
        },
      ]);
    }).toThrow(TypeError);

    const sb = storyScenario({ id, title: "b", stories, origin: pluginOrigin });
    expect("config" in sb).toBe(false);
    // @ts-expect-error F2: storyScenario builder offers no .config() method to replace admitted config
    expect(sb.config).toBeUndefined();
    const chained = sb
      .world({ clockStart: "2026-01-01T00:00:00Z" })
      .extension({ kind: "guild.config-check" }, { extensions: {} });
    expect("config" in chained).toBe(false);
    // @ts-expect-error F2: story builder fluent chain never exposes .config()
    expect(chained.config).toBeUndefined();
  });

  it("forbids unbound/widened aliases, non-fresh extra expect keys, unbound trail refs, and F2 widenings at compile time", () => {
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

    const withMsg = base.message(
      {
        case: "$c1",
        seat: "$s1",
        toRole: "user",
        messageKind: "ask-brief",
        payload: { brief: "hi" },
      },
      {
        id: "send-msg",
        bind: { $m1: { kind: "message", messageKind: "ask-brief", case: "$c1" } },
      },
    );
    const builtMsg = withMsg
      .read({ seat: "$s1", message: "$m1" }, undefined, { id: "read-msg" })
      .answer(
        { case: "$c1", seat: "$s1", message: "$m1", payload: { _tag: "WillDo" } },
        { id: "ack-msg" },
      )
      .clock(
        { advanceMs: zero },
        { id: "clock-open", bind: { $ma: { kind: "case", protocol: "missed-ack" } } },
      )
      .build();
    expect(builtMsg.steps.map((s) => s.input["kind"])).toEqual([
      "open",
      "bind-seat",
      "message",
      "read",
      "answer",
      "clock",
    ]);
    // @ts-expect-error unbound message alias rejected in read
    withMsg.read({ seat: "$s1", message: "$m9" });
    // @ts-expect-error unbound message alias rejected in answer
    withMsg.answer({ case: "$c1", seat: "$s1", message: "$m9", payload: {} });
  });
});
