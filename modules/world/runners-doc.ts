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
    "Guild ships adapters for tools `telar/std` does not ship ([ADR 0072](../adr/0072-guild-ships-adapters-for-tools-std-does-not-ship.md)). Teams pick a runner per role in `telar.config.ts` using either `guild/runner/bb/1` or `telar.std/runner/claude-code/1`.",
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
    '- **Wake (new seat):** resolves the seat project from a `field project` binding or `read.case(id).data.project`. For a project seat, prepares a worktree via `gitWorkspace.prepare` on branch `seat/<installation>/<seat>` using repos from `read.rules().projects[project].repos`, spawns with `--environment <workspaces>/<seat>/<repo>` for a one-repo project or `--environment <workspaces>/<seat>` otherwise, and prepends a 1-line seat worktree preface to the initial prompt. For a seat without a project, spawns with `--environment <roots/home>` without the worktree preface. When `options.project` is unset, ensures a `bb` project via idempotent `bb project create --name <installation> --root <roots/config> --json` and passes its `id` as `--project <id>`. Builds a readable `--title` from the seat binding and case data (truncating titles to 48 characters) and derives `--parent-thread` from active parent seat holders unless `options.parentThread` is set (in multi-area teams, `area` and `area-architect` are top-level and `lead`/`architect` nest under their project\'s `area` seat when visible or spawn top-level in their project\'s area section). For top-level threads (`parentThread` unset), resolves a section name (`options.section`, the area id for `area`/`area-architect`, the project\'s area id for `lead`/`architect` in multi-area teams, or the single area id / installation name for `chief-of-staff`/`maintainer`), ensures it idempotently via `bb thread section list --json` and `bb thread section create --json <name>`, and passes `--section <id>`. Command: `bb thread spawn --json --title "<readable title>" --parent-notifications off --project <id> ... --environment <dir> ... --prompt-file -` (prompt on stdin, `TELAR_SEAT=<installation>/<seat>`). Returns `state: "working"`.',
    '- **Wake (existing `ref`):** `bb thread tell <ref> --mode queue --message-file -` (prompt on stdin). Returns `state: "working"`.',
    '- **Poll:** `bb thread show <ref> --json` (`archivedAt != null` or `deletedAt != null` → `ended`, `status === "active"` → `working`, `status === "idle"` or `"error"` → `idle`; unknown status or failed `show` throws `RUNNER_ERROR`). `providerId` is reported under the `provider` label, and optional `providerThreadId` and `model` are extracted for usage attribution and holder labeling. Durable poll cursor fields (`pollThread`, `pollUpdatedAt`, `pollLastSeq`, `pollLastUsd`, `pollRecentTurns`) are stored in `seat.holder` and read via `powers.read.seats()`, so unchanged `idle`/`ended` polls return immediately with zero `bb thread log` or `usageCommand` calls and zero trail writes across host passes. When `updatedAt` changes, runs `bb thread log <ref> --json [--after-seq <n>] --all` to pair `turn/started` + `turn/completed` events, join any native per-turn usage from `turn/usage` (before or after `turn/completed`) or `turn/completed.data`, and extract monotonic USD cost deltas from `contextWindowUsage.cost.amount` (`currency === "USD"`); late native USD deltas or late `turn/usage` events arriving on a subsequent poll match their `scope.turnId` against recent completed turns (or fall back to the most recent completed turn when unscoped) and are emitted as `<turnId>:cost:<seq>` work rows unless native per-turn readings or `usageCommand` already supplied `usd` for that turn. When `options.usageCommand` is configured and completed turns still lack complete native `bb` readings (`usd`, `tokens.input`, and `tokens.output`), pipes `{ thread, providerId?, providerThreadId?, turns }` JSON to `usageCommand` on stdin to merge per-turn `usd` / `tokens.*` readings and optional `holder.{model,account,runtime}` (failing soft to built-in `bb thread log` extraction on non-zero exit or invalid JSON).',
    "- **End:** `bb thread stop <ref> --json` to flush `turn/completed` and release agent memory, then `bb thread archive <ref> --json`, then calls `gitWorkspace.remove` for the seat's project repos when the project is present in decoded adopted rules (otherwise returns without removing).",
    "",
    "### Grants",
    "",
    'Guild derives `roster.grants["guild"]` automatically from effective seating whenever any non-manual role uses `guild/runner/bb/1`: `process` gets `{ executable: options.bin ?? "bb", argsPrefix: ["thread"] }` and `{ executable: options.bin ?? "bb", argsPrefix: ["project", "create"] }` for each distinct `bb` executable, `{ executable: cmd[0], argsPrefix: cmd.slice(1) }` for each configured `usageCommand`, plus `GIT_WORKSPACE_GRANT`, `roots` gets `home`, `repos`, and `workspaces`, and `read` is `true` (and `telar.std` gets `{ executable: "claude", argsPrefix: [] }` if any role selects `telar.std/runner/claude-code/1`).',
    "",
  ].join("\n");
}
