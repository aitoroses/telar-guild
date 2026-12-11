import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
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

const scratch = createHostScratch("host-bb-turns-");

describe("guild host: bb turn transcripts, durable cursors, and late native USD", () => {
  it("records bb turn readings via self-contained transcript fallback into trail.sqlite and serves them from telar query vital-signs-costs", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "bb-vital-signs-costs", [], inject("checkedRoot"));
    const codexHome = path.join(world.root, "codex-home");
    const codexDir = path.join(codexHome, "sessions", "2026", "12", "01");
    mkdirSync(codexDir, { recursive: true });
    writeFileSync(
      path.join(codexDir, "rollout-2026-12-01T19-59-43-codex-host-1.jsonl"),
      [
        JSON.stringify({
          type: "session_meta",
          timestamp: new Date(1796155183598).toISOString(),
          payload: { id: "codex-host-1", model: "gpt-6.2-sol" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: new Date(1796155195000).toISOString(),
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 30_000,
                cached_input_tokens: 10_000,
                output_tokens: 2_000,
              },
            },
          },
        }),
      ].join("\n"),
    );

    const logJsonPath = path.join(world.root, "bb-thread-log.json");
    writeFileSync(
      logJsonPath,
      JSON.stringify([
        {
          id: "evt_0",
          seq: 1,
          type: "thread/identity",
          threadId: "thread-1",
          data: { providerThreadId: "codex-host-1" },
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
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_3",
          seq: 30,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
LOG_JSON=${JSON.stringify(logJsonPath)}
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
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-gpt6","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":1796155209000,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread log")
    cat "$LOG_JSON"
    printf '\\n'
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

    const pass1 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass1.status, pass1.stderr).toBe(0);

    writeFileSync(world.stateFile, "idle", "utf8");
    const pass2 = await runTelar(binPath, ["host", "--once"], world.config, world.home, world.env);
    expect(pass2.status, pass2.stderr).toBe(0);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ measure: "usd", value: 0.061, model: "gpt-6.2-sol" }),
        expect.objectContaining({ measure: "tokens-input", value: 20_000, model: "gpt-6.2-sol" }),
        expect.objectContaining({ measure: "tokens-output", value: 2_000, model: "gpt-6.2-sol" }),
        expect.objectContaining({
          measure: "tokens-cache-read",
          value: 10_000,
          model: "gpt-6.2-sol",
        }),
      ]),
    );

    const notePath = path.join(world.root, "note.json");
    writeFileSync(notePath, '{"_tag":"Note","understood":"Spend lands on the kickoff."}\n');
    const answered = await runTelar(
      binPath,
      ["answer", "c-000002", notePath],
      world.config,
      world.home,
      {
        ...world.env,
        TELAR_SEAT: "acme/s-000001",
      },
    );
    expect(answered.status, answered.stderr).toBe(0);
    const caseView = await runTelar(
      binPath,
      ["case", "c-000002", "--json"],
      world.config,
      world.home,
      world.env,
    );
    expect(caseView.status, caseView.stderr).toBe(0);
    expect(JSON.parse(caseView.stdout)).toMatchObject({
      format: "telar.case/1",
      case: "c-000002",
      protocol: "conversation",
      state: "talking",
      cost: {
        known: false,
        usd: null,
        reason: "no work recorded",
        turns: 0,
        unknownTurns: 0,
        sharedTurns: 0,
      },
    });
    const caseStory = await runTelar(
      binPath,
      ["case", "c-000002", "--story"],
      world.config,
      world.home,
      world.env,
    );
    expect(caseStory.status, caseStory.stderr).toBe(0);
    expect(caseStory.stdout).toContain("opened conversation → talking");
    expect(caseStory.stdout).toContain("chief-of-staff s-000001 answered talking-answer → talking");
  });

  it("caches idle bb poll cursor durably in seat.holder across separate telar host --once passes", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "bb-f1-durable-cursor", [], inject("checkedRoot"));
    const callLog = path.join(world.root, "calls.log");
    writeFileSync(callLog, "", "utf8");

    const logJsonPath = path.join(world.root, "bb-thread-log.json");
    writeFileSync(
      logJsonPath,
      JSON.stringify([
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {
            status: "completed",
            usage: {
              inputTokens: 1000,
              outputTokens: 200,
              costUsd: 0.4316,
              model: "test-model",
              account: "test-acct",
            },
          },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
LOG_JSON=${JSON.stringify(logJsonPath)}
CALLS=${JSON.stringify(callLog)}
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
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-test","title":"acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796155180000,"updatedAt":1796155209000,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread log")
    printf 'THREAD_LOG %s\\n' "$*" >> "$CALLS"
    cat "$LOG_JSON"
    printf '\\n'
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
    const idlePass1 = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(idlePass1.status, idlePass1.stderr).toBe(0);
    const afterPass1 = readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean);
    expect(afterPass1.filter((l) => l.startsWith("THREAD_LOG "))).toHaveLength(1);

    const idlePass2 = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(idlePass2.status, idlePass2.stderr).toBe(0);
    const afterPass2 = readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean);
    expect(afterPass2.filter((l) => l.startsWith("THREAD_LOG "))).toHaveLength(1);

    const queried = await runTelar(
      binPath,
      ["query", "--json", "vital-signs", "--match", "costs"],
      world.config,
      world.home,
      world.env,
    );
    expect(queried.status, queried.stderr).toBe(0);
    const parsed: unknown = JSON.parse(queried.stdout);
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === "object" &&
          parsed !== null &&
          "rows" in parsed &&
          Array.isArray(parsed.rows)
        ? parsed.rows
        : [];
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          measure: "usd",
          value: 0.4316,
          model: "test-model",
          account: "test-acct",
        }),
      ]),
    );
  });

  const lateNativeTurn = checkpoint(async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "bb-f2-late-native-usd", [], inject("checkedRoot"));
    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    const callLog = path.join(world.root, "calls.log");
    writeFileSync(callLog, "", "utf8");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
