export interface RoleSeatingOptions {
  readonly binding?: "all" | "scope" | "case";
  readonly manual?: boolean;
  readonly threadId?: string;
  readonly runner?: "bb" | "claude" | "claude-code";
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly options?: readonly string[];
}

export interface HostSeatingOptions {
  readonly runner?: "bb" | "claude" | "claude-code";
  readonly bbBin?: string;
  readonly claudeBin?: string;
  readonly project?: string;
  readonly parentThread?: string;
  readonly environment?: string;
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
  readonly options?: readonly string[];
  readonly roles?: Readonly<Record<string, RoleSeatingOptions>>;
}

export interface GuildHostGrantOptions {
  readonly builderPushBranches?: readonly string[];
  readonly githubApi?: Readonly<Record<string, unknown>>;
  readonly extraProcess?: readonly Readonly<Record<string, unknown>>[];
}

export interface GuildHostConfigInput {
  readonly name: string;
  readonly spec?: Readonly<Record<string, unknown>>;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating?: HostSeatingOptions;
  readonly grants?: GuildHostGrantOptions;
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
}

export interface GuildHostConfig {
  readonly name: string;
  readonly spec: Readonly<Record<string, unknown>>;
  readonly initialCases?: readonly Readonly<Record<string, unknown>>[];
  readonly seating: HostSeatingOptions & {
    readonly roles: Readonly<Record<string, RoleSeatingOptions>>;
  };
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
