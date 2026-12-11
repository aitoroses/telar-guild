import type { RunnerSeatRef, WorldPowers } from "telar/spec";
import { readGuildRules, type GuildRules } from "../workspace/index.ts";
import type { BbOptions } from "./bb-options.ts";

function multiAreaProjectArea(seat: RunnerSeatRef, rules: GuildRules): string | undefined {
  if ((rules.areas?.length ?? 0) <= 1) return undefined;
  if (seat.binding.kind !== "field" || seat.binding.field !== "project") return undefined;
  return rules.projects?.[seat.binding.value]?.area;
}

export function resolveParentThread(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  if (options.parentThread !== undefined) return options.parentThread;
  const seatThread = (role: string, eligibleFor?: string): string | undefined => {
    const seats = powers.read.seats({
      role,
      ...(eligibleFor !== undefined ? { eligibleFor } : {}),
    });
    for (const s of seats) {
      if (s.id === seat.seat) continue;
      const ref = s.holder?.["ref"];
      if (typeof ref === "string" && ref.length > 0) return ref;
    }
    return undefined;
  };
  const areaSeatThread = (areaId: string | undefined): string | undefined => {
    if (areaId === undefined) return undefined;
    for (const s of powers.read.seats({ role: "area" })) {
      if (s.id === seat.seat || s.binding.kind !== "ancestor") continue;
      if (powers.read.case(s.binding.case)?.data["area"] !== areaId) continue;
      const ref = s.holder?.["ref"];
      if (typeof ref === "string" && ref.length > 0) return ref;
    }
    return undefined;
  };
  const rules = readGuildRules(powers.read);
  const multiArea = (rules.areas?.length ?? 0) > 1;
  const caseId =
    seat.binding.kind === "case" || seat.binding.kind === "ancestor"
      ? seat.binding.case_id
      : undefined;
  switch (seat.role) {
    case "chief-of-staff":
    case "maintainer":
    case "user":
      return undefined;
    case "area":
    case "area-architect":
      return multiArea ? undefined : seatThread("chief-of-staff");
    case "lead":
    case "architect": {
      const projectArea = multiAreaProjectArea(seat, rules);
      if (projectArea !== undefined) return areaSeatThread(projectArea);
      return seatThread("chief-of-staff");
    }
    case "topic":
      return seatThread("area", caseId) ?? seatThread("chief-of-staff");
    case "builder":
    case "verifier":
    case "reviewer":
      return seatThread("lead", caseId) ?? seatThread("chief-of-staff");
    default:
      return undefined;
  }
}
