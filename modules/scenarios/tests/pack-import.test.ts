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
