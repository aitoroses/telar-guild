import * as Schema from "effect/Schema";
import { BB_RUNNER_ID, BbOptionsSchema } from "./runners/bb.ts";

const DESCRIPTIONS: Readonly<Record<string, readonly [string, string]>> = {
  bin: ['`"bb"`', "Executable name or path on `PATH` for the `bb` CLI."],
  project: ["unset", "Passed as `--project <id>` on `bb thread spawn`."],
  environment: ["unset", "Passed as `--environment <id>` on `bb thread spawn`."],
  parentThread: ["unset", "Passed as `--parent-thread <id>` on `bb thread spawn`."],
  provider: [
    "unset",
    "Passed as `--provider <id>` on `bb thread spawn` and reported as `provider`.",
  ],
  model: ["unset", "Passed as `--model <id>` on `bb thread spawn` and reported as `model`."],
  effort: [
    "unset",
    "Passed as `--reasoning-level <effort>` on `bb thread spawn` and reported as `effort`.",
  ],
};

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
    const [def, desc] = DESCRIPTIONS[name] ?? ["unset", ""];
    return [`\`${name}\``, isRec(schema) ? formatSchemaType(schema) : "`unknown`", def, desc];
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
    '- **Wake (new seat):** `bb thread spawn --json --title "telar <installation> <seat> · <role>" ... --prompt-file -` (prompt on stdin, `TELAR_SEAT=<installation>/<seat>`). Returns `state: "working"`.',
    '- **Wake (existing `ref`):** `bb thread tell <ref> --mode queue --message-file -` (prompt on stdin). Returns `state: "working"`.',
    '- **Poll:** `bb thread show <ref> --json` (`archivedAt != null` or `deletedAt != null` → `ended`, `status === "active"` → `working`, `status === "idle"` or `"error"` → `idle`; unknown status or failed `show` throws `RUNNER_ERROR`). `providerId` is reported under the `provider` label (`account` is omitted until `bb` exposes an account). `work` is omitted until `bb` emits per-turn completion and usage events.',
    "- **End:** `bb thread archive <ref> --json`.",
    "",
    "### Grants",
    "",
    'Guild derives `roster.grants["guild"].process` automatically from effective seating: `{ executable: options.bin ?? "bb", argsPrefix: ["thread"] }` for every distinct `bb` executable selected by non-manual roles (and `{ executable: "claude", argsPrefix: [] }` under `telar.std` if any role selects `telar.std/runner/claude-code/1`).',
    "",
  ].join("\n");
}
