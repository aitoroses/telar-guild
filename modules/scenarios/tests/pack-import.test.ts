import { expect, it, vi } from "vitest";
import * as config from "../../config/index.ts";
import * as protocols from "../../protocols/index.ts";

it("builds test configurations and installations only when a pack runs", async () => {
  const fixtures = vi.spyOn(config, "testConfig");
  const compile = vi.spyOn(protocols, "guildInstallation");
  const { buildGateAdvisoryProofScenarios } = await import("../index.ts");

  expect(compile).not.toHaveBeenCalled();
  expect(fixtures).not.toHaveBeenCalled();
  buildGateAdvisoryProofScenarios();
  expect(fixtures).toHaveBeenCalled();
  expect(compile).toHaveBeenCalled();
});

it("shares an upcast origin inside one pack and builds a fresh one for the next run", async () => {
  const { buildUpcastProofScenarios } = await import("../index.ts");
  const pack = buildUpcastProofScenarios();
  const original = pack.find((file) => file.failsWith === undefined);
  const mutant = pack.find((file) => file.failsWith !== undefined);
  expect(original).toBeDefined();
  expect(mutant).toBeDefined();
  expect(new Set(pack.map((file) => file.scenario.spec)).size).toBe(1);
  expect(buildUpcastProofScenarios()[0]?.scenario.spec).not.toBe(original?.scenario.spec);
});
