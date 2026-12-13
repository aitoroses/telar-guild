import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type RunnerWork } from "telar/spec";

import { codexCount, cu, ts } from "./bb-usage-fixtures.ts";
import {
  agyEv,
  cOpus,
  codexMeta,
  ctxCost,
  idHdr,
  linkFile,
  logEv,
  makePollHarness,
  pollOne,
  rd,
  withTempBox,
  writeJsonl,
} from "./bb-usage-fixtures.ts";

describe("bb usage polling end-to-end: native-first, real transcript fallback, and late turn/usage", () => {
  it("short-circuits on complete native usage, merges partial native cleanly, and reconciles late turn/usage per measure", () => {
    withTempBox((box) => {
      const [cHome, ws] = [join(box, "claude"), join(box, "ws")];
      mkdirSync(ws, { recursive: true });
      const proj = join(cHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(proj, "sess-mix.jsonl"),
        cOpus("10:00:05", "m1"),
        cOpus("10:01:05", "m2"),
        cOpus("10:02:05", "m3"),
      );
      const hdr = idHdr("sess-mix", { CLAUDE_CONFIG_DIR: cHome });

      // 1) Complete native usage short-circuits python3 collector (0 spawns)
      const hNat = makePollHarness("thread-nat", "acp-claude-primary", ws);
      const natU = {
        inputTokens: 9_000,
        outputTokens: 1_500,
        costUsd: 0.066,
        model: "claude-sonnet-5-5",
        account: "acct-nat",
      };
      const rNat = hNat.poll(100, [
        ...hdr,
        logEv(3, "turn/started", undefined, "t1", "10:00:00"),
        logEv(4, "turn/completed", { usage: natU }, "t1", "10:00:10"),
      ]);
      expect(hNat.pyCount()).toBe(0);
      expect(rNat.work?.[0]?.evidence?.readings).toEqual(
        rd(9_000, 1_500, undefined, undefined, 0.066),
      );
      expect(rNat.holder).toMatchObject({ model: "claude-sonnet-5-5", account: "acct-nat" });

      // 2) Partial native tokens + native-only contextWindowUsage merge cleanly without double USD.
      // t3's snapshot also covers t2, which closed no snapshot, so t3 keeps its transcript usd.
      const hPart = makePollHarness("thread-part", "acp-claude-primary", ws);
      const rPart = hPart.poll(100, [
        ...hdr,
        logEv(3, "turn/started", undefined, "t2", "10:01:00"),
        logEv(4, "turn/usage", { inputTokens: 12_345 }, "t2", "10:01:05"),
        logEv(5, "turn/completed", undefined, "t2", "10:01:10"),
        logEv(6, "turn/started", undefined, "t3", "10:02:00"),
        ctxCost(7, "t3", "10:02:05", 0.05),
        logEv(8, "turn/completed", undefined, "t3", "10:02:10"),
      ]);
      expect(hPart.pyCount()).toBe(1);
      expect(rPart.work?.map((w) => w.evidence?.readings)).toEqual([
        rd(12_345, 2_000, undefined, undefined, 0.08),
        rd(10_000, 2_000, undefined, undefined, 0.08),
      ]);

      // 3) Late turn/usage across polls reconciles per measure (no double USD or tokens)
      const hLate = makePollHarness("thread-late", "acp-claude-primary");
      const evs = [
        logEv(1, "turn/started", undefined, "t-late", "10:04:00"),
        ctxCost(2, "t-late", "10:04:03", 0.1),
        logEv(3, "turn/completed", undefined, "t-late", "10:04:05"),
      ];
      expect(hLate.poll(100, evs).work?.[0]?.evidence?.readings).toEqual({ usd: 0.1 });
      const u1 = { inputTokens: 800, outputTokens: 120, costUsd: 0.15, model: "claude-opus-5-5" };
      evs.push(
        logEv(4, "turn/usage", u1, "t-late", "10:04:06"),
        ctxCost(5, "t-late", "10:04:07", 0.15),
      );
      const p2 = hLate.poll(200, evs);
      expect([p2.holder?.["model"], p2.work]).toEqual([
        "claude-opus-5-5",
        [
          {
            id: "t-late:cost:usage:4",
            startedAt: ts("10:04:00.000"),
            endedAt: ts("10:04:05.000"),
            evidence: { readings: rd(800, 120, undefined, undefined, 0.05), readingsScope: "turn" },
          },
        ],
      ]);
      const u2 = { inputTokens: 800, outputTokens: 120, cacheReadTokens: 400, costUsd: 0.2 };
      evs.push(logEv(6, "turn/usage", u2, "t-late", "10:04:08"));
      expect(hLate.poll(300, evs).work).toEqual([
        {
          id: "t-late:cost:usage:6",
          startedAt: ts("10:04:00.000"),
          endedAt: ts("10:04:05.000"),
          evidence: { readings: { "tokens.cacheRead": 400 }, readingsScope: "turn" },
        },
      ]);
    });
  });

  it("works end-to-end through usage polling for acp-claude-primary, acp-gpt6, acp-antigravity, overlapping ids, and symlink escapes", () => {
    withTempBox((box) => {
      const [cHome, xHome, aHome, outside] = [
        join(box, "c"),
        join(box, "x"),
        join(box, "a"),
        join(box, "outside"),
      ];
      const ws = join(box, "ws", "app");
      mkdirSync(ws, { recursive: true });
      const cProj = join(cHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(cProj, "claude-1.jsonl"),
        cOpus("10:00:05", "c1", 10_000, 2_000),
        cOpus("10:01:05", "c2", 5_000, 1_000),
      );
      writeJsonl(
        join(cProj, "claude-1/subagents/s1.jsonl"),
        cOpus("10:00:06", "cs1", 5_000, 1_000),
      );

      // Multi-poll acp-claude-primary persists providerThreadId + transcriptHomes across --after-seq
      const hClaude = makePollHarness("thread-c", "acp-claude-primary", ws);
      const cEvs = [
        ...idHdr("claude-1", { CLAUDE_CONFIG_DIR: cHome }),
        logEv(3, "turn/started", undefined, "tc1", "10:00:00"),
        logEv(4, "turn/completed", undefined, "tc1", "10:00:10"),
      ];
      const c1 = hClaude.poll(100, cEvs);
      expect([c1.holder?.["model"], c1.work?.[0]?.evidence?.readings]).toEqual([
        "claude-opus-5-5",
        rd(15_000, 3_000, undefined, undefined, 0.12),
      ]);
      cEvs.push(
        logEv(5, "turn/started", undefined, "tc2", "10:01:00"),
        logEv(6, "turn/completed", undefined, "tc2", "10:01:10"),
      );
      expect(hClaude.poll(200, cEvs).work?.[0]?.evidence?.readings).toEqual(
        rd(5_000, 1_000, undefined, undefined, 0.04),
      );

      // acp-gpt6 with overlapping hyphenated IDs (`foo-bar` vs `bar`) + mismatched session_meta
      const xDay = join(xHome, "sessions/2026/12/02");
      const xGood = codexCount("10:00:04", { total_token_usage: cu(20_000, 2_000, 10_000) });
      const xBad = codexCount("10:00:04", { total_token_usage: cu(999_999, 99_999, 0) });
      writeJsonl(
        join(xDay, "rollout-2026-12-02T10-00-00-foo-bar.jsonl"),
        codexMeta("foo-bar"),
        xBad,
      );
      writeJsonl(join(xDay, "rollout-2026-12-02T10-00-01-bar.jsonl"), codexMeta("foo-bar"), xBad);
      writeJsonl(join(xDay, "rollout-2026-12-02T10-00-02-bar.jsonl"), codexMeta("bar"), xGood);
      const xRep = pollOne(
        makePollHarness("thread-x", "acp-gpt6"),
        "bar",
        { CODEX_HOME: xHome },
        "tx1",
      );
      expect([xRep.holder?.["model"], xRep.work?.[0]?.evidence?.readings]).toEqual([
        "gpt-6.2-sol",
        rd(10_000, 2_000, 10_000, undefined, 0.041),
      ]);

      // acp-antigravity + offset/microsecond ISO timestamps
      writeJsonl(join(aHome, "brain/agy-1/.system_generated/logs/transcript.jsonl"), {
        ...agyEv(10_000, 2_000, 100_000),
        created_at: "2026-12-02T11:00:05.123456+01:00",
      });
      const aRep = pollOne(
        makePollHarness("thread-a", "acp-antigravity"),
        "agy-1",
        { ANTIGRAVITY_HOME: aHome },
        "ta1",
      );
      expect([aRep.holder?.["model"], aRep.work?.[0]?.evidence?.readings]).toEqual([
        "gemini-4-neon-high",
        rd(10_000, 2_000, 100_000, undefined, 0.075),
      ]);

      // Symlink escape rejection through usage polling across all three providers
      const sec = join(outside, "secret.jsonl");
      writeJsonl(sec, cOpus("10:00:05", "ms", 999, 99));
      linkFile(sec, join(cProj, "esc.jsonl"));
      linkFile(sec, join(xDay, "rollout-2026-12-02T10-00-03-esc.jsonl"));
      linkFile(sec, join(aHome, "brain/esc/.system_generated/logs/transcript.jsonl"));
      for (const [prov, envMap] of [
        ["acp-claude-primary", { CLAUDE_CONFIG_DIR: cHome }],
        ["acp-gpt6", { CODEX_HOME: xHome }],
        ["acp-antigravity", { ANTIGRAVITY_HOME: aHome }],
      ] as const) {
        const escRep = pollOne(
          makePollHarness(`thread-esc-${prov}`, prov, ws),
          "esc",
          envMap,
          "te1",
        );
        expect(escRep.work?.[0]?.evidence).toBeUndefined();
      }
    });
  });

  it("preserves legacy hasAdapterUsd holders across upgrade without re-billing late USD", () => {
    const preUpgradeHolder = {
      pollThread: "thread-upgrade",
      pollUpdatedAt: "100",
      pollLastSeq: "3",
      pollLastUsd: "0",
      pollRecentTurns: JSON.stringify([
        {
          id: "t-old",
          startedAt: ts("10:00:00.000"),
          endedAt: ts("10:00:10.000"),
          hasAdapterUsd: true,
        },
      ]),
    };
    const h = makePollHarness("thread-upgrade", "acp-claude-primary", undefined, preUpgradeHolder);
    const rep = h.poll(200, [
      logEv(
        4,
        "turn/usage",
        { inputTokens: 1_200, outputTokens: 300, costUsd: 0.42 },
        "t-old",
        "10:00:12",
      ),
      ctxCost(5, "t-old", "10:00:13", 0.42),
    ]);
    expect(rep.work).toEqual([
      {
        id: "t-old:cost:usage:4",
        startedAt: ts("10:00:00.000"),
        endedAt: ts("10:00:10.000"),
        evidence: {
          readings: { "tokens.input": 1_200, "tokens.output": 300 },
          readingsScope: "turn",
        },
      },
    ]);
    expect(rep.holder?.["pollLastUsd"]).toBe("0.42");
    expect(JSON.parse(rep.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
      {
        id: "t-old",
        startedAt: ts("10:00:00.000"),
        endedAt: ts("10:00:10.000"),
        hasFixedUsd: true,
        recordedKeys: ["tokens.input", "tokens.output"],
        usageUsd: 0.42,
      },
    ]);
  });

  it("enforces cross-poll providerThreadId rank across serialized holders in both arrival orders", () => {
    withTempBox((box) => {
      const [cHome, ws] = [join(box, "claude-rank"), join(box, "ws-rank")];
      mkdirSync(ws, { recursive: true });
      const proj = join(cHome, "projects", ws.replace(/[^A-Za-z0-9-]/g, "-"));
      writeJsonl(
        join(proj, "real-provider-id.jsonl"),
        cOpus("10:00:05", "mr1"),
        cOpus("10:01:05", "mr2"),
        cOpus("10:02:05", "mr3"),
      );

      // Order A: weak generic -> session -> explicit provider upgrades cleanly across polls
      const hUp = makePollHarness("thread-rank-up", "acp-claude-primary", ws);
      const upEvs = [
        logEv(1, "thread/identity", { threadId: "generic-id" }),
        logEv(2, "provider.env-resolved", { env: { CLAUDE_CONFIG_DIR: cHome } }),
        logEv(3, "turn/started", undefined, "tu1", "10:00:00"),
        logEv(4, "turn/completed", undefined, "tu1", "10:00:10"),
      ];
      const u1 = hUp.poll(100, upEvs);
      expect([
        u1.holder?.["pollProviderThreadId"],
        u1.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["generic-id", "generic"]);
      expect(u1.work?.[0]?.evidence).toBeUndefined();

      upEvs.push(
        logEv(5, "turn/started", { sessionId: "session-mid" }, "tu2", "10:01:00"),
        logEv(6, "turn/completed", undefined, "tu2", "10:01:10"),
      );
      const u2 = hUp.poll(200, upEvs);
      expect([
        u2.holder?.["pollProviderThreadId"],
        u2.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["session-mid", "session"]);

      upEvs.push(
        logEv(7, "thread/identity", { providerThreadId: "real-provider-id" }),
        logEv(8, "turn/started", undefined, "tu3", "10:02:00"),
        logEv(9, "turn/usage", { inputTokens: 12_345 }, "tu3", "10:02:05"),
        logEv(10, "turn/completed", undefined, "tu3", "10:02:10"),
      );
      const u3 = hUp.poll(300, upEvs);
      expect([
        u3.holder?.["pollProviderThreadId"],
        u3.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["real-provider-id", "provider"]);
      expect(u3.work?.[0]?.evidence?.readings).toEqual(
        rd(12_345, 2_000, undefined, undefined, 0.08),
      );

      // Order B: strong provider first -> later session & generic IDs never downgrade
      const hKeep = makePollHarness("thread-rank-keep", "acp-claude-primary", ws);
      const keepEvs = [
        logEv(1, "thread/identity", { providerThreadId: "real-provider-id" }),
        logEv(2, "provider.env-resolved", { env: { CLAUDE_CONFIG_DIR: cHome } }),
        logEv(3, "turn/started", undefined, "tk1", "10:00:00"),
        logEv(4, "turn/completed", undefined, "tk1", "10:00:10"),
      ];
      const k1 = hKeep.poll(100, keepEvs);
      expect([
        k1.holder?.["pollProviderThreadId"],
        k1.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["real-provider-id", "provider"]);
      expect(k1.work?.[0]?.evidence?.readings).toEqual(
        rd(10_000, 2_000, undefined, undefined, 0.08),
      );

      keepEvs.push(
        logEv(5, "thread/identity", { threadId: "weaker-generic" }),
        logEv(6, "turn/started", { sessionId: "weaker-session" }, "tk2", "10:01:00"),
        logEv(7, "turn/completed", undefined, "tk2", "10:01:10"),
      );
      const k2 = hKeep.poll(200, keepEvs);
      expect([
        k2.holder?.["pollProviderThreadId"],
        k2.holder?.["pollProviderThreadIdRank"],
      ]).toEqual(["real-provider-id", "provider"]);
      expect(k2.work?.[0]?.evidence?.readings).toEqual(
        rd(10_000, 2_000, undefined, undefined, 0.08),
      );

      // Legacy unranked holder: generic ID does not clobber it, explicit provider ID upgrades it
      const hLegacy = makePollHarness("thread-rank-legacy", "acp-claude-primary", ws, {
        pollThread: "thread-rank-legacy",
        pollUpdatedAt: "100",
        pollLastSeq: "2",
        pollProviderThreadId: "real-provider-id",
        pollTranscriptHomes: JSON.stringify({ claude: cHome }),
      });
      const l1 = hLegacy.poll(200, [
        logEv(3, "thread/identity", { threadId: "generic-late" }),
        logEv(4, "turn/started", undefined, "tl1", "10:00:00"),
        logEv(5, "turn/completed", undefined, "tl1", "10:00:10"),
      ]);
      expect(l1.holder?.["pollProviderThreadId"]).toBe("real-provider-id");
      expect(l1.work?.[0]?.evidence?.readings).toEqual(
        rd(10_000, 2_000, undefined, undefined, 0.08),
      );
    });
  });

  it("evicted fixed-USD guard suppresses only late USD, never unrelated evicted turn tokens", () => {
    const h = makePollHarness("thread-evict-tokens", "acp-claude-primary");
    const evs: { readonly seq: number }[] = [
      logEv(1, "turn/started", undefined, "t-fixed-a", "10:00:00"),
      logEv(
        2,
        "turn/usage",
        { inputTokens: 1_000, outputTokens: 200, costUsd: 0.5 },
        "t-fixed-a",
        "10:00:05",
      ),
      logEv(3, "turn/completed", undefined, "t-fixed-a", "10:00:10"),
      logEv(4, "turn/started", undefined, "t-zero-b", "10:00:11"),
      logEv(5, "turn/completed", undefined, "t-zero-b", "10:00:12"),
    ];
    let seq = 6;
    for (let i = 1; i <= 32; i++) {
      const mm = String(Math.floor(i / 60)).padStart(2, "0");
      const ss = String(i % 60).padStart(2, "0");
      const tid = `t-pad-${i}`;
      evs.push(
        logEv(seq++, "turn/started", undefined, tid, `10:${mm}:${ss}`),
        logEv(seq++, "turn/completed", undefined, tid, `10:${mm}:${ss}`),
      );
    }
    const p1 = h.poll(100, evs);
    expect(p1.holder?.["pollEvictedFixedUsd"]).toBe("1");

    const seqB = seq++;
    const seqA = seq++;
    const seqCtx = seq++;
    const seqMix = seq++;
    evs.push(
      logEv(seqB, "turn/usage", { inputTokens: 800, outputTokens: 120 }, "t-zero-b", "10:05:00"),
      logEv(seqA, "turn/usage", { costUsd: 0.5 }, "t-fixed-a", "10:05:01"),
      ctxCost(seqCtx, "t-fixed-a", "10:05:02", 0.75),
      logEv(
        seqMix,
        "turn/usage",
        { inputTokens: 300, outputTokens: 50, costUsd: 0.1 },
        "t-evicted-c",
        "10:05:03",
      ),
    );
    const p2 = h.poll(200, evs);
    expect(p2.work).toEqual([
      {
        id: `t-zero-b:cost:usage:${seqB}`,
        startedAt: ts("10:05:00.000"),
        endedAt: ts("10:05:00.000"),
        evidence: {
          readings: { "tokens.input": 800, "tokens.output": 120 },
          readingsScope: "turn",
        },
      },
      {
        id: `t-evicted-c:cost:usage:${seqMix}`,
        startedAt: ts("10:05:03.000"),
        endedAt: ts("10:05:03.000"),
        evidence: { readings: { "tokens.input": 300, "tokens.output": 50 }, readingsScope: "turn" },
      },
    ]);
  });
});

const usdRows = (rep: { readonly work?: readonly RunnerWork[] | undefined }) =>
  (rep.work ?? []).flatMap((w) => {
    const usd = w.evidence?.readings?.["usd"];
    return usd === undefined ? [] : [[w.id, usd] as const];
  });
const unscopedCost = (seq: number, hms: string, amount: number) =>
  logEv(
    seq,
    "thread/contextWindowUsage/updated",
    {
      contextWindowUsage: { cost: { amount, currency: "USD" } },
    },
    undefined,
    hms,
  );

describe("bb usage polling charges a stream usd delta only from a baseline that closed its turn (c-000577)", () => {
  it("a predecessor whose turn/usage fixed a usd above its stream snapshot gives the next turn no stream usd", () => {
    const h = makePollHarness("thread-fixed-pred", "acp-claude-primary");
    const first = h.poll(100, [
      ...idHdr("sess-fixed-pred", {}),
      logEv(3, "turn/started", undefined, "p", "10:00:00"),
      ctxCost(4, "p", "10:00:05", 0.1),
      logEv(5, "turn/completed", { usage: { costUsd: 0.25 } }, "p", "10:00:10"),
    ]);
    expect(usdRows(first)).toEqual([["p", 0.25]]);
    const second = h.poll(200, [
      logEv(6, "turn/started", undefined, "t", "10:01:00"),
      ctxCost(7, "t", "10:01:05", 0.37),
      logEv(8, "turn/completed", undefined, "t", "10:01:10"),
    ]);
    expect(usdRows(second)).toEqual([]);
  });

  it("a late turn/usage that fixes the predecessor's usd in the next poll keeps the next turn from double counting", () => {
    const h = makePollHarness("thread-late-pred", "acp-claude-primary");
    const first = h.poll(100, [
      ...idHdr("sess-late-pred", {}),
      logEv(3, "turn/started", undefined, "p", "10:00:00"),
      ctxCost(4, "p", "10:00:05", 0.1),
      logEv(5, "turn/completed", undefined, "p", "10:00:10"),
    ]);
    expect(usdRows(first)).toEqual([["p", 0.1]]);
    const second = h.poll(200, [
      logEv(6, "turn/usage", { costUsd: 0.25 }, "p", "10:00:20"),
      logEv(7, "turn/started", undefined, "t", "10:01:00"),
      ctxCost(8, "t", "10:01:05", 0.37),
      logEv(9, "turn/completed", undefined, "t", "10:01:10"),
    ]);
    expect(usdRows(second)).toEqual([["p:cost:usage:6", 0.15]]);
  });

  it("a predecessor with no turn/usage yet gives its successor no stream delta, and its late turn/usage tops up only itself", () => {
    const h = makePollHarness("thread-late-after-succ", "acp-claude-primary");
    const polls = [
      h.poll(100, [
        ...idHdr("sess-late-after-succ", {}),
        logEv(3, "turn/started", undefined, "p", "10:00:00"),
        ctxCost(4, "p", "10:00:05", 0.1),
        logEv(5, "turn/completed", undefined, "p", "10:00:10"),
      ]),
      h.poll(200, [
        logEv(6, "turn/started", undefined, "t", "10:01:00"),
        ctxCost(7, "t", "10:01:05", 0.37),
        logEv(8, "turn/completed", undefined, "t", "10:01:10"),
      ]),
      h.poll(300, [logEv(9, "turn/usage", { costUsd: 0.25 }, "p", "10:01:20")]),
    ];
    expect(polls.map(usdRows)).toEqual([[["p", 0.1]], [], [["p:cost:usage:9", 0.15]]]);
    const rows = polls.flatMap(usdRows);
    expect(rows.reduce((sum, [, usd]) => sum + usd, 0)).toBeLessThanOrEqual(0.37 + 1e-9);
  });

  it("a predecessor whose stream delta covers its turn/usage gives its successor the stream delta", () => {
    const h = makePollHarness("thread-closed-pred", "acp-claude-primary");
    const first = h.poll(100, [
      ...idHdr("sess-closed-pred", {}),
      logEv(3, "turn/started", undefined, "p", "10:00:00"),
      ctxCost(4, "p", "10:00:05", 0.25),
      logEv(5, "turn/completed", { usage: { costUsd: 0.25 } }, "p", "10:00:10"),
    ]);
    const second = h.poll(200, [
      logEv(6, "turn/started", undefined, "t", "10:01:00"),
      ctxCost(7, "t", "10:01:05", 0.37),
      logEv(8, "turn/completed", undefined, "t", "10:01:10"),
    ]);
    expect([...usdRows(first), ...usdRows(second)]).toEqual([
      ["p", 0.25],
      ["t", 0.12],
    ]);
  });

  it("an unscoped snapshot between turns goes to the completed turn however polls group the events", () => {
    const head = [
      ...idHdr("sess-unscoped", {}),
      logEv(3, "turn/started", undefined, "t1", "10:00:00"),
      ctxCost(4, "t1", "10:00:05", 0.1),
      logEv(5, "turn/completed", undefined, "t1", "10:00:10"),
    ];
    const snap = unscopedCost(6, "10:00:30", 0.25);
    const next = [
      logEv(7, "turn/started", undefined, "t2", "10:01:00"),
      logEv(8, "turn/completed", undefined, "t2", "10:01:10"),
    ];

    const apart = makePollHarness("thread-unscoped-apart", "acp-claude-primary");
    apart.poll(100, head);
    const apartRows = [
      ...usdRows(apart.poll(200, [...head, snap])),
      ...usdRows(apart.poll(300, [...head, snap, ...next])),
    ];

    const together = makePollHarness("thread-unscoped-together", "acp-claude-primary");
    together.poll(100, head);
    const togetherRep = together.poll(200, [...head, snap, ...next]);

    expect(apartRows).toEqual([["t1:cost:6", 0.15]]);
    expect(usdRows(togetherRep)).toEqual(apartRows);
    // t2 has no known cost: its row carries no reading, never an invented 0.
    expect(togetherRep.work?.find((w) => w.id === "t2")?.evidence).toBeUndefined();
  });
});
