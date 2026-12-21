import * as Schema from "effect/Schema";
import { GuildHostConfigInputSchema } from "../installation/entry.ts";
import {
  BUILT_IN_PROJECT_KINDS,
  GUILD_DEFAULT_SETTINGS,
  type ProjectKindPreset,
} from "../modules/config/index.ts";
import { VITAL_SIGN_CATALOG, type MeasureCatalogEntry } from "../modules/queries/index.ts";

export const REBUILD_CONFIG_DOC_CMD: string = "bash scripts/build-config-doc.sh";

type Json = Readonly<Record<string, unknown>>;
type Section =
  | "top"
  | "defaults"
  | "accounts"
  | "routing"
  | "areas"
  | "projects"
  | "repos"
  | "openings";

interface FieldMeta {
  readonly path: string;
  readonly section: Section;
  readonly example: string;
  readonly refusal: string;
  readonly drives: string;
  readonly recordedAs: string;
  readonly matchLevers: readonly string[];
  readonly pendingMeasures: readonly string[];
}

interface ExtractedField {
  readonly path: string;
  readonly type: string;
  readonly required: boolean;
}

const SECTION_TITLES: Readonly<Record<Section, string>> = {
  top: "Top-level settings",
  defaults: "Defaults and scoped settings",
  accounts: "Accounts",
  routing: "Routing",
  areas: "Areas",
  projects: "Projects",
  repos: "Repositories",
  openings: "Initial cases",
};

const SECTION_ORDER: readonly Section[] = [
  "top",
  "defaults",
  "accounts",
  "routing",
  "areas",
  "projects",
  "repos",
  "openings",
];

const OPAQUE = new Set([
  "seating",
  "grants.githubApi",
  "grants.extraProcess",
  "areas[].overrides",
  "projects[].overrides",
  "projects[].repos[].recipes",
  "projects[].repos[].ci",
  "projects[].repos[].productionCheck",
  "projects[].repos[].measures",
  "projects[].repos[].workspaceCacheFiles",
  "projects[].repos[].overrides",
  "initialCases[]",
]);

function isSection(value: string): value is Section {
  return Object.hasOwn(SECTION_TITLES, value);
}

