import {
  CLAUDE_CODE_RUNNER_ID,
  type GranteeGrantsDecl,
  type ProcessGrantDecl,
  type Seating,
} from "telar/spec";
import { BB_DEFAULT_BIN } from "./runners/bb-cli.ts";
import { BB_RUNNER_ID, type bbRunner } from "./runners/bb.ts";

export type GuildSeating = Seating<readonly [typeof bbRunner]>;

export const DEFAULT_GUILD_SEATING: GuildSeating = {
  runner: BB_RUNNER_ID,
  roles: {
    user: { manual: true },
    "chief-of-staff": { binding: "all" },
    lead: { binding: "scope" },
    builder: { binding: "scope" },
    architect: { binding: "case" },
    verifier: { binding: "case" },
    reviewer: { binding: "case" },
    maintainer: { binding: "all" },
  },
};

function bbExecutable(options: unknown): string {
  if (typeof options === "object" && options !== null && !Array.isArray(options)) {
    const bin: unknown = Reflect.get(options, "bin");
    if (typeof bin === "string" && bin.trim().length > 0) return bin;
  }
  return BB_DEFAULT_BIN;
}

export interface RunnerProcessGrantSet {
  readonly guild: readonly ProcessGrantDecl[];
  readonly std: readonly ProcessGrantDecl[];
}

/** Derives per-grantee runner process grants from the effective guild seating. */
export function deriveRunnerProcessGrants(
  seating: GuildSeating = DEFAULT_GUILD_SEATING,
): RunnerProcessGrantSet {
  const defaultRunner = seating.runner ?? CLAUDE_CODE_RUNNER_ID;
  const defaultBin = bbExecutable(seating.options);
  const bbBins = new Set<string>();
  let usesClaude = false;
  const record = (runner: string, options: unknown): void => {
    if (runner === BB_RUNNER_ID) {
      bbBins.add(options !== undefined ? bbExecutable(options) : defaultBin);
    } else if (runner === CLAUDE_CODE_RUNNER_ID) {
      usesClaude = true;
    }
  };
  const roleEntries = Object.values(seating.roles ?? {});
  if (roleEntries.length === 0) {
    record(defaultRunner, seating.options);
  } else {
    for (const role of roleEntries) {
      if (role.manual !== true) record(role.runner ?? defaultRunner, role.options);
    }
  }
  const guild = [...bbBins]
    .toSorted()
    .map((executable) =>
      Object.freeze({ executable, argsPrefix: Object.freeze(["thread"] as const) }),
    );
  const std = usesClaude
    ? [Object.freeze({ executable: "claude", argsPrefix: Object.freeze([] as const) })]
    : [];
  return Object.freeze({ guild: Object.freeze(guild), std: Object.freeze(std) });
}

export function attachRunnerGrants(
  base: Readonly<Record<string, GranteeGrantsDecl>>,
  seating?: GuildSeating,
): Readonly<Record<string, GranteeGrantsDecl>> {
  const derived = deriveRunnerProcessGrants(seating);
  const out: Record<string, GranteeGrantsDecl> = { ...base };
  for (const [key, list] of [
    ["guild", derived.guild],
    ["telar.std", derived.std],
  ] as const) {
    if (list.length === 0) continue;
    const existing = out[key];
    out[key] = Object.freeze({
      ...existing,
      process: Object.freeze([...(existing?.process ?? []), ...list]),
    });
  }
  return Object.freeze(out);
}
