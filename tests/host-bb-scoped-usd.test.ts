import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, inject, it } from "vitest";
import {
  ACME_CONFIG,
  KICKOFF,
  checkpoint,
  createHostScratch,
  openingWorld,
  runTelar,
  teamConfigSource,
} from "./lib/host-harness.ts";

const scratch = createHostScratch("host-bb-scoped-usd-");

describe("guild host: split idle turns and late scoped native USD", () => {
  it("preserves pending turn/started across split idle bb host passes for both trail work-recorded and transcript window", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "bb-f3-pending-turn-start", [], inject("checkedRoot"));

    const t1Start = 1796155183000;
    const t1End = 1796155208000;
    const t2Start = 1796155220000;
    const t2End = 1796155245000;
    const codexHome = path.join(world.root, "codex-home");
    const codexDir = path.join(codexHome, "sessions", "2026", "12", "01");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      path.join(codexDir, "rollout-2026-12-01T19-59-43-split-sess.jsonl"),
      [
        JSON.stringify({
          type: "session_meta",
          timestamp: new Date(t1Start).toISOString(),
          payload: { id: "split-sess", model: "gpt-6.2-sol" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: new Date(t2Start + 5_000).toISOString(),
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 10_000,
                cached_input_tokens: 0,
                output_tokens: 1_000,
              },
            },
          },
        }),
      ].join("\n"),
    );

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    const events: Record<string, unknown>[] = [
      {
        id: "evt_0",
        seq: 1,
        type: "thread/identity",
        threadId: "thread-1",
        data: { providerThreadId: "split-sess" },
      },
      {
        id: "evt_0b",
        seq: 2,
        type: "provider.env-resolved",
        threadId: "thread-1",
        data: { entries: [{ name: "CODEX_HOME", value: codexHome }] },
      },
      {
        id: "evt_1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: t1Start,
        scope: { kind: "turn", turnId: "turn-1" },
        data: {},
      },
      {
        id: "evt_2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: t1End,
        scope: { kind: "turn", turnId: "turn-1" },
        data: { status: "completed" },
      },
      {
        id: "evt_3",
        seq: 25,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: t2Start,
        scope: { kind: "turn", turnId: "turn-2" },
        data: {},
      },
    ];
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
NODE_BIN=${JSON.stringify(process.execPath)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-gpt6","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    after=""
    shift 3
    while [ "$#" -gt 0 ]; do
      if [ "$1" = "--after-seq" ] && [ "$#" -ge 2 ]; then
        after="$2"
        shift 2
      else
        shift
      fi
    done
    "$NODE_BIN" -e '
      const fs = require("node:fs");
      const all = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const after = process.argv[2] === "" ? undefined : Number(process.argv[2]);
      const out = after === undefined ? all : all.filter((e) => e.seq > after);
      process.stdout.write(JSON.stringify(out) + "\\n");
    ' "$LOG_JSON" "$after"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);

    writeFileSync(updatedAtFile, "1796155246000", "utf8");
    events.push({
      id: "evt_4",
      seq: 30,
      type: "turn/completed",
      threadId: "thread-1",
      createdAt: t2End,
      scope: { kind: "turn", turnId: "turn-2" },
      data: { status: "completed" },
    });
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    let workPayloads: readonly Record<string, unknown>[];
    try {
      const sqlRows = db
        .prepare("SELECT payload FROM facts WHERE kind = 'work-recorded' ORDER BY seq")
        .all();
      workPayloads = sqlRows.map((row) => {
        const raw = typeof row["payload"] === "string" ? row["payload"] : "{}";
        const obj: unknown = JSON.parse(raw);
        if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return {};
        return Object.fromEntries(Object.entries(obj));
      });
    } finally {
      db.close();
    }

    const expectedT2Start = new Date(t2Start).toISOString();
    const expectedT2End = new Date(t2End).toISOString();
    const turn2Fact = workPayloads.find((p) => p["work_id"] === "turn-2");
    expect(turn2Fact).toMatchObject({
      work_id: "turn-2",
      started_at: expectedT2Start,
      ended_at: expectedT2End,
      evidence: { readings: { "tokens.input": 10_000, "tokens.output": 1_000, usd: 0.03 } },
    });
  });

  const lateScopedTurnA = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "bb-f4-late-scoped-turn", [], inject("checkedRoot"));

    const tAStart = 1796155183000;
    const tAEnd = 1796155208000;

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    const events: Record<string, unknown>[] = [
      {
        id: "evt_1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: tAStart,
        scope: { kind: "turn", turnId: "turn-A" },
        data: {},
      },
      {
        id: "evt_2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: tAEnd,
        scope: { kind: "turn", turnId: "turn-A" },
        data: { status: "completed", usage: { inputTokens: 100 } },
      },
    ];
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
NODE_BIN=${JSON.stringify(process.execPath)}
case "\${1:-} \${2:-}" in
  "project create")
    printf '{"id":"proj_fake_1"}\\n'
    ;;
  "thread spawn")
    cat >/dev/null
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    upd="$(cat "$UPDATED_AT")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":%s,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$upd" "$st"
    ;;
  "thread log")
    after=""
    shift 3
    while [ "$#" -gt 0 ]; do
      if [ "$1" = "--after-seq" ] && [ "$#" -ge 2 ]; then
        after="$2"
        shift 2
      else
        shift
      fi
    done
    "$NODE_BIN" -e '
      const fs = require("node:fs");
      const all = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const after = process.argv[2] === "" ? undefined : Number(process.argv[2]);
      const out = after === undefined ? all : all.filter((e) => e.seq > after);
      process.stdout.write(JSON.stringify(out) + "\\n");
    ' "$LOG_JSON" "$after"
    ;;
  *) exit 0 ;;
