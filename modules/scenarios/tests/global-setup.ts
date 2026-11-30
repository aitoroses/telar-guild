import path from "node:path";
import type { TestProject } from "vitest/node";
import { resolvePinnedTelarBin } from "../../primitives/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

declare module "vitest" {
  export interface ProvidedContext {
    // The pinned telar binary, built once here. Tests inject it instead of rebuilding it:
    // every resolvePinnedTelarBin call relinks the binary under cargo's lock.
    telarBin: string;
  }
}

export function setup(project: TestProject): void {
  project.provide("telarBin", resolvePinnedTelarBin({ repoRoot: REPO_ROOT }).binPath);
}
