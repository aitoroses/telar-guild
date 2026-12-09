import type {
  EffortLevel,
  FallbackSeatBindingDecl,
  RosterInput,
  SeatBindingDecl,
} from "telar/spec";
import { GUILD_ROLE_NAMES } from "../../primitives/index.ts";
import type { AdmittedGuildConfig } from "./admit.ts";
import type { Effort, FallbackSeating } from "./schema.ts";

function toTelarEffort(effort: Effort): EffortLevel {
  return effort === "xhigh" || effort === "max" ? "high" : effort;
}

function toFallbackBinding(binding: FallbackSeating): FallbackSeatBindingDecl {
  return {
    provider: binding.provider,
    model: binding.model,
    effort: toTelarEffort(binding.effort),
  };
}

export function projectRoster(config: AdmittedGuildConfig): RosterInput {
  const seating: Record<string, SeatBindingDecl> = {};
  for (const role of GUILD_ROLE_NAMES) {
    const binding = config.data.seating[role];
    if (binding !== undefined) {
      seating[role] = {
        ...toFallbackBinding(binding),
        ...(binding.fallback !== undefined
          ? { fallback: toFallbackBinding(binding.fallback) }
          : {}),
      };
    }
  }
  const slots =
    config.data.slots?.build !== undefined ? { build: config.data.slots.build } : undefined;
  return {
    seating,
    caps: Object.fromEntries(config.data.accounts.map(({ id, cap }) => [id, cap])),
    spendCapUsd: config.data.defaults.spendCapUsd,
    ...(slots !== undefined ? { slots } : {}),
  };
}