const RAW_META_ROWS = `
improvements.approval | top | \`"user"\` | Choose \`"user"\` (default) or \`"tiered"\` | Approval policy shared by retro and garden | Project policy | |
retro | top | \`true\` | Boolean or settings with a positive outcome count | Suggest Retro every five completed outcomes per project | Project policy | |
garden | top | \`true\` | Boolean or settings with a positive outcome count | Suggest Garden every ten completed outcomes per repo | Project policy | |
defaults.improvements.approval | defaults | \`"tiered"\` | Same as \`improvements.approval\` | Override the top-level approval policy | Project policy | |
defaults.retro | defaults | \`{ cadence: "monthly" }\` | Same as \`retro\` | Replace the top-level retro setting | Project policy | |
defaults.garden | defaults | \`true\` | Same as \`garden\` | Replace the top-level garden setting | Project policy | |
name | top | \`"acme"\` | \`name\` empty or non-string (\`install:admit\`) | Installation home path and \`TELAR_SEAT\` prefix | Spec \`name\` | |
federation | top | \`true\` | \`InvalidType\` when not a boolean | Opts the installation into cross-instance \`delegation\` child cases, \`telar.std/observe/instance-case/1\`, and \`instances: ["*"]\` read-only grant on \`telar.std\` (default \`false\`, keeping product installations isolated) | Spec protocols and \`roster.grants["telar.std"].instances\` | |
machine.name | top | \`"shared"\` | Unknown shared installation or a reference to this team | Selects the installation that grants a turn | \`case-opened\` (lease) | |
machine.profiles | top | \`{ small: { runtime: "guild/runtime/acp/1", account: "one", cfg: { executable: "demo" } } }\` | Invalid runtime cfg or incompatible grouped profiles | Names concrete runtime settings. An optional \`group\` allows spending policy to choose among adjacent accounts with identical settings | \`case-opened\` (lease) | |
machine.stall.warnAfterMs | top | \`900000\` | Requires machine.roles.builder and a positive integer in milliseconds | Warns the chief after a lack of recorded progress | | |
machine.stall.reviewAfterMs | top | \`1800000\` | Must be an integer greater than warnAfterMs | Sets the earliest suspension review | | |
machine.roles | top | \`{ builder: ["small"] }\` | Unknown role or profile, duplicate account, or role also in \`seating.roles\` | Opts each listed role into allocation with profiles in preference order | \`seat-bound\` | |
seating | top | \`{ roles: { reviewer: { mode: "turn", profile: { runtime: "guild/runtime/acp/1", account: "primary", cfg: { executable: "claude-agent-acp" } } } } }\` | \`INVALID_SEATING\` on invalid runner or option, \`RETIRED_RUNNER\` on \`guild/runner/bb/1\`, or \`RUNNER_NOT_FOUND\` on \`telar host\` | Which runner and options wake each role | \`seat-bound\` | seating. |
surfaces | top | \`{ "guild/surface/bb/1": {} }\` | Unknown surface id or invalid cfg (\`telar check\`); \`guild/surface/bb/1\` takes only \`{}\` | Settings for each surface \`telar status --surface\` and \`telar attach\` may use. A runtime role picks its default with \`seating.roles.<role>.surface\`; no surface changes who wakes a role | \`seat-bound\` (\`held\`) | |
slots.build | top | \`{ limit: 3, reserved: 1 }\` | Positive integer limit and an integer reserve from zero through the limit | A number reserves zero openings. At most limit minus reserved unranked outcomes can occupy proving, building or consulting. Ranked work can take any opening. Omit for unlimited builds. | Spec \`roster.slots\` | |
pollIntervalMs | top | \`5000\` | \`pollIntervalMs\` not a positive integer (\`install:admit\`) | Host loop poll interval in milliseconds | \`clock-advanced\` | | host pollIntervalMs
grants.githubApi | top | \`{ scheme: "https", authority: "api.github.com", methods: ["GET"], pathPrefixes: ["/repos/"] }\` | Invalid scheme, authority, HTTP method, or path prefix at spec admission | GitHub API \`network\` grant for \`telar.std\` | \`check-observed\`, \`action-completed\` | |
grants.extraProcess | top | \`[{ executable: "just", args: ["check"] }]\` | Empty executable or setting both \`args\` and \`argsPrefix\` at spec admission | Extra \`process\` grants on \`roster.grants["telar.std"]\` | \`action-completed\` | |
checks.command | top | \`["just", "check"]\` | Non-string command elements (\`InvalidType\`) | Host check command configuration | \`check-observed\` | |
defaults.maxReopenRounds | defaults | \`2\` | \`InvalidValue\` when not an integer in 1 to 2 | Design, reading and merge reopen bounds in \`outcome\`, each counted apart; past a bound the lead escalates | \`bound-limit-reached\`, \`bound-resolved\`, \`step-taken\` | |
defaults.readers | defaults | \`"reviewer"\` | \`InvalidValue\` when not \`"reviewer"\` or \`"full"\` | Who reads an \`outcome\` result. \`reviewer\`: one blind reviewer reading. \`full\`: the verifier writes a proof at Go, and a design that changes shape gets the architect's, the verifier's and the reviewer's blind readings | \`case-opened\` (\`proof\`, \`reading\`) | |
defaults.maxExchangesPerConversation | defaults | \`50\` | \`InvalidValue\` when not an integer \`>= 1\` | Exchange bound in \`conversation\` and \`escalation\`, and escalation bound in \`outcome\` | \`bound-limit-reached\`, \`bound-resolved\`, \`step-taken\` | |
defaults.allowNoRegressionOverride | defaults | \`false\` | \`InvalidType\` when not a boolean | Class for \`CloseDespiteRegression\` (\`accept-regression\` vs \`decide-as-user\`) | \`authorization-recorded\`, \`step-taken\` | |
defaults.spendCapUsd | defaults | \`100\` | \`InvalidValue\` when not a finite number \`> 0\` | \`roster.spendCapUsd\` | Spec roster hash | |
accounts[].id | accounts | \`"primary"\` | \`InvalidValue\` (\`[a-z][a-z0-9-]*\`) or \`DuplicateAccountId\` | Account key in \`roster.caps\`, \`rules.accounts\`, and \`routing[]\` targets | \`rules-adopted\` | |
accounts[].provider | accounts | \`"anthropic"\` | \`InvalidValue\` (\`[a-z][a-z0-9-]*\`) | Provider id checked against seating and projected into \`rules.accounts\` | \`rules-adopted\` | |
accounts[].defaultModel | accounts | \`"claude-opus-4-6"\` | \`InvalidValue\` when empty | Default model when a matching routing target omits \`model\` | \`rules-adopted\` | |
accounts[].defaultEffort | accounts | \`"high"\` | \`InvalidValue\` when not \`"low"\`, \`"medium"\`, \`"high"\`, \`"xhigh"\`, or \`"max"\` | Default reasoning effort when a matching routing target omits \`effort\` | \`rules-adopted\` | |
accounts[].providerOptions | accounts | \`{ mode: "bypassPermissions" }\` | \`InvalidValue\` on empty/NUL values, invalid keys, or reserved keys (\`__proto__\`, \`constructor\`, \`prototype\`) | Provider-specific key/value options projected into \`rules.accounts\` | \`rules-adopted\` | |
accounts[].cap | accounts | \`0.8\` | \`InvalidValue\` when outside \`(0, 1]\` | Account utilization cap in \`roster.caps\` and \`rules.accounts\` | Spec roster hash, \`rules-adopted\` | |
accounts[].allowedAreas | accounts | \`["web"]\` | \`UnknownArea\` when any id is absent from \`areas\` | Restricts which areas may use the account (enforced on \`routing[]\` at admission) | \`rules-adopted\` | |
accounts[].enabled | accounts | \`true\` | \`InvalidType\` when not a boolean | Whether the account is eligible for routing (defaults to \`true\` in \`rules.accounts\`) | \`rules-adopted\` | |
accounts[].cacheTtlMs | accounts | \`3_600_000\` | \`InvalidValue\` when not a positive integer | Milliseconds the provider keeps a prompt cache. Admitted and projected into \`rules.accounts\`, but no runner reads it ([ADR 0128](../adr/0128-the-bb-runner-is-retired-in-steps.md)) | \`rules-adopted\` | |
routing[].match.area | routing | \`"web"\` | \`UnknownArea\` when absent from \`areas\`, or \`DuplicateRoutingScope\` on duplicate \`match\` | Area scope (+4 specificity weight) and \`allowedAreas\` boundary check | \`rules-adopted\` | |
routing[].match.project | routing | \`"storefront"\` | \`UnknownProject\` when absent from \`projects\`, or \`DuplicateRoutingScope\` on duplicate \`match\` | Project scope (+8 specificity weight) and inferred area \`allowedAreas\` check | \`rules-adopted\` | |
routing[].match.topicKind | routing | \`"subject"\` | \`InvalidValue\` when not \`"subject"\`, \`"person"\`, or \`"ritual"\`, or \`DuplicateRoutingScope\` | Conversation kind scope (+2 specificity weight) | \`rules-adopted\` | |
routing[].match.role | routing | \`"architect"\` | \`InvalidValue\` when not a guild role, or \`DuplicateRoutingScope\` | Role scope (+1 specificity weight) | \`rules-adopted\` | |
routing[].match.maxEstimatedLines | routing | \`150\` | \`InvalidValue\` when not a non-negative integer, or \`DuplicateRoutingScope\` | Design-size bound: matches only a seat bound to a case whose \`estimatedLines\` is at most this value, never one with no \`estimatedLines\`. Breaks ties between rules of equal specificity: a bounded rule beats an unbounded one and the smaller bound wins | \`rules-adopted\` | |
routing[].prefer.account | routing | \`"primary"\` | \`UnknownAccount\` when absent from \`accounts\`, or \`DisallowedAccountArea\` outside \`allowedAreas\` | Preferred account id for matching seats | \`rules-adopted\` | |
routing[].prefer.model | routing | \`"claude-opus-4-6"\` | \`InvalidValue\` when empty | Preferred model override for matching seats | \`rules-adopted\` | |
routing[].prefer.effort | routing | \`"high"\` | \`InvalidValue\` when not \`"low"\`, \`"medium"\`, \`"high"\`, \`"xhigh"\`, or \`"max"\` | Preferred effort override for matching seats | \`rules-adopted\` | |
routing[].fallback[].account | routing | \`"backup"\` | \`UnknownAccount\` when absent from \`accounts\`, or \`DisallowedAccountArea\` outside \`allowedAreas\` | Ordered failover account id for matching seats | \`rules-adopted\` | |
routing[].fallback[].model | routing | \`"claude-sonnet-4-6"\` | \`InvalidValue\` when empty | Failover model override for matching seats | \`rules-adopted\` | |
routing[].fallback[].effort | routing | \`"medium"\` | \`InvalidValue\` when not \`"low"\`, \`"medium"\`, \`"high"\`, \`"xhigh"\`, or \`"max"\` | Failover effort override for matching seats | \`rules-adopted\` | |
areas[].id | areas | \`"web"\` | \`InvalidValue\` (\`[a-z][a-z0-9-]*\`) or \`DuplicateAreaId\` | Area id referenced by projects, accounts, conversations, and exchange bounds. Omitting \`areas\` defaults to \`[{ id: name }]\`; \`telar host\` opens one \`area\` case per entry | \`case-opened\` (\`data.area\`) | |
areas[].overrides | areas | \`{ maxExchangesPerConversation: 20 }\` | Same rules as \`defaults.*\` | Area-level overrides for scoped settings | Protocol bounds and authorization classes | |
projects[].id | projects | \`"storefront"\` | \`InvalidValue\` (\`[a-z][a-z0-9-]*\`) or \`DuplicateProjectId\` | Project scope for \`outcome\` cases and scoped seats | \`case-opened\` (\`data.project\`, \`scope\`) | |
projects[].area | projects | \`"web"\` | \`MissingField\` when \`areas\` has 2+ entries, or \`UnknownArea\` when absent from \`areas\` | Links project to its area and area overrides (defaults to the sole area when 0 or 1 areas are configured) | \`case-opened\` | |
projects[].kinds | projects | \`["service"]\` | \`UnknownProjectKind\` (built-ins: \`service\`, \`library\`, \`cli\`, \`docs\`, \`monorepo\`) | Composes default \`protocols\`, \`recipes\`, \`ci\`, \`productionCheck\`, \`measures\`, and \`docsPath\` | Compiled spec | |
projects[].doneWhen | projects | \`"Deployed and passing health check"\` | \`InvalidValue\` when empty | Project completion criteria | None | |
projects[].protocols | projects | \`["outcome"]\` | \`MissingResolvedField\`, \`UnknownProtocol\`, or \`MissingOutcomeProtocol\` | Protocols permitted on the project | \`case-opened\` | |
projects[].productionReady | projects | \`true\` | \`InvalidType\`, or \`MissingLiveProductionCheck\` when \`true\` with no live check | Selects \`seen\` path (\`check\`, \`judgment\`, or \`none\`) and observer grants | \`check-observed\` (\`production.seen\`), \`step-taken\` into \`seen\` | |
projects[].delivery.mode | projects | observe | observe or enforce | Report use or hold new work at a limit | New outcomes | |
projects[].delivery.rules[].when.orderKind | projects | OrderPart | Order or OrderPart, at most once per kind | Match the root order using its structured spec reference | New outcomes | |
projects[].delivery.base.maxElapsedMinutes | projects | 45 | Positive integer | Elapsed minutes shared across parts | New outcomes | |
projects[].delivery.base.maxCostUsd | projects | 10 | Positive number | Known spend ceiling in USD | New outcomes | |
projects[].delivery.base.maxReopenRounds | projects | 1 | One or two | Reopens per result, shared by replacements | New outcomes | |
projects[].delivery.rules[].budget.maxElapsedMinutes | projects | 45 | Positive integer | Elapsed minutes shared across parts | New outcomes | |
projects[].delivery.rules[].budget.maxCostUsd | projects | 10 | Positive number | Known spend ceiling in USD | New outcomes | |
projects[].delivery.rules[].budget.maxReopenRounds | projects | 1 | One or two | Reopens per result, shared by replacements | New outcomes | |
projects[].cargoProofCache | projects | \`true\` | \`InvalidType\` when not a boolean, or installation admission refusal when any automated proof role (\`builder\`, \`verifier\`, \`reviewer\`, \`architect\`) uses a non-\`guild/runtime/acp/1\` route/fallback or sets \`CARGO_TARGET_DIR\`, \`CARGO_BUILD_BUILD_DIR\`, or \`CARGO_BUILD_TARGET_DIR\` in \`cfg.env\` | Opts the project's automated proof seats on \`guild/runtime/acp/1\` into per-seat measured Cargo target/build cache isolation under \`<roots/cache>/<project>/cargo-target-<seat>\` (off when absent or \`false\`) | \`rules-adopted\` | |
projects[].overrides | projects | \`{ maxReopenRounds: 1 }\` | Same rules as \`defaults.*\` | Project-level overrides for scoped settings | Protocol bounds and authorization classes | projects[].overrides. |
projects[].repos[].id | repos | \`"storefront-api"\` | \`InvalidValue\`, or \`DuplicateRepoId\` within a project or across projects with different remotes | Repository id on outcome cases and health checks | \`case-opened\`, \`case-data-recorded\` (\`repo\`) | |
projects[].repos[].remote | repos | \`"git@github.com:acme/storefront.git"\` | \`InvalidValue\`, or \`InvalidRepoRemote\` when \`ci\` is \`Checks\` without \`owner/name\` | GitHub slug for the \`ci.green\` observer | \`check-observed\` (\`ci.green\`) | |
projects[].repos[].defaultBranch | repos | \`"main"\` | \`InvalidValue\` when empty | Recorded on the admitted repo | None | |
projects[].repos[].idealPath | repos | \`"docs/ideal.md"\` | \`InvalidValue\` when empty | Optional path to a repository ideal document | None | |
projects[].repos[].docsPath | repos | \`"docs"\` | \`InvalidValue\` on unsafe relative path (\`..\`, \`.\`, leading/trailing \`/\`, \`\\\`, empty/whitespace, or control chars) | Declares the repository documentation root so \`architect\`, \`builder\`, and \`reviewer\` apply \`perfect-docs\` on public-surface or doc changes (default \`"docs"\` on \`docs\` kind; exempt on \`changeKind: "move"\`) | \`case-opened\` (\`docsPaths\`), \`rules-adopted\` | |
projects[].repos[].releases | repos | \`false\` | \`InvalidType\` when not a boolean | Whether an outcome waits in \`release-waiting\` for observed check \`release.published\` (the repository's latest published GitHub release from \`GET /releases/latest\` whose tag contains the merge commit). Defaults to \`true\` for GitHub repos; set \`false\` (or use a non-GitHub remote) to pass straight through \`release-waiting\` to \`released\` | \`check-observed\` (\`release.published\`), \`step-taken\` | |
projects[].repos[].recipes | repos | \`{ check: { _tag: "Command", command: "just check" }, ... }\` | \`MissingResolvedField\` when neither kind nor repo supplies recipes | Local \`check\`, \`build\`, \`lint\`, \`typecheck\`, and \`test\` commands | None | |
projects[].repos[].ci | repos | \`{ _tag: "Checks", allReported: true, minChecks: 1 }\` | \`MissingResolvedField\`, \`InvalidValue\` (no selector or \`minChecks\` without \`allReported: true\`), or \`InvalidRepoRemote\` | \`github-checks\` observer for \`ci.green\` and its GitHub API grant | \`check-observed\` (\`ci.green\`) | projects[].repos[].ci. |
projects[].repos[].productionCheck | repos | \`{ _tag: "Endpoint", url: "https://api.example.com/health", expectStatus: 200 }\` | \`MissingResolvedField\`, \`MissingLiveProductionCheck\`, \`InvalidEndpointUrl\`, \`MixedProductionCheckObservers\`, or missing \`LogQuery.command\` | \`http-status\` or \`command\` observer for \`production.seen\` (plus grant), or \`seen\` judgment | \`check-observed\` (\`production.seen\`) or \`seen\` answers | |
projects[].repos[].measures | repos | \`[{ id: "lint-warnings", unit: "warnings" }]\` | \`DuplicateMeasureId\` or \`InvalidValue\` | Declared repo health measures checked by \`health.no-regression\` | \`check-observed\` (\`health.no-regression\`) | |
projects[].repos[].measureCommand | repos | \`["just", "measure"]\` | \`InvalidValue\` when empty array or empty element, or \`ConflictingRepoMeasureCommand\` when another project declares the same repo id with a different measureCommand | \`command\` observer for \`health.no-regression\`, its \`process\` grant, and \`telar.std\` \`repos\` root | \`check-observed\` (\`health.no-regression\`) | |
projects[].repos[].workspaceCacheFiles | repos | \`[{ path: ".tool-cache.json", content: '{"dir":"{{cache}}/tool"}\\n' }]\` | \`InvalidValue\` on unsafe relative path (\`..\`, \`.\`, leading/trailing \`/\`, \`\\\`, control chars, or managed seat directory \`s-<digits>\`), or \`ConflictingWorkspaceCacheFile\` when entries write conflicting content or overlapping file/directory prefixes | Materialized idempotently under \`roots/workspaces/<path>\` before worktree spawn for tools that walk parent directories, keeping git worktrees clean (\`{{cache}}\` expands to \`<roots/cache>/<repo.id>\`) | \`rules-adopted\` | |
projects[].repos[].overrides | repos | \`{ spendCapUsd: 25 }\` | Excludes \`improvements\`, \`retro\` and \`garden\` | Repo-level overrides for scoped settings | Resolved settings | |
initialCases[] | openings | \`{ area: "web", title: "Kickoff", question: "What ships first?" }\` | \`UnknownArea\` on conversations, \`UnknownProject\` on outcomes, or \`InvalidValue\` | Opens each listed conversation or outcome once per content hash on \`telar host\` | \`case-opened\` | initialCases[]. |
`.trim();

