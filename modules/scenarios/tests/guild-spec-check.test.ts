import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { areaId, testConfig, testConfigInput } from "../../config/index.ts";
import { guildInstallation } from "../../protocols/index.ts";
import {
  invokeTelar,
  resolvePinnedTelarBin,
  scenarioId,
  storyId,
  storyScenario,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

describe("guildInstallation pinned telar check scenario", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("admits compiled guildInstallation with two-area shared bounds in pinned telar check scenario", () => {
    const base = testConfigInput();
    const admitted = testConfig({
      accounts: base.accounts.map((a) =>
        a.allowedAreas ? { ...a, allowedAreas: [areaId("alpha"), areaId("beta")] } : a,
      ),
      areas: [
        {
          id: areaId("alpha"),
          folder: "areas/alpha",
          overrides: { maxExchangesPerConversation: 2 },
        },
        {
          id: areaId("beta"),
          folder: "areas/beta",
          overrides: { maxExchangesPerConversation: 50 },
        },
      ],
      projects: [],
    });
    const probe = storyScenario({
      id: scenarioId("t5/guild-spec-check"),
      title: "Compiled guildInstallation passes pinned telar check scenario",
      stories: [storyId("story-1")],
      origin: {
        kind: "compiled-from-config",
        config: admitted,
        spec: guildInstallation(admitted).spec,
      },
    })
      .open(
        "$c1",
        {
          protocol: "conversation",
          data: {
            kind: "subject",
            title: "Check spec",
            doneWhen: "Admitted by telar",
            area: "beta",
            notes: [],
          },
        },
        { states: { $c1: "talking" }, phases: { $c1: "open" } },
      )
      .build();

    const dir = mkdtempSync(path.join(tmpdir(), "telar-guild-spec-"));
    try {
      const file = path.join(dir, "guild-spec.scenario.json");
      writeFileSync(file, JSON.stringify(probe));
      expect(invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT }).exitCode).toBe(0);
      expect(invokeTelar(bin, ["scenario", "run", file], { cwd: REPO_ROOT }).exitCode).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
