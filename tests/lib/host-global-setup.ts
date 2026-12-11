import { mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import type { TestProject } from "vitest/node";
import { resolvePinnedTelarBin } from "../../modules/primitives/index.ts";
import { REPO_ROOT, SCRATCH, buildCheckedRoot } from "./host-harness.ts";

declare module "vitest" {
  export interface ProvidedContext {
    // One checked outside-config template shared read-only across all split host test files.
    checkedRoot: string;
  }
}

export async function setup(project: TestProject): Promise<() => void> {
  const scratch = mkdtempSync(path.join(SCRATCH, "guild-telar-checked-"));
  const binPath = resolvePinnedTelarBin({ repoRoot: REPO_ROOT }).binPath;
  const checkedRoot = await buildCheckedRoot(binPath, scratch);
  project.provide("checkedRoot", checkedRoot);
  return () => {
    rmSync(scratch, { recursive: true, force: true });
  };
}
