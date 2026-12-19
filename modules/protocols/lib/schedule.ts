import { engine, t, type EngineFieldDef } from "telar/spec";
import type { ImprovementPolicy } from "../../config/index.ts";

type Schedule = {
  readonly project: string;
  readonly repo: string;
  readonly modes: readonly string[];
  readonly everyOutcomes: number;
  readonly cadence: "daily" | "weekly" | "monthly" | "none";
  readonly participation?: "all" | "friction";
};

const schedule = t.struct({
  project: t.string({ nonEmpty: true }),
  repo: t.string(),
  modes: t.array(t.string({ nonEmpty: true }), { nonEmpty: true }),
  everyOutcomes: t.int({ min: 0 }),
  cadence: t.enum(["daily", "weekly", "monthly", "none"]),
  participation: t.optional(t.enum(["all", "friction"])),
});

// A source poll has no read principal. Project these rules into the area so that
// the chief can evaluate them against exactly the trail visible from their seat.
export function scheduleFields(
  policies: readonly (ImprovementPolicy & { readonly repos: readonly string[] })[],
): { readonly improvementSchedules?: EngineFieldDef } {
  const byArea = new Map<string, Schedule[]>();
  for (const { area, project, repos, retro, garden } of policies) {
    const add = (entry: Schedule) => {
      const list = byArea.get(area) ?? [];
      list.push(entry);
      byArea.set(area, list);
    };
    const participation = retro?.participation === "off" ? undefined : retro?.participation;
    if (retro && (retro.everyOutcomes || retro.cadence || participation)) {
      add({
        project,
        ...(participation ? { participation } : {}),
        repo: "",
        modes: ["retro"],
        everyOutcomes: retro.everyOutcomes ?? 0,
        cadence: retro.cadence ?? "none",
      });
    }
    const { weeds, rotation } = garden ?? {};
    for (const repo of repos) {
      if (weeds) {
        add({
          project,
          repo,
          modes: ["weeds"],
          everyOutcomes: weeds === "weekly" ? 0 : weeds.everyOutcomes,
          cadence: weeds === "weekly" ? "weekly" : "none",
        });
      }
      if (rotation) {
        add({ project, repo, modes: rotation.modes, everyOutcomes: 0, cadence: rotation.every });
      }
    }
  }
  return byArea.size === 0
    ? {}
    : {
        improvementSchedules: engine.byField(t.array(schedule), {
          field: "area",
          values: Object.fromEntries(byArea),
          default: [],
        }),
      };
}
