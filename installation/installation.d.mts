import type { Seating } from "telar/spec";

export interface GuildHostGrantOptions {
  readonly builderPushBranches?: readonly string[];
  readonly githubApi?: Readonly<Record<string, unknown>>;
  readonly extraProcess?: readonly Readonly<Record<string, unknown>>[];
}

export interface GuildHostConfigInput {
  readonly name: string;
  readonly spec?: Readonly<Record<string, unknown>>;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating?: Seating;
  readonly grants?: GuildHostGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export interface GuildHostConfig {
  readonly name: string;
  readonly spec: Readonly<Record<string, unknown>>;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating?: Seating;
  readonly grants?: GuildHostGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export interface DeclareFrame {
  readonly type: "declare";
  readonly v: 1;
  readonly name: "guild";
  readonly capabilities: readonly string[];
  readonly opens: readonly string[];
  readonly fills: readonly string[];
  readonly wraps: readonly string[];
}

export declare const declare: DeclareFrame;
export declare const guildSpec: Readonly<Record<string, unknown>>;
export declare function call(frame: unknown): Readonly<Record<string, unknown>>;
export declare const guild: {
  readonly config: (options: GuildHostConfigInput) => GuildHostConfig;
};