function splitCsv(raw: string): readonly string[] {
  return raw.length === 0 ? [] : raw.split(",").map((s) => s.trim());
}

const FIELD_META: readonly FieldMeta[] = RAW_META_ROWS.split("\n").map((line) => {
  const parts = line.split("|").map((s) => s.trim());
  const [path, sec, example, refusal, drives, recordedAs, levers, pending] = parts;
  if (
    path === undefined ||
    sec === undefined ||
    !isSection(sec) ||
    example === undefined ||
    refusal === undefined ||
    drives === undefined ||
    recordedAs === undefined
  ) {
    throw new Error(`Malformed config metadata line: ${line}`);
  }
  return {
    path,
    section: sec,
    example,
    refusal,
    drives,
    recordedAs,
    matchLevers: splitCsv(levers ?? ""),
    pendingMeasures: splitCsv(pending ?? ""),
  };
});

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function list(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function printCompactType(schema: Json): string {
  const ref = schema["$ref"];
  if (typeof ref === "string") return ref.replace(/^#\/\$defs\//, "").replace(/Encoded$/, "");
  const anyOf = schema["anyOf"];
  if (Array.isArray(anyOf)) {
    const tags = anyOf.map((member) => {
      if (!isJson(member)) return "unknown";
      const props = isJson(member["properties"]) ? member["properties"] : undefined;
      const tagProp = props !== undefined && isJson(props["_tag"]) ? props["_tag"] : undefined;
      const tagEnum = tagProp !== undefined ? list(tagProp["enum"]) : [];
      if (tagEnum.length === 1 && typeof tagEnum[0] === "string") return tagEnum[0];
      if (props !== undefined && Object.hasOwn(props, "area")) return "ConversationOpening";
      if (props !== undefined && Object.hasOwn(props, "project")) return "OutcomeOpening";
      return printCompactType(member);
    });
    return [...new Set(tags)].join(" \\| ");
  }
  const enumVals = schema["enum"];
  if (Array.isArray(enumVals)) return enumVals.map((v) => JSON.stringify(v)).join(" \\| ");
  switch (schema["type"]) {
    case "string":
    case "integer":
    case "number":
    case "boolean":
      return schema["type"];
    case "array": {
      const items = isJson(schema["items"]) ? printCompactType(schema["items"]) : "unknown";
      return `${schema["minItems"] === 1 ? "non-empty " : ""}${items}[]`;
    }
    case "object": {
      const props = isJson(schema["properties"]) ? schema["properties"] : undefined;
      if (props === undefined) return "object";
      if (Object.hasOwn(props, "maxReopenRounds")) return "ScopedSettings";
      if (Object.hasOwn(props, "check") && Object.hasOwn(props, "test")) return "RepoRecipes";
      if (Object.hasOwn(props, "id") && Object.hasOwn(props, "unit")) return "MeasureDecl";
      if (Object.hasOwn(props, "path") && Object.hasOwn(props, "content")) {
        return "WorkspaceCacheFile";
      }
      return "object";
    }
    default:
      return "unknown";
  }
}

function extractFields(schema: Json, prefix: string, out: ExtractedField[]): void {
  const properties = isJson(schema["properties"]) ? schema["properties"] : undefined;
  if (properties === undefined) return;
  const req = new Set(list(schema["required"]).filter((v): v is string => typeof v === "string"));
  for (const [key, child] of Object.entries(properties)) {
    if (!isJson(child)) continue;
    const path = prefix.length === 0 ? key : `${prefix}.${key}`;
    const required = req.has(key);
    if (OPAQUE.has(path)) {
      out.push({ path, type: printCompactType(child), required });
      continue;
    }
    if (child["type"] === "array" && isJson(child["items"])) {
      const itemPath = `${path}[]`;
      if (OPAQUE.has(itemPath)) {
        out.push({ path: itemPath, type: printCompactType(child["items"]), required });
      } else if (child["items"]["type"] === "object" && isJson(child["items"]["properties"])) {
        extractFields(child["items"], itemPath, out);
      } else {
        out.push({ path, type: printCompactType(child), required });
      }
      continue;
    }
    if (child["type"] === "object" && isJson(child["properties"])) {
      extractFields(child, path, out);
      continue;
    }
    out.push({ path, type: printCompactType(child), required });
  }
}

function matchesLever(meta: FieldMeta, leverPath: string): boolean {
  return leverPath === meta.path || meta.matchLevers.some((prefix) => leverPath.startsWith(prefix));
}

function measuresForField(
  meta: FieldMeta,
  catalog: readonly MeasureCatalogEntry[],
): readonly string[] {
  return catalog
    .filter((entry) =>
      entry.configLevers.some((lever) =>
        lever.kind === "field"
          ? matchesLever(meta, lever.path)
          : meta.pendingMeasures.includes(lever.note),
      ),
    )
    .map((entry) =>
      entry.ready ? `\`${entry.name}\`` : `\`${entry.name}\` (not ready: ${entry.notReadyReason})`,
    );
}

function formatTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
): readonly string[] {
  const widths = headers.map((h, i) =>
    Math.max(3, h.length, ...rows.map((r) => (r[i] ?? "").length)),
  );
  const fmt = (cells: readonly string[]): string =>
    `| ${cells.map((c, i) => c.padEnd(widths[i] ?? 3)).join(" | ")} |`;
  return [fmt(headers), `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`, ...rows.map(fmt)];
}

function formatCiChecks(
  ci: Extract<NonNullable<ReturnType<ProjectKindPreset>["ci"]>, { readonly _tag: "Checks" }>,
): string {
  const parts: string[] = [];
  if (ci.requiredChecks !== undefined) {
    parts.push(...ci.requiredChecks.map((c) => `\`${c}\``));
  }
  if (ci.requiredPrefixes !== undefined) {
    parts.push(...ci.requiredPrefixes.map((p) => `prefix \`${p}\``));
  }
  if (ci.allReported === true) {
    parts.push(
      ci.minChecks !== undefined ? `all reported (\`minChecks: ${ci.minChecks}\`)` : "all reported",
    );
  }
  if (ci.exclude !== undefined && ci.exclude.length > 0) {
    parts.push(`excluding ${ci.exclude.map((e) => `\`${e}\``).join(", ")}`);
  }
  return parts.join(", ");
}

function formatKind([kind, preset]: readonly [string, ProjectKindPreset]): readonly string[] {
  const d = preset({ protocols: [], measures: [] });
  const ci =
    d.ci === undefined
      ? "none"
      : d.ci["_tag"] === "Checks"
        ? formatCiChecks(d.ci)
        : `NotApplicable (${d.ci.reason})`;
  const prod =
    d.productionCheck === undefined
      ? "none"
      : d.productionCheck["_tag"] === "NotProductionReady"
        ? `NotProductionReady (${d.productionCheck.reason})`
        : d.productionCheck["_tag"];
  const ms =
    d.measures.length === 0 ? "none" : d.measures.map((m) => `\`${m.id}\` (${m.unit})`).join(", ");
  return [`\`${kind}\``, d.protocols.map((p) => `\`${p}\``).join(", "), ci, prod, ms];
}

