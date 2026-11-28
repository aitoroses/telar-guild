import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as P from "../../protocols/index.ts";
import * as Schema from "effect/Schema";
import { defineQuery, judgmentAccuracy, withTrail } from "../../queries/index.ts";
import {
  invokeTelar,
  RELEASE_READY,
  resolvePinnedTelarBin,
  runScenarioWithTrail,
  SINGLE_RUNG,
  STORY_35_ACCURACY,
  story35OverrideAuthority,
  story35SingleRung,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const casesOpened = defineQuery({
  name: "cases-opened",
  version: 1,
  row: Schema.Struct({ n: Schema.Int }),
  sql: "SELECT COUNT(*) AS n FROM facts WHERE kind = 'case-opened'",
});

describe("judgmentAccuracy on story 35's trail", () => {
  it("counts a contradicted prediction as labelled and wrong, and one with no override as unlabelled", () => {
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const rows = runScenarioWithTrail(
      story35OverrideAuthority(),
      (trail) => judgmentAccuracy.run(trail),
      { bin, repoRoot: REPO_ROOT },
    );
    expect(rows).toEqual(STORY_35_ACCURACY);
    expect(rows[0]).toMatchObject({ rung: 0, labelled: 1, correct: 0, unlabelled: 1, accuracy: 0 });
  });
});

describe("guild/story-35-single-rung-override-refused", () => {
  it("generates no override for a one-rung policy, so telar refuses the open before any case opens", () => {
    expect(P.overrideProtocol(RELEASE_READY, SINGLE_RUNG)).toBeUndefined();
    const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
    const dir = mkdtempSync(path.join(tmpdir(), "telar-guild-override-"));
    try {
      const file = path.join(dir, "single-rung.scenario.json");
      const trail = path.join(dir, "trail.sqlite");
      writeFileSync(file, JSON.stringify(story35SingleRung()));
      const check = invokeTelar(bin, ["check", "scenario", file], { cwd: REPO_ROOT });
      expect(check.exitCode).not.toBe(0);
      expect(check.stdout + check.stderr).toContain("unknown identifier release-ready-override");
      const run = invokeTelar(bin, ["scenario", "run", "--trail", trail, file], { cwd: REPO_ROOT });
      expect(run.exitCode).not.toBe(0);
      const opened = existsSync(trail) ? withTrail(trail, (t) => casesOpened.run(t))[0]?.n : 0;
      expect(opened).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
