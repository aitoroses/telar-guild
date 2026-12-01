<!-- Generated from modules/world/runners/bb.ts by scripts/build-runners-doc.sh. Do not edit by hand. -->

# Guild seat runners

Guild ships adapters for tools `telar/std` does not ship ([ADR 0072](../adr/0072-guild-ships-adapters-for-tools-std-does-not-ship.md)). Teams pick a runner per role in `telar.config.ts` using either `guild/runner/bb/1` or `telar.std/runner/claude-code/1`.

## `guild/runner/bb/1`

Asynchronous runner driving `bb` threads. Default runner in guild's seating.

### Options

| Option         | Type                                                      | Default | Effect                                                                                |
| -------------- | --------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------- |
| `bin`          | `string`                                                  | `"bb"`  | Executable name or path on `PATH` for the `bb` CLI.                                   |
| `project`      | `string`                                                  | unset   | Passed as `--project <id>` on `bb thread spawn`.                                      |
| `environment`  | `string`                                                  | unset   | Passed as `--environment <id>` on `bb thread spawn`.                                  |
| `parentThread` | `string`                                                  | unset   | Passed as `--parent-thread <id>` on `bb thread spawn`.                                |
| `provider`     | `string`                                                  | unset   | Passed as `--provider <id>` on `bb thread spawn` and reported as `provider`.          |
| `model`        | `string`                                                  | unset   | Passed as `--model <id>` on `bb thread spawn` and reported as `model`.                |
| `effort`       | `"low"` \| `"medium"` \| `"high"` \| `"xhigh"` \| `"max"` | unset   | Passed as `--reasoning-level <effort>` on `bb thread spawn` and reported as `effort`. |

### Commands

- **Wake (new seat):** `bb thread spawn --json --title "telar <installation> <seat> · <role>" --parent-notifications off ... --prompt-file -` (prompt on stdin, `TELAR_SEAT=<installation>/<seat>`). Returns `state: "working"`.
- **Wake (existing `ref`):** `bb thread tell <ref> --mode queue --message-file -` (prompt on stdin). Returns `state: "working"`.
- **Poll:** `bb thread show <ref> --json` (`archivedAt != null` or `deletedAt != null` → `ended`, `status === "active"` → `working`, `status === "idle"` or `"error"` → `idle`; unknown status or failed `show` throws `RUNNER_ERROR`). `providerId` is reported under the `provider` label (`account` is omitted until `bb` exposes an account). `work` is omitted until `bb` emits per-turn completion and usage events.
- **End:** `bb thread archive <ref> --json`.

### Grants

Guild derives `roster.grants["guild"].process` automatically from effective seating: `{ executable: options.bin ?? "bb", argsPrefix: ["thread"] }` for every distinct `bb` executable selected by non-manual roles (and `{ executable: "claude", argsPrefix: [] }` under `telar.std` if any role selects `telar.std/runner/claude-code/1`).
