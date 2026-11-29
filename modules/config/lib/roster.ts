import type { RosterInput, SeatBindingDecl } from "telar/spec";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import type { AdmittedGuildConfig } from "./admit.ts";

export function projectRoster(config: AdmittedGuildConfig): RosterInput {
  const seating: Record<string, SeatBindingDecl> = {};
  for (const role of GUILD_ROLE_NAMES) {
    const binding = config.data.seating[role];
    if (binding !== undefined) seating[role] = binding;
  }
  return {
    seating,
    caps: Object.fromEntries(config.data.accounts.map(({ id, cap }) => [id, cap])),
    spendCapUsd: config.data.defaults.spendCapUsd,
  };
}
