import type { RosterInput } from "telar/spec";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import type { AdmittedGuildConfig } from "./admit.ts";
import type { ProviderCandidate } from "./schema.ts";

export function projectRoster(config: AdmittedGuildConfig): RosterInput {
  const caps: Record<string, number> = {};
  const recordCaps = (candidates: readonly ProviderCandidate[] | undefined): void => {
    if (candidates === undefined) return;
    for (const candidate of candidates) {
      if (candidate.cap !== undefined && !Object.hasOwn(caps, candidate.provider)) {
        caps[candidate.provider] = candidate.cap;
      }
    }
  };
  const pool = config.data.providerPool;
  if (pool !== undefined) {
    recordCaps(pool.default);
    if (pool.roles !== undefined) {
      for (const role of GUILD_ROLE_NAMES) {
        recordCaps(pool.roles[role]);
      }
    }
  }
  return {
    seating: {},
    caps,
    spendCapUsd: config.data.defaults.spendCapUsd,
  };
}
