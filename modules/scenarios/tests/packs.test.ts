import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  GENERATED_SCENARIO_PACKS,
  findUnwiredScenarioPacks,
  stepById,
  stepIdOf,
  storyId,
} from "../index.ts";

const SCENARIOS_LIB_DIR = path.resolve(import.meta.dirname, "../lib");
let builtPacksCache:
  | readonly {
      readonly name: string;
      readonly items: ReturnType<(typeof GENERATED_SCENARIO_PACKS)[number]["build"]>;
    }[]
  | undefined;

function getBuiltPacks() {
  builtPacksCache ??= GENERATED_SCENARIO_PACKS.map((pack) => ({
    name: pack.name,
    items: pack.build(),
  }));
  return builtPacksCache;
}

describe("GENERATED_SCENARIO_PACKS registry and unwired pack detection", () => {
  it("wires every generated scenario pack in modules/scenarios/lib with unique ids and filenames", () => {
    expect(GENERATED_SCENARIO_PACKS.length).toBeGreaterThan(0);
    expect(findUnwiredScenarioPacks(SCENARIOS_LIB_DIR)).toEqual([]);

    const ids = new Set<string>();
    const fileNames = new Set<string>();
    for (const { name, items } of getBuiltPacks()) {
      expect(items.length, `pack ${name} must emit at least one scenario`).toBeGreaterThan(0);
      for (const item of items) {
        expect(ids.has(item.scenario.id), `duplicate id ${item.scenario.id}`).toBe(false);
        expect(fileNames.has(item.fileName), `duplicate fileName ${item.fileName}`).toBe(false);
        ids.add(item.scenario.id);
        fileNames.add(item.fileName);
        const stepIds = new Set<string>();
        for (const step of item.scenario.steps) {
          const sid = stepIdOf(step);
          expect(sid, `${item.scenario.id} step missing id`).toBeDefined();
          if (sid !== undefined) {
            expect(stepIds.has(sid), `${item.scenario.id} duplicate step id ${sid}`).toBe(false);
            stepIds.add(sid);
          }
        }
      }
    }
  });

  it("reports unwired scenario packs and unwired plain scenario builders while ignoring wired helpers", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "telar-packs-test-"));
    try {
      writeFileSync(
        path.join(dir, "wired-pack.ts"),
        'import { part } from "./wired-part.ts";\nexport const run = () => part();\n',
      );
      writeFileSync(
        path.join(dir, "wired-part.ts"),
        'export const part = () => storyScenario({ id: "a" });\n',
      );
      writeFileSync(path.join(dir, "unwired-pack.ts"), "export const buildUnwired = () => [];\n");
      writeFileSync(
        path.join(dir, "unwired-edge.ts"),
        'export const buildEdge = () => scenario({ id: "edge" });\n',
      );
      writeFileSync(path.join(dir, "plain-util.ts"), "export const answer = 42;\n");

      const unwired = findUnwiredScenarioPacks(dir, [
        { name: "wired", file: "wired-pack.ts", partition: "core", build: () => [] },
      ]);
      expect(unwired).toEqual(["unwired-edge.ts", "unwired-pack.ts"]);

      expect(() =>
        findUnwiredScenarioPacks(dir, [
          { name: "missing", file: "does-not-exist-pack.ts", partition: "core", build: () => [] },
        ]),
      ).toThrow(/does-not-exist-pack\.ts/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Story 2 handover proof", () => {
  it("ends one scenario at the move, so replay compares the world while the debt sits on $cos2", () => {
    const story2 = getBuiltPacks()
      .flatMap((p) => p.items)
      .map((i) => i.scenario)
      .filter((s) => s.stories?.includes(storyId("story-2")));
    const atMove = story2
      .filter((s) => {
        const last = s.steps.at(-1);
        return last !== undefined && stepIdOf(last) === "bind-cos2";
      })
      .map((s) => stepById(s, "bind-cos2"));
    expect(atMove.map((step) => step.expect?.["seatDebts"])).toEqual([
      { $cos2: [{ case: "$c1", shape: "talking-answer" }] },
    ]);
  });
});
