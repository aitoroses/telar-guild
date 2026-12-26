import { mkdtempSync } from "node:fs";
import path from "node:path";
import { resolvePinnedTelarBin } from "../../modules/primitives/index.ts";
import { closeRuns } from "./closed-runs-world.ts";
import { REPO_ROOT, SCRATCH, buildCheckedRoot } from "./host-harness.ts";

// Closes `runs` directed Gardens on an isolated synthetic team and prints how to reach it. The
// caller removes `scratch`. Used by scripts/time-closed-investigation-costs.sh.
const scratch = mkdtempSync(path.join(SCRATCH, "time-closed-costs-"));
const bin = resolvePinnedTelarBin({ repoRoot: REPO_ROOT }).binPath;
const root = await buildCheckedRoot(bin, scratch);
const world = await closeRuns(bin, root, scratch, "timed", Number(process.argv[2] ?? 12), false);
console.log(
  JSON.stringify({
    scratch,
    bin,
    cwd: world.config,
    home: world.home,
    env: world.env,
    chief: world.chief,
    closed: world.closed,
    cachePath: world.cachePath,
  }),
);
