import * as Effect from "effect/Effect";
import type { SendHook } from "../../modules/config/index.ts";

export const restrictBetaToLead: SendHook = (input) => {
  const isBeta = input.case.project === "beta" || input.case.scope === "beta";
  if (isBeta && input.seat.role !== "lead") {
    return Effect.succeed({
      _tag: "Deny",
      reason: "beta project text may only reach lead seats",
    });
  }
  return Effect.succeed({ _tag: "Allow" });
};
