import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { resolvePinnedTelarBin } from "../../modules/primitives/index.ts";
import { prepareRustToolchain } from "./cargo-proof-harness.ts";
import { REPO_ROOT, SCRATCH, buildCheckedRoot } from "./host-harness.ts";

declare module "vitest" {
  export interface ProvidedContext {
    // One checked outside-config template shared read-only across all split host test files.
    checkedRoot: string;
    cargoDir: string;
  }
}

export async function setup(project: TestProject): Promise<() => void> {
  const binPath = resolvePinnedTelarBin({ repoRoot: REPO_ROOT }).binPath;
  const needsCargo = project.vitest.state
    .getPaths()
    .some((file) => /^host-cargo-(accounting|concurrent)\.test\.ts$/.test(path.basename(file)));
  const scratch = mkdtempSync(path.join(SCRATCH, "guild-telar-checked-"));
  const cleanup = () => rmSync(scratch, { recursive: true, force: true });
  try {
    const [root, cargo] = await Promise.allSettled([
      buildCheckedRoot(binPath, scratch),
      needsCargo ? prepareRustToolchain() : undefined,
    ]);
    if (root.status === "rejected") throw root.reason;
    if (cargo.status === "rejected") throw cargo.reason;
    project.provide("checkedRoot", root.value);
    if (cargo.value !== undefined) project.provide("cargoDir", cargo.value);
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
}
