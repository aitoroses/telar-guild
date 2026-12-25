import { expect } from "vitest";
import type { InvestigationIO } from "../scripts/investigation-analysis.ts";

export const sample = {
  protocol: "outcome",
  case: "c-000004",
  repo: "api",
  title: "Correct fixture",
  state: "closed",
  turns: [
    {
      seat: "s-000002",
      role: "builder",
      fact: "f-000032",
      result: "done",
      session: "private-history",
      profile: "private-profile",
    },
  ],
} as const;
export function fixture(): { io: InvestigationIO; interviews: string[][] } {
  const interviews: string[][] = [];
  const io: InvestigationIO = {
    query: () => [sample],
    data: () => ({ project: "app", repo: "api", head: "revision", doneWhen: "Fixture passes" }),
    source: () => "One command runs the checks",
    ask: (prompt, context) => {
      expect(JSON.stringify(context)).not.toContain("private-");
      return prompt.includes("open question")
        ? { question: "What told you it was ready?" }
        : {
            summary: "No further action",
            proposal: null,
            environment: "Working",
            assignment: "Clear",
            project: "One check",
            recollection: "Ran check",
            verification: "Evidence agrees",
          };
    },
    interview: (...args) => {
      interviews.push(args);
      return "Sensitive raw answer";
    },
  };
  return { io, interviews };
}

export const retro = { ref: "team:s-000003:c-000009:retro", project: "app", interviews: true };