export function renderConfigReference(
  catalog: readonly MeasureCatalogEntry[] = VITAL_SIGN_CATALOG,
): string {
  const extracted: ExtractedField[] = [];
  extractFields(Schema.toJsonSchemaDocument(GuildHostConfigInputSchema).schema, "", extracted);
  const byPath = new Map(extracted.map((f) => [f.path, f]));
  const metaPaths = new Set(FIELD_META.map((m) => m.path));
  const missing = extracted.filter((f) => !metaPaths.has(f.path)).map((f) => f.path);
  if (missing.length > 0) throw new Error(`Missing config doc metadata: ${missing.join(", ")}`);
  const stale = FIELD_META.filter((m) => !byPath.has(m.path)).map((m) => m.path);
  if (stale.length > 0) throw new Error(`Stale config doc metadata: ${stale.join(", ")}`);
  for (const entry of catalog) {
    for (const lever of entry.configLevers) {
      if (lever.kind === "field" && !FIELD_META.some((m) => matchesLever(m, lever.path))) {
        throw new Error(
          `Catalog measure "${entry.name}" lever "${lever.path}" does not match any documented config field`,
        );
      }
    }
  }

  const lines: string[] = [
    "<!-- Generated from GuildHostConfigInputSchema and modules/queries/lib/catalog.ts by scripts/build-config-doc.sh. Do not edit by hand. -->",
    "",
    "# Team configuration",
    "",
    "A team configures guild by passing a [`GuildHostConfigInput`](exports.md#guildhostconfiginput) to [`guild.config`](exports.md#guild) in `telar.config.ts` ([ADR 0002](../adr/0002-the-way-of-working-a-teams-configuration-and-the-trail-are-three-layers.md), [ADR 0068](../adr/0068-a-team-writes-telar-config-ts.md)). Admission runs through `admitHostConfig` and `admitGuildConfig` on every `telar check`.",
    "",
    "Learn the concepts behind these fields in [Configuration and seating](../learn/configuration-and-seating.md) and [Three layers](../learn/why-guild.md#three-layers). See [Exports](exports.md) for the TypeScript surface, [Configure your team](../how-to/configure-your-team.md) for setup steps, [Improve with measures](../how-to/improve-with-measures.md) for the measure loop, [Vital-sign measures](measures.md) for the measure catalog, and [Guild seat runners](runners.md) for runner options.",
    "",
  ];

  for (const section of SECTION_ORDER) {
    lines.push(`## ${SECTION_TITLES[section]}`, "");
    const rows = FIELD_META.filter((m) => m.section === section).map((meta) => {
      const f = byPath.get(meta.path);
      if (f === undefined) throw new Error(`Missing extracted field ${meta.path}`);
      const ms = measuresForField(meta, catalog);
      return [
        `\`${meta.path}\``,
        `${f.type} (${f.required ? "required" : "optional"})`,
        meta.example,
        meta.refusal,
        meta.drives,
        meta.recordedAs,
        ms.length === 0 ? "None" : ms.join(", "),
      ];
    });
    lines.push(
      ...formatTable(
        ["Field", "Type", "Example", "Refusal", "Drives", "Recorded as", "Measured by"],
        rows,
      ),
      "",
    );
  }

  lines.push(
    "## Defaults and precedence",
    "",
    "Scoped settings resolve from most specific to least specific: `repo` overrides `project`, `project` overrides `area`, and `area` overrides `defaults` ([ADR 0007](../adr/0007-a-repo-is-first-class-and-settings-resolve-by-specificity.md)).",
    "",
    ...formatTable(
      ["Setting", "Built-in default"],
      Object.entries(GUILD_DEFAULT_SETTINGS).map(([k, v]) => [
        `\`${k}\``,
        `\`${JSON.stringify(v)}\``,
      ]),
    ),
    "",
    "## Retro and garden",
    "",
    "Both are off by default. Set `retro: true` to suggest Retro every five completed outcomes per project. Set `garden: true` to suggest Garden every ten per repository. Change either interval with a positive integer, for example `garden: { everyOutcomes: 3 }`. See [Run Retro and Garden](../how-to/run-retro-and-garden.md).",
    "",
    "Retro includes interviews when the investigator needs to clarify a decision. Set `retro: { interviews: false }` to use records alone. Interviews still require permission and isolated continuation. The chief checks `telar query improvements-due` on normal passes. Suggestions never wake a seat or launch a session.",
    "",
    "Each project resolves `retro`, `garden` and `improvements` separately. Project overrides take precedence over area overrides, then `defaults`, then top-level settings. Each value replaces the entire inherited setting. Use `false` to disable an inherited investigation. Repository overrides cannot change project policy.",
    "",
    "Each run accepts up to `maxProposals` proposals (1 to 10, default 5). Set `improvements.approval` to `user` (default) or `tiered` for both. Set `retro.participation` to `friction` for turns with signs of difficulty or `all` for every eligible turn. The default is `off`. The chief finds these separate suggestions with `telar query retro-participations --json`.",
    "",
    "Existing schedules keep their timing. An explicit `retro.cadence` (`daily`, `weekly` or `monthly`) replaces the default interval. The same applies to Garden with `weeds` (`weekly` or `{ everyOutcomes: 5 }`) or `rotation` (`every` set to `weekly` or `monthly` and distinct `modes` from `shape`, `formal`, `verify` and `no-prose`). These specialized Garden schedules count merged outcomes. Challenge requires a manual prompt.",
    "",
    "## Built-in project kinds",
    "",
    "Each entry in `projects[].kinds` composes left to right before explicit project or repo fields override it ([ADR 0006](../adr/0006-a-project-is-a-configuration-file-built-from-composable-kinds.md)).",
    "",
    ...formatTable(
      ["Kind", "Protocols", "Default CI checks", "Default productionCheck", "Default measures"],
      Object.entries(BUILT_IN_PROJECT_KINDS).map(formatKind),
    ),
    "",
  );
  return lines.join("\n");
}

const entry = process.argv[1]?.replaceAll("\\", "/");
if (
  entry !== undefined &&
  (entry === "scripts/build-config-doc.ts" || entry.endsWith("/scripts/build-config-doc.ts"))
) {
  process.stdout.write(renderConfigReference());
}
