<!-- Generated from modules/world/runners/bb.ts by scripts/build-runners-doc.sh. Do not edit by hand. -->

# Guild seat runners

Guild ships adapters for tools `telar/std` does not ship ([ADR 0072](../adr/0072-guild-ships-adapters-for-tools-std-does-not-ship.md)). Teams pick a runner per role in `telar.config.ts` using either `guild/runner/bb/1` or `telar.std/runner/claude-code/1`.

## `guild/runner/bb/1`

Asynchronous runner driving `bb` threads. Default runner in guild's seating.

### Options

| Option         | Type                                                      | Default | Effect                                                                                                                                                                                      |
| -------------- | --------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bin`          | `string`                                                  | `"bb"`  | Executable name or path on `PATH` for the `bb` CLI.                                                                                                                                         |
| `project`      | `string`                                                  | unset   | Passed as `--project <id>` on `bb thread spawn`. When unset, `bb project create --name <installation> --root <roots/config> --json` ensures a project automatically.                        |
| `parentThread` | `string`                                                  | unset   | Passed as `--parent-thread <id>` on `bb thread spawn`. When unset, derived from active parent seat holders (`lead`, `area`, or `chief-of-staff`).                                           |
| `section`      | `string`                                                  | unset   | Human section name override for top-level threads (`bb thread section list` and `create`, passed as `--section <id>` on `bb thread spawn`). Ignored for child threads with a parent thread. |
| `provider`     | `string`                                                  | unset   | Passed as `--provider <id>` on `bb thread spawn` and reported as `provider`.                                                                                                                |
| `model`        | `string`                                                  | unset   | Passed as `--model <id>` on `bb thread spawn` and reported as `model`.                                                                                                                      |
| `effort`       | `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"` | unset   | Passed as `--reasoning-level <effort>` on `bb thread spawn` and reported as `effort`.                                                                                                       |

### Commands

- **Wake (new seat):** resolves the seat project from a `field project` binding or `read.case(id).data.project`. For a project seat, prepares a worktree via `gitWorkspace.prepare` on branch `seat/<installation>/<seat>` using repos from `read.rules().projects[project].repos` and spawns with `--environment <workspaces>/<seat>/<repo>` for a one-repo project or `--environment <workspaces>/<seat>` otherwise. For a seat without a project, spawns with `--environment <roots/home>`. When `options.project` is unset, ensures a `bb` project via idempotent `bb project create --name <installation> --root <roots/config> --json` and passes its `id` as `--project <id>`. Builds a readable `--title` from the seat binding and case data (truncating titles to 48 characters) and derives `--parent-thread` from active parent seat holders unless `options.parentThread` is set (in multi-area teams, `area` and `area-architect` are top-level and `lead`/`architect` nest under their project's `area` seat when visible or spawn top-level in their project's area section). For top-level threads (`parentThread` unset), resolves a section name (`options.section`, the area id for `area`/`area-architect`, the project's area id for `lead`/`architect` in multi-area teams, or the single area id / installation name for `chief-of-staff`/`maintainer`), ensures it idempotently via `bb thread section list --json` and `bb thread section create --json <name>`, and passes `--section <id>`. Command: `bb thread spawn --json --title "<readable title>" --parent-notifications off --project <id> ... --environment <dir> ... --prompt-file -` (prompt on stdin, `TELAR_SEAT=<installation>/<seat>`). Returns `state: "working"`.
- **Wake (existing `ref`):** `bb thread tell <ref> --mode queue --message-file -` (prompt on stdin). Returns `state: "working"`.
- **Poll:** `bb thread show <ref> --json` (`archivedAt != null` or `deletedAt != null` → `ended`, `status === "active"` → `working`, `status === "idle"` or `"error"` → `idle`; unknown status or failed `show` throws `RUNNER_ERROR`). `providerId` is reported under the `provider` label (`account` is omitted until `bb` exposes an account). `work` is omitted until `bb` emits per-turn completion and usage events.
- **End:** `bb thread archive <ref> --json`, then `bb thread stop <ref> --json` to release agent memory, then calls `gitWorkspace.remove` for the seat's project repos when the project is present in decoded adopted rules (otherwise returns without removing).

### Grants

Guild derives `roster.grants["guild"]` automatically from effective seating whenever any non-manual role uses `guild/runner/bb/1`: `process` gets `{ executable: options.bin ?? "bb", argsPrefix: ["thread"] }` and `{ executable: options.bin ?? "bb", argsPrefix: ["project", "create"] }` for each distinct `bb` executable plus `GIT_WORKSPACE_GRANT`, `roots` gets `home`, `repos`, and `workspaces`, and `read` is `true` (and `telar.std` gets `{ executable: "claude", argsPrefix: [] }` if any role selects `telar.std/runner/claude-code/1`).
