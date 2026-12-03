import * as Schema from "effect/Schema";
import { BB_RUNNER_ID, BbOptionsSchema } from "./runners/bb.ts";

const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const formatSchemaType = (prop: Readonly<Record<string, unknown>>): string =>
  Array.isArray(prop["enum"])
    ? prop["enum"].map((v) => `\`${JSON.stringify(v)}\``).join(" \\| ")
    : typeof prop["type"] === "string"
      ? `\`${prop["type"]}\``
      : "`unknown`";

function formatTable(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const row = (cells: readonly string[]): string =>
    `| ${cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(" | ")} |`;
  return [row(header), `| ${widths.map((w) => "-".repeat(w)).join(" | ")} |`, ...rows.map(row)];
}

export function renderRunnersReference(): string {
  const doc = Schema.toJsonSchemaDocument(BbOptionsSchema);
  const root: unknown = doc.schema;
  const props = isRec(root) && isRec(root["properties"]) ? root["properties"] : {};
  const rows = Object.entries(props).map(([name, schema]) => {
    if (!isRec(schema)) {
      throw new Error(`BbOptionsSchema property ${JSON.stringify(name)} has no JSON schema object`);
    }
    const desc = schema["description"];
    if (typeof desc !== "string" || desc.trim().length === 0) {
      throw new Error(
        `BbOptionsSchema property ${JSON.stringify(name)} is missing a description annotation`,
      );
    }
    const def =
      schema["default"] !== undefined ? `\`${JSON.stringify(schema["default"])}\`` : "unset";
    return [`\`${name}\``, formatSchemaType(schema), def, desc];
  });
  return [
    "<!-- Generated from modules/world/runners/bb.ts by scripts/build-runners-doc.sh. Do not edit by hand. -->",
    "",
    "# Guild seat runners",
    "",
    "Guild ships adapters for tools `telar/std` does not ship ([ADR 0072](../adr/0072-guild-ships-adapters-for-tools-std-does-not-ship.md)). Teams pick a runner per role in `telar.config.ts` using either `guild/runner/bb/1` or `telar.std/runner/claude-code/1`. Learn how seating and routing work in [Seating and runners](../learn/configuration-and-seating.md#seating-and-runners) and [Account pools and routing rules](../learn/configuration-and-seating.md#account-pools-and-routing-rules), and inspect the TypeScript types in [`Seating`](exports.md#seating), [`GuildRunnerChoice`](exports.md#guildrunnerchoice), and [`BbOptions`](exports.md#bboptions).",
    "",
    `## \`${BB_RUNNER_ID}\``,
    "",
    "Asynchronous runner driving `bb` threads. Default runner in guild's seating.",
    "",
    "### Options",
    "",
    ...formatTable(["Option", "Type", "Default", "Effect"], rows),
    "",
    "### Commands",
    "",
    "- **Wake (new seat):** resolves the seat project from a `field project` binding or `read.case(id).data.project`. When adopted `rules.routing` matches the seat context `(area, project, topicKind, role)` (read from unfiltered `powers.read.rules()`), selects the first eligible candidate from `[prefer, ...fallback]` after dropping disabled accounts, area-restricted accounts whose `allowedAreas` does not include the resolved area (failing closed on `allowedAreas: []` or an unresolved area), accounts in unexpired cooldown, and providers not reported `available: true` in a valid `bb provider list --all --json` inventory (failing soft on probe failure, throwing `NO_ELIGIBLE_ACCOUNT` before touching any worktree if none remain); otherwise falls back to legacy `BbOptions`. For a project seat, materializes any configured `workspaceCacheFiles` idempotently under `roots/workspaces/<path>` via `powers.files` for tools that walk parent directories such as Cargo's `.cargo/config.toml` (expanding `{{cache}}` to `<roots/cache>/<repo.id>`, writing only when absent or changed so worktrees stay clean and caches survive `gitWorkspace.remove`), prepares a worktree via `gitWorkspace.prepare` on branch `seat/<installation>/<seat>` using repos from `read.rules().projects[project].repos`, spawns with `--environment <workspaces>/<seat>/<repo>` for a one-repo project or `--environment <workspaces>/<seat>` otherwise, and prepends a 1-line seat worktree preface to the initial prompt. For a seat without a project, spawns with `--environment <roots/home>` without the worktree preface. When `options.project` is unset, ensures a `bb` project via idempotent `bb project create --name <installation> --root <roots/config> --json` and passes its `id` as `--project <id>`. Builds a readable `--title` from the seat binding and case data (truncating titles to 48 characters) and derives `--parent-thread` from active parent seat holders unless `options.parentThread` is set (in multi-area teams, `area` and `area-architect` are top-level and `lead`/`architect` nest under their project's `area` seat when visible or spawn top-level in their project's area section). For top-level threads (`parentThread` unset), resolves a section name (`options.section`, the area id for `area`/`area-architect`, the project's area id for `lead`/`architect` in multi-area teams, or the single area id / installation name for `chief-of-staff`/`maintainer`), ensures it idempotently via `bb thread section list --json` and `bb thread section create --json <name>`, and passes `--section <id>`. Command: `bb thread spawn --json --title \"<readable title>\" --parent-notifications off --project <id> ... --environment <dir> ... --prompt-file -` (prompt on stdin, `TELAR_SEAT=<installation>/<seat>`). Returns `state: \"working\"`.",
    '- **Wake (existing `ref`):** when adopted `rules.routing` matches, compares `seat.holder` against the eligible candidate chain: if the current account stays eligible on the same provider (either matching `prefer` or sticky on a healthy fallback while `prefer` is unchanged), applies any new non-empty `model`/`effort` change in place via `bb thread update <ref> --model <m> --reasoning-level <e> --json` before `bb thread tell` (never calling `bb provider list` on healthy sticky wakes, or rotating on the same candidate if `rotateAfterTurns`/`rotateAfterUsd`/`rotateAfterCacheRead` triggers); if a previously routed `model` or `effort` override was removed, rotates in-worktree on the same account so the fresh thread drops the stale sticky override; if `bb thread tell` fails with a provider-level error, records a cooldown and rotates immediately to the next eligible fallback (or throws `NO_ELIGIBLE_ACCOUNT` without touching the worktree). When the current account is disabled, in cooldown, removed from the route, changed provider, or `prefer` intentionally changed, rotates in-worktree without touching `gitWorkspace.prepare` or `gitWorkspace.remove` (preserving checked-out branch, commits, dirty edits, and build caches): for conversational/persistent roles (`chief-of-staff`, `area`, `topic`, `lead`, `architect`), includes the best-effort truncated last reply from `bb thread output <oldRef>` (capped at 2500 chars) alongside `telar show`; spawns a fresh thread in the existing seat environment (`<workspaces>/<seat>/<repo>` for a one-repo project, `<workspaces>/<seat>` for multi-repo, or `<roots/home>` for non-project seats) titled `<title> · r<n>`, discovers all live child threads (`bb thread list --parent-thread <oldRef> --include-hidden --json`) and re-parents each (`bb thread update <child> --parent-thread <newId> --json`), always best-effort stops the old thread (`bb thread stop`), and archives the old thread (`bb thread archive`) only when child discovery parsed cleanly and every live child reparent succeeded (skipping cascading archive otherwise), resets all per-thread poll cursor/counter fields while incrementing `rotationCount`, and returns `{ ref: <newId>, state: "working", holder }` so `telar` atomically rebinds the seat.',
    '- **Poll:** `bb thread show <ref> --json` (`archivedAt != null` or `deletedAt != null` → `ended`, `status === "active"` → `working`, `status === "idle"` or `"error"` → `idle`; unknown status or failed `show` throws `RUNNER_ERROR`). `providerId` is reported under the `provider` label and `environment.path` is captured as the seat workspace path. When `status === "error"` reports new provider-level failure evidence (quota, rate limit, HTTP 429, auth expired, or provider unavailable/overloaded in `show` or `log`, deduplicated by `pollFailedEvidence` so unchanged errors never extend an expired cooldown), collects completed turns\' USD first, records `{ [account]: cooldownUntilIso }` in `holder.failedAccounts` (`failoverCooldownMs`, default 15 min), and returns `state: "idle"` (never `"ended"`, preserving the worktree) so the next wake fails over cleanly. Durable poll cursor fields (`pollThread`, `pollUpdatedAt`, `pollLastSeq`, `pollLastUsd`, `pollRecentTurns`, `pollProviderThreadId`, `pollProviderThreadIdRank`, `pollTranscriptHomes`, `pollEvictedFixedUsd`, `pollThreadTurns`, `pollThreadUsd`, `pollThreadCacheRead`, `pollFailedEvidence`, `parkedUpdatedAt`) are stored in `seat.holder` and read via `powers.read.seats()`, so unchanged `idle`/`ended` polls return immediately with zero `bb thread log` or transcript-collector calls and zero trail writes across host passes. When `parkIdleAfterMs` is set and an idle non-error thread has remained unchanged for at least `parkIdleAfterMs` ms after work collection completes, best-effort runs `bb thread stop <ref> --json` once per idle period, re-reads `bb thread show <ref> --json` to capture any post-stop `updatedAt` bump, reconciles any newly flushed `bb thread log` usage when `updatedAt` bumped, and stamps both `pollUpdatedAt` and `parkedUpdatedAt` so later idle polls short-circuit without repeated stops or log reads (clearing `parkedUpdatedAt` on the next `working` poll or thread rotation). When `updatedAt` changes, runs `bb thread log <ref> --json [--after-seq <n>] --all` to pair `turn/started` + `turn/completed` events and extract native per-turn usage (`turn/usage`, `turn/completed` usage fields, and monotonic `contextWindowUsage.cost.amount` USD deltas). Complete native turns (`usd` plus `tokens.input` and `tokens.output`) record directly without invoking any transcript reader. When any completed turn lacks complete native readings, invokes the built-in target-seat transcript collector (`TRANSCRIPT_COLLECTOR_GRANT`, probing the provider\'s classified family first and falling back across remaining transcript families only when `providerThreadId` is a UUID and 0 files match) and merges missing keys while preserving explicit native readings (failing soft on process or parse errors). Late `turn/usage` and `contextWindowUsage` events arriving after `turn/completed` reconcile per measure against recent completed turns as `<turnId>:cost:usage:<seq>` and `<turnId>:cost:<seq>` work rows without double-counting USD or tokens.',
    "- **End:** `bb thread stop <ref> --json` to flush `turn/completed` and release agent memory, then `bb thread archive <ref> --json`, then calls `gitWorkspace.remove` for the seat's project repos when the project is present in decoded adopted rules (otherwise returns without removing).",
    "",
    "### Grants",
    "",
    'Guild derives `roster.grants["guild"]` automatically from effective seating whenever any non-manual role uses `guild/runner/bb/1`: `process` gets `{ executable: options.bin ?? "bb", argsPrefix: ["thread"] }`, `{ executable: options.bin ?? "bb", argsPrefix: ["project", "create"] }`, and `{ executable: options.bin ?? "bb", argsPrefix: ["provider", "list"] }` for each distinct `bb` executable, the exact read-only `TRANSCRIPT_COLLECTOR_GRANT` (`python3 -I -c <embedded collector>`), plus `GIT_WORKSPACE_GRANT`, `roots` gets `home`, `repos`, `workspaces`, and `cache`, `files` gets `read-write` on `workspaces` and `cache`, and `read` is `true` (and `telar.std` gets `{ executable: "claude", argsPrefix: [] }` if any role selects `telar.std/runner/claude-code/1`, plus `roots: [{ root: "repos" }]` when any repo declares `measureCommand`).',
    "",
  ].join("\n");
}
