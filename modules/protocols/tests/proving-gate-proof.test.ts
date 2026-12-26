import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { guildInstallation } from "../index.ts";

// Proof from the order: the verifier proves on the outcome before the build, the proof protocol
// is gone, and later readings converge on prior findings.

const ROOT = path.resolve(import.meta.dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("proving gate and convergent readings proof", () => {
  const spec = guildInstallation(testConfig());
  const outcome = spec.protocols["outcome"];
  if (outcome === undefined) throw new Error("outcome protocol missing");
  const stepNamed = (name: string) => outcome.steps.find((s) => s.name === name);

  it("adds proving between going and building and deletes the proof protocol", () => {
    expect(outcome.states).toContain("proving");
    expect(spec.protocols["proof"]).toBeUndefined();
    expect(stepNamed("build-with-proof")).toBeUndefined();
    expect(stepNamed("prove-before-build")).toMatchObject({ from: "going", to: "proving" });
    expect(stepNamed("proof-ready")).toMatchObject({ from: "proving", to: "building" });
    expect(stepNamed("escalate-proving")).toBeUndefined();
    expect(JSON.stringify(stepNamed("proof-ready")?.needs)).toContain('"verifier"');
    const results = JSON.stringify([stepNamed("result"), stepNamed("already-met")]);
    expect(results).not.toContain('"proof"');
  });

  it("records priorFindings on every reopen into building", () => {
    for (const name of ["reopen", "reopen-ci-failed", "reopen-merging", "grant-extra-reopen"]) {
      const step = stepNamed(name);
      expect(JSON.stringify(step?.then), name).toContain('"targetField":"priorFindings"');
      // A granted reopen waits in reopen-granted, and every step out of it goes to building.
      const next = outcome.steps.filter((s) => s.from === step?.to && step?.to !== "building");
      expect([step?.to, ...next.map((s) => s.to)].at(-1), name).toBe("building");
      expect(new Set(next.map((s) => s.to)).size, name).toBeLessThanOrEqual(1);
    }
  });

  it("carries the structured proof and prior findings in outcome and reading data", () => {
    const outcomeData = JSON.stringify(spec.schemas["outcome-data"]);
    for (const field of ["proofScenarios", "proofChecks", "priorFindings"]) {
      expect(outcomeData).toContain(`"${field}"`);
    }
    const readingData = JSON.stringify(spec.schemas["reading-data"]);
    for (const field of [
      "invariants",
      "outOfScope",
      "priorFindings",
      "priorResolutions",
      "proofChecks",
    ]) {
      expect(readingData).toContain(`"${field}"`);
    }
    const proofAnswer = JSON.stringify(spec.schemas["proof-written"]);
    for (const field of ["scenarios", "checks", "title", "setup", "command", "expected"]) {
      expect(proofAnswer).toContain(`"${field}"`);
    }
    const breakReading = JSON.stringify(spec.schemas["break-reading"]);
    expect(breakReading).toContain('"priorResolutions"');
    expect(breakReading).toContain('"fixed"');
    expect(breakReading).toContain('"still-open"');
    expect(spec.schemas["proof-data"]).toBeUndefined();
  });

  it("guides the verifier, builder and reviewer in the spec and the guild skill", () => {
    const skill = read("skills/guild/SKILL.md");
    const verifier = spec.roles["verifier"]?.guide ?? "";
    const builder = spec.roles["builder"]?.guide ?? "";
    const reviewer = spec.roles["reviewer"]?.guide ?? "";
    const inputs = ["doneWhen", "approvalTerms", "invariants", "outOfScope"];
    for (const stage of ["outcome", "reading"]) {
      expect(spec.roles["verifier"]?.brief).toHaveProperty(
        `${stage}.fields`,
        expect.arrayContaining(inputs),
      );
    }
    expect(verifier.split("\n\n")[0]).toContain(inputs.join(", "));
    expect(JSON.stringify(spec.schemas["outcome-data"])).toContain("including approvalTerms");
    for (const text of [verifier, skill]) {
      expect(text).toContain("proving");
      expect(text).toContain("proofChecks");
      for (const field of inputs) expect(text).toContain(field);
      expect(text).toContain("compare outputs on the same inputs");
      expect(text).toContain("Require identical files only when specified");
      expect(text).toContain("even if you dispute the check");
    }
    for (const text of [builder, skill]) expect(text).toContain("proofChecks");
    for (const text of [reviewer, skill]) {
      expect(text).toContain("priorFindings");
      expect(text).toContain("priorResolutions");
      expect(text).not.toMatch(/duplicate fact homes/i);
    }
  });

  it("documents the change in work-and-roles and two new ADRs", () => {
    const doc = read("docs/learn/work-and-roles.md");
    expect(doc).toContain("proving");
    expect(doc).toContain("priorFindings");
    expect(doc).toContain("priorResolutions");
    const adrs = readdirSync(path.join(ROOT, "docs/adr"));
    expect(adrs.some((f) => f.startsWith("0081-"))).toBe(true);
    expect(adrs.some((f) => f.startsWith("0082-"))).toBe(true);
  });

  it("keeps every production file under 1,000 lines", () => {
    const modules = path.join(ROOT, "modules");
    const tooLong: string[] = [];
    for (const mod of readdirSync(modules)) {
      if (mod === "scenarios") continue;
      const lib = path.join(modules, mod, "lib");
      if (!existsSync(lib)) continue;
      for (const file of readdirSync(lib, { recursive: true, encoding: "utf8" })) {
        if (!file.endsWith(".ts")) continue;
        const lines = readFileSync(path.join(lib, file), "utf8").split("\n").length;
        if (lines >= 1000) tooLong.push(`${mod}/lib/${file}: ${lines}`);
      }
    }
    expect(tooLong).toEqual([]);
  });
});
