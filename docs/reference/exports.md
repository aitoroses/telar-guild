# Exports

Public TypeScript surface exported by `installation/installation.d.mts` and published with every `telar-guild` release (`github:aitoroses/telar-guild@<tag>`).

<!-- x-release-please-start-version -->

## guild

```ts
import {
  guild,
  type GuildHostConfig,
  type GuildHostConfigInput,
} from "github:aitoroses/telar-guild@v0.75.62";
import type { DeclareFrame, InstallationCallReply } from "telar/spec";

export const checkGuild: {
  readonly name: "guild";
  readonly declare: DeclareFrame<"guild">;
  readonly config: (options: GuildHostConfigInput) => GuildHostConfig;
  readonly call: (frame: unknown) => InstallationCallReply;
} = guild;
```

Primary installation object imported in `telar.config.ts`. Calling `guild.config(options)` accepts a [`GuildHostConfigInput`](#guildhostconfiginput), expands `areas` and `initialCases` into [`OpeningInput`](#openinginput) entries, and returns a [`GuildHostConfig`](#guildhostconfig). When team admission fails, `config` returns the normalized object without `spec` so `telar check` reports every refusal with its path and fix.

Learn: [Three layers](../learn/why-guild.md#three-layers), [Configuration and seating](../learn/configuration-and-seating.md).

## work

```ts
import { work } from "github:aitoroses/telar-guild@v0.75.62";

const target = "group:example/project#7";
export const move = work.prioritize({
  target,
  position: "before",
  before: "case:c-000002",
  reason: "Unblocks the release",
});
export const clear = work.clearPriority({ target, reason: "Release shipped" });
```

Both functions build a `Prioritize` answer. The chief of staff submits it on the root conversation. Telar checks authority and validates the answer on submission.

Use `group:owner/repository#number` for a spec or `case:id` for one outcome. Both functions require a reason. `work.prioritize` accepts `position: "first"` or `position: "before"` with a ranked target in `before`. Set `expiresAtMs` to a UTC deadline in milliseconds for a temporary order. `work.clearPriority` removes the target’s position. An outcome then follows its spec again.

Learn more about [outcomes and orders](../learn/work-and-roles.md#outcomes-and-orders).

## declare

```ts
import { declare } from "github:aitoroses/telar-guild@v0.75.62";
import type { DeclareFrame } from "telar/spec";

export const checkDeclare: DeclareFrame<"guild"> = declare;
```

Static installation declaration frame read by `telar` to discover guild's name (`"guild"`), capabilities (`process`, `network`, `read`, `files`), runners, observers, actions, views, evaluators, and default seating. Consumed by `telar` directly rather than team config files.

Learn: [Three layers](../learn/why-guild.md#three-layers), [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners).

## call

```ts
import { call } from "github:aitoroses/telar-guild@v0.75.62";
import type { InstallationCallReply } from "telar/spec";

export const checkCall: (frame: unknown) => InstallationCallReply = call;
```

JSON-frame dispatcher invoked by `telar` for installation entry points (`install:admit`, `install:spec`, `install:pack`, `install:test`, observers, runners, and fills such as `hook:guild.send`). Returns an `InstallationCallReply`; invalid inputs or refused checks yield structured `PluginCallError` replies (`INVALID_CONFIG`, `INVALID_INPUT`, `MISSING_HOOK_EXPORT`).

Learn: [Three layers](../learn/why-guild.md#three-layers), [Briefs, typed refs, and acks](../learn/needs-and-messages.md#briefs-typed-refs-and-acks).

## GuildHostConfigInput

```ts
import type { GuildHostConfigInput, Seating } from "github:aitoroses/telar-guild@v0.75.62";
import type { NetworkGrantDecl, ProcessGrantDecl } from "telar/spec";

export const checkGuildHostConfigInput = (
  input: GuildHostConfigInput,
): {
  readonly name: string;
  readonly seating?: Seating;
  readonly slots?: {
    readonly build?: number | { readonly limit: number; readonly reserved: number };
  };
  readonly initialCases?: GuildHostConfigInput["initialCases"];
  readonly grants?: {
    readonly githubApi?: NetworkGrantDecl;
    readonly extraProcess?: readonly ProcessGrantDecl[];
  };
  readonly machine?: GuildHostConfigInput["machine"];
  readonly checks?: { readonly command?: readonly string[] };
  readonly pollIntervalMs?: number;
  readonly defaults?: GuildHostConfigInput["defaults"];
  readonly accounts?: GuildHostConfigInput["accounts"];
  readonly routing?: GuildHostConfigInput["routing"];
  readonly areas?: GuildHostConfigInput["areas"];
  readonly projects?: GuildHostConfigInput["projects"];
} => input;
```

Input object passed to [`guild`](#guild)`.config(...)`. `name` is required; all other top-level sections are optional and validated strictly on `telar check` with `CHECK_FAILED` on invalid types, unknown areas/projects/accounts/kinds, or conflicting cache files. See [Team configuration](config.md) for every nested field, refusal, and measure.

Learn: [Areas, projects, and repos](../learn/why-guild.md#areas-projects-and-repos), [Project kinds and specificity](../learn/configuration-and-seating.md#project-kinds-and-specificity), [Concurrency slots](../learn/configuration-and-seating.md#concurrency-slots).

## GuildHostConfig

```ts
import type {
  GuildHostConfig,
  GuildHostConfigInput,
  OpeningInput,
} from "github:aitoroses/telar-guild@v0.75.62";
import type { TelarSpecV1 } from "telar/spec";

export const checkGuildHostConfig = (
  config: GuildHostConfig,
): Omit<GuildHostConfigInput, "initialCases"> & {
  readonly openings?: unknown;
  readonly initialCases?: readonly OpeningInput[];
  readonly spec?: TelarSpecV1;
} => config;
```

Return type of [`guild`](#guild)`.config(...)` exported as the default export of `telar.config.ts`. Moves the team's openings to `openings`, translates effective areas and openings into telar `initialCases` ([`OpeningInput`](#openinginput)), and attaches the compiled `spec` once team admission succeeds.

Learn: [Three layers](../learn/why-guild.md#three-layers), [Openings](../learn/configuration-and-seating.md#openings).

## OpeningInput

```ts
import type { OpeningInput } from "github:aitoroses/telar-guild@v0.75.62";

type OpeningInputShape = {
  readonly kind: "open";
  readonly protocol: "area" | "conversation" | "outcome";
  readonly scope?: string;
  readonly data: Readonly<Record<string, unknown>>;
};

export const checkOpeningInput = (opening: OpeningInput): OpeningInputShape => opening;
export const checkOpeningInputFromShape = (opening: OpeningInputShape): OpeningInput => opening;
```

Normalized `open` instruction in [`GuildHostConfig`](#guildhostconfig)`.initialCases` (`protocol` is `"area"` for effective areas, or `"conversation"` or `"outcome"` for scripted openings). `telar host` opens each entry once, keyed by its content hash; unknown areas or projects fail admission before any case opens.

Learn: [Openings](../learn/configuration-and-seating.md#openings).

## Seating

```ts
import type { GuildRunnerChoice, RoleSeating } from "github:aitoroses/telar-guild@v0.75.62";
import type { Seating } from "github:aitoroses/telar-guild@v0.75.62";

export const checkSeating = (
  seating: Seating,
): GuildRunnerChoice & {
  readonly roles?: Readonly<Record<string, RoleSeating>>;
} => seating;
```

Top-level `seating` configuration on [`GuildHostConfigInput`](#guildhostconfiginput). Seats each role keyed by guild role name in `roles` ([`RoleSeating`](#roleseating)), and may set a default [`GuildRunnerChoice`](#guildrunnerchoice) for roles seated on no profile. Guild's default seating seats no automated role: `telar check` refuses a configuration that leaves a role the work needs without a seat (`UNKNOWN_RUNNER`), so a team seats every role it uses, and nothing reroutes a role to another ([Seating and runners](../learn/configuration-and-seating.md#seating-and-runners)). Invalid runners or options fail admission with `INVALID_SEATING`, and `"guild/runner/bb/1"`, at `seating.runner` or `seating.roles.<role>.runner`, fails it with `RETIRED_RUNNER`.

Learn: [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners).

## RoleSeating

```ts
import type {
  GuildRunnerChoice,
  RoleSeating,
  RuntimeSeating,
} from "github:aitoroses/telar-guild@v0.75.62";

export const checkRoleSeating = (
  roleSeating: RoleSeating,
):
  | ({ readonly manual?: boolean } & GuildRunnerChoice)
  | RuntimeSeating
  | {
      readonly manual: false;
      readonly runner: "guild/runner/investigation/1";
      readonly options?: never;
    } => roleSeating;
```

Per-role entry under [`Seating`](#seating)`.roles`. Set `manual: true` for human-driven seats (such as `user`), seat the role on runtime profiles with a [`RuntimeSeating`](#runtimeseating), or supply a [`GuildRunnerChoice`](#guildrunnerchoice) to override the default runner or options for that role.

Learn: [Roles](../learn/work-and-roles.md#roles), [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners).

## RuntimeSeating

```ts
import type { RuntimeSeating } from "github:aitoroses/telar-guild@v0.75.62";

export const architect: RuntimeSeating = {
  mode: "turn",
  profiles: [
    {
      runtime: "guild/runtime/acp/1",
      account: "primary",
      cfg: { executable: "claude-agent-acp", model: "opus" },
    },
  ],
};
```

Per-role entry under [`Seating`](#seating)`.roles` that seats the role on one runtime `profile` or an ordered failover list of `profiles`, never both, and never with a `runner` or `options`. A role seated this way does not inherit `seating.runner`. The guild runtime `guild/runtime/acp/1` runs each turn in the seat's worktree; see [`guild/runtime/acp/1`](runners.md#guildruntimeacp1). Optional `surface` names the surface `telar attach` opens the role's seat on when no `--surface` is given, such as [`guild/surface/bb/1`](runners.md#guildsurfacebb1); it never changes who wakes the role.

Learn: [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners).

## GuildRunnerChoice

<a id="bboptions"></a>

```ts
import type { GuildRunnerChoice } from "github:aitoroses/telar-guild@v0.75.62";
import type { ClaudeCodeRunnerId, ClaudeCodeRunnerOptions } from "telar/std";

export const checkGuildRunnerChoice = (
  choice: GuildRunnerChoice,
):
  | { readonly runner: ClaudeCodeRunnerId; readonly options?: ClaudeCodeRunnerOptions }
  | { readonly runner?: undefined; readonly options?: ClaudeCodeRunnerOptions } => choice;
```

Runner choice for a role seated on no profile: `telar/std`'s headless Claude Code runner (`ClaudeCodeRunnerId` with `ClaudeCodeRunnerOptions`). Omitting `runner` inherits `seating.runner`, and a role with neither has no seat, which `telar check` refuses with `UNKNOWN_RUNNER` when the work needs that role. Guild registers no runner of its own: its bb runner was removed and is refused with `RETIRED_RUNNER`.

Learn: [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners).

## WorkspaceCacheFile

```ts
import type { WorkspaceCacheFile } from "github:aitoroses/telar-guild@v0.75.62";

export const checkWorkspaceCacheFile = (
  file: WorkspaceCacheFile,
): {
  readonly path: string;
  readonly content: string;
} => file;
```

One declarative cache file entry in `projects[].repos[].workspaceCacheFiles`. `path` must be a safe relative path (no `..`, `.`, leading/trailing `/`, `\`, control chars, or managed `s-<digits>` seat directories), and `content` may use `{{cache}}` which expands to `<roots/cache>/<repo.id>`. Unsafe paths fail with `InvalidValue`; conflicting content or overlapping prefixes fail with `ConflictingWorkspaceCacheFile`.

Learn: [Workspaces and caches](../learn/configuration-and-seating.md#workspaces-and-caches).

<!-- x-release-please-end -->
