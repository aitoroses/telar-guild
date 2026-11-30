import path from "node:path";
import { resolvePinnedTelarBin } from "../../primitives/index.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

export function setup(): void {
  resolvePinnedTelarBin({ repoRoot: REPO_ROOT });
}
