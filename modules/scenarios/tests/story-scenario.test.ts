import { describe, expect, it } from "vitest";
import { testConfig, type AdmittedGuildConfig } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import { scenarioId, storyId, storyScenario } from "../index.ts";

describe("storyScenario ADR 0033 admission guard", () => {
  it("accepts AdmittedGuildConfig and rejects un-admitted or forged config objects", () => {
    const admitted = testConfig();
    const id = scenarioId("guild/adr-0033-check");
    const stories = [storyId("story-1")] as const;

    const derived = storyScenario({
      id,
      title: "derived from config",
      stories,
      origin: { kind: "compiled-from-config", config: admitted },
    })
      .open("$c1", { protocol: "conversation" })
      .build();
    expect(derived.spec).toEqual(guildInstallation(admitted).spec);

    const rawOrigin = { kind: "plugin-config", config: { team: "d" }, spec: "./s.json" } as const;
    // @ts-expect-error storyScenario requires AdmittedGuildConfig
    expect(() => storyScenario({ id, title: "b", stories, origin: rawOrigin })).toThrow(TypeError);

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

    expect(() =>
      storyScenario({
        id,
        title: "mismatched spec",
        stories,
        // @ts-expect-error compiled-from-config forbids a separate spec
        origin: { kind: "compiled-from-config", config: admitted, spec: "./other.json" },
      }),
    ).toThrow(TypeError);

    const emptyStories = [] as const;
    expect(() =>
      storyScenario({
        id,
        title: "b",
        // @ts-expect-error storyScenario requires at least one story
        stories: emptyStories,
        origin: { kind: "plugin-config", config: admitted, spec: "./s.json" },
      }),
    ).toThrow();

    type SpreadCfg = { readonly [K in keyof AdmittedGuildConfig]: AdmittedGuildConfig[K] };
    // @ts-expect-error spread copy of AdmittedGuildConfig cannot satisfy storyScenario
    const spreadNotAdmitted: SpreadCfg extends AdmittedGuildConfig ? true : false = true;
    expect(spreadNotAdmitted).toBe(true);
  });
});
