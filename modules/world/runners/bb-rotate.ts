import type { RunnerSeatRef, WorldPowers } from "telar/spec";
import { bbProjectCreateArgs, parseBbProjectCreate } from "./bb-cli.ts";
import type { BbOptions } from "./bb-options.ts";
import { requireRoot } from "../workspace/index.ts";

type RunBb = (
  options: BbOptions,
  args: readonly string[],
  powers: WorldPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef },
) => string;

/** The installation's one bb project: the team's `options.project`, or the idempotent `bb project create`. */
export function ensureBbProject(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: WorldPowers,
  runBb: RunBb,
): string {
  return (
    options.project ??
    parseBbProjectCreate(
      runBb(options, bbProjectCreateArgs(seat.installation, requireRoot(powers, "config")), powers),
    ).id
  );
}
