export const GO = {
  _tag: "Go",
  decisions: [
    {
      decision: "Approve the smallest plan that meets the order.",
      why: "The plan covers the acceptance check and stays within the assigned budget.",
      evidence: [],
    },
  ],
} as const;
export const REDESIGN_REASON = [
  {
    decision: "Revisit the design with the same scope.",
    why: "The missing path fails the original acceptance check. Correcting the plan now avoids rebuilding it later.",
    evidence: [],
  },
] as const;
