/** Current runner and ACP launch specs cannot isolate an untrusted repository or remove ambient credentials. */
export const investigationSeats = {
  retro: { manual: true },
  gardener: { manual: true },
} as const;

export const isInvestigator = (role: string): boolean => Object.hasOwn(investigationSeats, role);

export const isolationRequired =
  "Investigation requires isolation from credentials, network and host workspaces.";
