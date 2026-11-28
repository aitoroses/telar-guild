import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  TRACER_SPEC_REL,
  buildTracerScenarios,
  invokeTelar,
  resolvePinnedTelarBin,
  tracerCompiledSpec,
} from "../index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const CORE_DIR = path.join(REPO_ROOT, "scenarios", "core");

describe("T5 tracer-bullet core scenarios", () => {
  const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT });

  it("keeps scenarios/core/guild.spec.jcs and tracer scenarios in exact parity with tracer-pack and passes pinned telar", () => {
    const specPath = path.resolve(CORE_DIR, TRACER_SPEC_REL);
    expect(readFileSync(specPath, "utf8")).toBe(`${tracerCompiledSpec().canonical}\n`);

    const expected = buildTracerScenarios();
    const files: string[] = [];
    for (const item of expected) {
      const filePath = path.join(CORE_DIR, item.fileName);
      expect(JSON.parse(readFileSync(filePath, "utf8"))).toEqual(item.scenario);
      files.push(filePath);
    }

    const checked = invokeTelar(bin, ["check", "scenario", ...files], { cwd: REPO_ROOT });
    expect(checked.exitCode, checked.stderr).toBe(0);

    const ran = invokeTelar(bin, ["scenario", "run", ...files], { cwd: REPO_ROOT });
    expect(ran.exitCode, ran.stderr).toBe(0);
    for (const item of expected) {
      expect(ran.stdout).toContain(item.scenario.id);
    }
  });
});
