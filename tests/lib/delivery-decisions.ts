export const GO = {
  _tag: "Go",
  decisions: [
    {
      decision: "Approve the scoped change.",
      why: "The regression check covers the requested behavior within the available budget.",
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
