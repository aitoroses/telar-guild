import type { AdmittedProject } from "./admit.ts";

export type SeenPath = "check" | "judgment" | "none";

export function seenPath(project: AdmittedProject): SeenPath {
  if (!project.data.productionReady) return "none";
  let hasJudgment = false;
  for (const repo of project.repos) {
    const check = repo.data.productionCheck;
    switch (check["_tag"]) {
      case "Endpoint":
      case "LogQuery":
        return "check";
      case "AgentJudgment":
        hasJudgment = true;
        break;
      case "NotProductionReady":
        break;
      default: {
        const exhaustive: never = check;
        return exhaustive;
      }
    }
  }
  return hasJudgment ? "judgment" : "none";
}