CALLS=${JSON.stringify(callLog)}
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
    printf 'THREAD_LOG %s\\n' "$*" >> "$CALLS"
    cat "$LOG_JSON"
    printf '\\n'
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
    const turnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(turnPass.status, turnPass.stderr).toBe(0);
    return { world, updatedAtFile, logPassFile, callLog };
  });
  it("records a bb turn completion before its native USD arrives", async () => {
    await lateNativeTurn();
  });

  it("records late native bb USD on a subsequent host pass without double-counting idle-wakes", async () => {
    const binPath = inject("telarBin");
    const { world, updatedAtFile, logPassFile, callLog } = await lateNativeTurn();
    writeFileSync(updatedAtFile, "1796155215000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_3",
          seq: 25,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-1",
          createdAt: 1796155214000,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {
            contextWindowUsage: {
              usedTokens: 50000,
              cost: { amount: 0.25, currency: "USD" },
            },
          },
        },
      ]),
      "utf8",
    );
    const lateCostPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(lateCostPass.status, lateCostPass.stderr).toBe(0);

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
    const idleWakeRows = rows.filter((r) => r["measure"] === "idle-wakes");
    expect(usdRows).toEqual([expect.objectContaining({ measure: "usd", value: 0.25 })]);
    expect(idleWakeRows).toHaveLength(1);
    expect(readFileSync(callLog, "utf8")).toContain("--after-seq 20");

    const unchangedPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(unchangedPass.status, unchangedPass.stderr).toBe(0);
    const logLines = readFileSync(callLog, "utf8").trim().split("\n").filter(Boolean);
    expect(logLines.filter((l) => l.startsWith("THREAD_LOG "))).toHaveLength(2);
  });

  it("records late native bb USD when transcript fallback yields nothing on turn completion without double-counting idle-wakes", async () => {
    const binPath = inject("telarBin");
    const world = openingWorld(scratch, "bb-f2-adapter-fallback", [], inject("checkedRoot"));

    const updatedAtFile = path.join(world.root, "bb-updated-at.txt");
    const logPassFile = path.join(world.root, "bb-thread-log.json");
    writeFileSync(updatedAtFile, "1796155209000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-1",
          createdAt: 1796155183598,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {},
        },
        {
          id: "evt_2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-1",
          createdAt: 1796155208840,
          scope: { kind: "turn", turnId: "turn-1" },
          data: { status: "completed" },
        },
      ]),
      "utf8",
    );

    writeFileSync(
      path.join(world.binDir, "bb"),
      `#!/bin/sh
set -eu
STATE=${JSON.stringify(world.stateFile)}
UPDATED_AT=${JSON.stringify(updatedAtFile)}
LOG_JSON=${JSON.stringify(logPassFile)}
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
    cat "$LOG_JSON"
    printf '\\n'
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
    const turnPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(turnPass.status, turnPass.stderr).toBe(0);

    writeFileSync(updatedAtFile, "1796155215000", "utf8");
    writeFileSync(
      logPassFile,
      JSON.stringify([
        {
          id: "evt_3",
          seq: 25,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-1",
          createdAt: 1796155214000,
          scope: { kind: "turn", turnId: "turn-1" },
          data: {
            contextWindowUsage: {
              usedTokens: 50000,
              cost: { amount: 0.25, currency: "USD" },
            },
          },
        },
      ]),
      "utf8",
    );
    const lateCostPass = await runTelar(
      binPath,
      ["host", "--once"],
      world.config,
      world.home,
      world.env,
    );
    expect(lateCostPass.status, lateCostPass.stderr).toBe(0);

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
    const idleWakeRows = rows.filter((r) => r["measure"] === "idle-wakes");
    expect(usdRows).toEqual([expect.objectContaining({ measure: "usd", value: 0.25 })]);
    expect(idleWakeRows).toHaveLength(1);
  });
});