esac
`,
    );
    chmodSync(path.join(world.binDir, "bb"), 0o755);

    writeFileSync(
      path.join(world.config, "telar.config.ts"),
      teamConfigSource({
        ...ACME_CONFIG,
        initialCases: [KICKOFF],
        seating: {
          runner: "guild/runner/bb/1",
          roles: {
            area: { manual: true },
            user: { manual: true },
          },
        },
      }),
    );

    const spawnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(spawnPass.status, spawnPass.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);
    return { world, updatedAtFile, logPassFile, events, tAStart, tAEnd };
  });
  it("records bb turn A before turn B and a late scoped native USD event arrive", async () => {
    await lateScopedTurnA();
  });

  it("attributes a late scoped native bb USD event to turn A after turn B receives fixed USD without inflating idle-wakes", async () => {
    const binPath = inject("telarBin");
    const { world, updatedAtFile, logPassFile, events, tAStart, tAEnd } = await lateScopedTurnA();
    const tBStart = 1796155220000;
    const tBEnd = 1796155245000;
    const tLateAt = 1796155260000;

    writeFileSync(updatedAtFile, "1796155246000", "utf8");
    events.push(
      {
        id: "evt_3",
        seq: 30,
        type: "turn/started",
        threadId: "thread-1",
        createdAt: tBStart,
        scope: { kind: "turn", turnId: "turn-B" },
        data: {},
      },
      {
        id: "evt_4",
        seq: 40,
        type: "turn/completed",
        threadId: "thread-1",
        createdAt: tBEnd,
        scope: { kind: "turn", turnId: "turn-B" },
        data: { status: "completed", usage: { inputTokens: 200, outputTokens: 50, costUsd: 0.5 } },
      },
    );
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    writeFileSync(updatedAtFile, "1796155261000", "utf8");
    events.push({
      id: "evt_5",
      seq: 45,
      type: "thread/contextWindowUsage/updated",
      threadId: "thread-1",
      createdAt: tLateAt,
      scope: { kind: "turn", turnId: "turn-A" },
      data: {
        contextWindowUsage: {
          usedTokens: 50000,
          cost: { amount: 0.25, currency: "USD" },
        },
      },
    });
    writeFileSync(logPassFile, JSON.stringify(events), "utf8");
    const pass3 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass3.status, pass3.stderr).toBe(0);

    const trailPath = path.join(world.home, ".local", "share", "telar", "acme", "trail.sqlite");
    const db = new DatabaseSync(trailPath, { readOnly: true });
    let workPayloads: readonly Record<string, unknown>[];
    try {
      const sqlRows = db
        .prepare("SELECT payload FROM facts WHERE kind = 'work-recorded' ORDER BY seq")
        .all();
      workPayloads = sqlRows.map((row) => {
        const raw = typeof row["payload"] === "string" ? row["payload"] : "{}";
        const obj: unknown = JSON.parse(raw);
        if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return {};
        return Object.fromEntries(Object.entries(obj));
      });
    } finally {
      db.close();
    }

    const expectedAStart = new Date(tAStart).toISOString();
    const expectedAEnd = new Date(tAEnd).toISOString();
    const lateCostFact = workPayloads.find((p) => p["work_id"] === "turn-A:cost:45");
    expect(lateCostFact).toMatchObject({
      work_id: "turn-A:cost:45",
      started_at: expectedAStart,
      ended_at: expectedAEnd,
      evidence: { readings: { usd: 0.25 } },
    });
    expect(workPayloads.find((p) => p["work_id"] === "turn-B:cost:45")).toBeUndefined();

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows: readonly Record<string, unknown>[] = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    const usdRows = rows.filter((r) => r["measure"] === "usd");
    const totalUsd = usdRows.reduce(
      (sum, row) => sum + (typeof row["value"] === "number" ? row["value"] : 0),
      0,
    );
    expect(Number(totalUsd.toFixed(10))).toBe(0.75);
    const idleWakeRows = rows.filter((r) => r["measure"] === "idle-wakes");
    expect(idleWakeRows).toHaveLength(2);
  });
});
