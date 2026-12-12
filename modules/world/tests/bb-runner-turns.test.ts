import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { TRANSCRIPT_COLLECTOR_GRANT, bbRunner } from "../index.ts";
import { processResult } from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: completed turns and transcript fallback", () => {
  it("extracts completed turns and monotonic USD deltas across two turns via durable seat.holder cursor without mapping usedTokens to tokens.input", () => {
    let showUpdatedAt = 1796155209000;
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-cost-1" };
    const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
      }
    };
    let logEvents: unknown[] = [
      {
        id: "e1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-cost-1",
        createdAt: 1796155180000,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e2",
        seq: 15,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-cost-1",
        createdAt: 1796155195000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          contextWindowUsage: {
            usedTokens: 42000,
            cost: { amount: 0.25, currency: "USD" },
          },
        },
      },
      {
        id: "e3",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-cost-1",
        createdAt: 1796155208000,
        scope: { kind: "turn", turnId: "t1" },
        data: { status: "completed" },
      },
    ];
    const logCalls: WorldProcessRequest[] = [];
    const makeRead = () =>
      fakeRead({
        seats: [
          {
            id: "s-cost",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      });
    const makePowers = (): WorldPowers => ({
      read: makeRead(),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-cost-1",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: showUpdatedAt,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          logCalls.push(req);
          return processResult(0, JSON.stringify(logEvents));
        }
        return processResult(0, "{}");
      },
    });

    const poll1 = bbRunner.poll({ ref: "thread-cost-1", options: {} }, makePowers());
    mergeHolder(poll1.holder);
    expect(poll1.work).toEqual([
      {
        id: "t1",
        startedAt: new Date(1796155180000).toISOString(),
        endedAt: new Date(1796155208000).toISOString(),
        evidence: { readings: { usd: 0.25 }, readingsScope: "turn" },
      },
    ]);
    expect(poll1.work?.[0]?.evidence?.readings?.["tokens.input"]).toBeUndefined();

    showUpdatedAt = 1796155309000;
    logEvents = [
      {
        id: "e4",
        seq: 25,
        type: "turn/started",
        threadId: "thread-cost-1",
        createdAt: 1796155250000,
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        id: "e5",
        seq: 30,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-cost-1",
        createdAt: 1796155290000,
        scope: { kind: "turn", turnId: "t2" },
        data: {
          contextWindowUsage: {
            usedTokens: 88000,
            cost: { amount: 0.6, currency: "USD" },
          },
        },
      },
      {
        id: "e6",
        seq: 35,
        type: "turn/completed",
        threadId: "thread-cost-1",
        createdAt: 1796155308000,
        scope: { kind: "turn", turnId: "t2" },
        data: { status: "completed" },
      },
    ];

    const poll2 = bbRunner.poll({ ref: "thread-cost-1", options: {} }, makePowers());
    mergeHolder(poll2.holder);
    expect(logCalls[1]?.args).toEqual([
      "thread",
      "log",
      "thread-cost-1",
      "--json",
      "--after-seq",
      "20",
      "--all",
    ]);
    // t1 reported no turn/usage usd, so its snapshot is not proven to close it: t2 takes no stream delta.
    expect(poll2.work).toEqual([
      {
        id: "t2",
        startedAt: new Date(1796155250000).toISOString(),
        endedAt: new Date(1796155308000).toISOString(),
      },
    ]);
    expect(poll2.work?.[0]?.evidence?.readings?.["tokens.input"]).toBeUndefined();

    const endedPowers: WorldPowers = {
      ...makePowers(),
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-cost-1",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: 1796155409000,
                deletedAt: null,
                updatedAt: 1796155409000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify([
              {
                id: "e7",
                seq: 40,
                type: "turn/started",
                threadId: "thread-cost-1",
                createdAt: 1796155350000,
                scope: { kind: "turn", turnId: "t3" },
                data: {},
              },
              {
                id: "e8",
                seq: 45,
                type: "thread/contextWindowUsage/updated",
                threadId: "thread-cost-1",
                createdAt: 1796155390000,
                scope: { kind: "turn", turnId: "t3" },
                data: {
                  contextWindowUsage: {
                    usedTokens: 90000,
                    cost: { amount: 0.75, currency: "USD" },
                  },
                },
              },
              {
                id: "e9",
                seq: 50,
                type: "turn/completed",
                threadId: "thread-cost-1",
                createdAt: 1796155408000,
                scope: { kind: "turn", turnId: "t3" },
                data: { status: "completed" },
              },
            ]),
          );
        }
        return processResult(0, "{}");
      },
    };
    const pollEnded = bbRunner.poll({ ref: "thread-cost-1", options: {} }, endedPowers);
    expect(pollEnded).toEqual({
      ref: "thread-cost-1",
      state: "ended",
      work: [
        // t2 reported no turn/usage usd either, so t3 takes no stream delta.
        {
          id: "t3",
          startedAt: new Date(1796155350000).toISOString(),
          endedAt: new Date(1796155408000).toISOString(),
        },
      ],
    });
  });

  it("skips bb thread log and transcript collector on unchanged idle updatedAt read from seat.holder", () => {
    const calls: WorldProcessRequest[] = [];
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-idle-cache" };
    const makePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-idle",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      }),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        calls.push(req);
        if (req.executable === "python3") {
          return processResult(
            0,
            JSON.stringify({
              files: [
                JSON.stringify({
                  type: "assistant",
                  timestamp: new Date(1796155950000).toISOString(),
                  message: {
                    id: "m1",
                    model: "claude-opus-5-5",
                    usage: { input_tokens: 1000, output_tokens: 200 },
                  },
                }),
              ],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-idle-cache",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: 1796156000000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify([
              {
                id: "e0",
                seq: 0,
                type: "thread/identity",
                threadId: "thread-idle-cache",
                data: { providerThreadId: "s-idle" },
              },
              {
                id: "e1",
                seq: 1,
                type: "turn/started",
                threadId: "thread-idle-cache",
                createdAt: 1796155900000,
                scope: { kind: "turn", turnId: "t1" },
                data: {},
              },
              {
                id: "e2",
                seq: 2,
                type: "turn/completed",
                threadId: "thread-idle-cache",
                createdAt: 1796155990000,
                scope: { kind: "turn", turnId: "t1" },
                data: { status: "completed" },
              },
            ]),
          );
        }
        return processResult(0, "{}");
      },
    });

    const first = bbRunner.poll({ ref: "thread-idle-cache", options: {} }, makePowers());
    expect(first.work).toHaveLength(1);
    for (const [k, v] of Object.entries(first.holder ?? {})) {
      if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
    }
    const countAfterFirst = calls.length;

    const second = bbRunner.poll({ ref: "thread-idle-cache", options: {} }, makePowers());
    expect(second).toEqual({ ref: "thread-idle-cache", state: "idle" });
    const secondCalls = calls.slice(countAfterFirst);
    expect(secondCalls).toHaveLength(1);
    expect(secondCalls[0]?.args?.slice(0, 2)).toEqual(["thread", "show"]);
  });

  it("emits durable cost-adjustment work for late native USD and avoids double-counting on subsequent turns", () => {
    let showUpdatedAt = 1796159000000;
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-late-usd" };
    const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
      }
    };
    let logEvents: unknown[] = [
      {
        id: "e1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-late-usd",
        createdAt: 1796158900000,
        scope: { kind: "turn", turnId: "t-late" },
        data: {},
      },
      {
        id: "e2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-late-usd",
        createdAt: 1796158990000,
        scope: { kind: "turn", turnId: "t-late" },
        data: { status: "completed" },
      },
    ];
    const logCalls: WorldProcessRequest[] = [];
    const makePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-late",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: seatHolder,
            eligibleFor: [],
          },
        ],
      }),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-late-usd",
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: showUpdatedAt,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          logCalls.push(req);
          return processResult(0, JSON.stringify(logEvents));
        }
        return processResult(0, "{}");
      },
    });

    const pass1 = bbRunner.poll({ ref: "thread-late-usd", options: {} }, makePowers());
    mergeHolder(pass1.holder);
    expect(pass1.work).toEqual([
      {
        id: "t-late",
        startedAt: new Date(1796158900000).toISOString(),
        endedAt: new Date(1796158990000).toISOString(),
      },
    ]);

    showUpdatedAt = 1796159005000;
    logEvents = [
      {
        id: "e3",
        seq: 25,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-late-usd",
        createdAt: 1796159004000,
        scope: { kind: "turn", turnId: "t-late" },
        data: {
          contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
        },
      },
    ];
    const pass2 = bbRunner.poll({ ref: "thread-late-usd", options: {} }, makePowers());
    mergeHolder(pass2.holder);
    expect(logCalls[1]?.args).toEqual([
      "thread",
      "log",
      "thread-late-usd",
      "--json",
      "--after-seq",
      "20",
      "--all",
    ]);
    expect(pass2.work).toEqual([
      {
        id: "t-late:cost:25",
        startedAt: new Date(1796158900000).toISOString(),
        endedAt: new Date(1796158990000).toISOString(),
        evidence: { readings: { usd: 0.25 }, readingsScope: "turn" },
      },
    ]);

    showUpdatedAt = 1796159100000;
    logEvents = [
      {
        id: "e4",
        seq: 30,
        type: "turn/started",
        threadId: "thread-late-usd",
        createdAt: 1796159050000,
        scope: { kind: "turn", turnId: "t-next" },
        data: {},
      },
      {
        id: "e5",
        seq: 35,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-late-usd",
        createdAt: 1796159080000,
        scope: { kind: "turn", turnId: "t-next" },
        data: {
          contextWindowUsage: { usedTokens: 70000, cost: { amount: 0.6, currency: "USD" } },
        },
      },
      {
        id: "e6",
        seq: 40,
        type: "turn/completed",
        threadId: "thread-late-usd",
        createdAt: 1796159095000,
        scope: { kind: "turn", turnId: "t-next" },
        data: { status: "completed" },
      },
    ];
    const pass3 = bbRunner.poll({ ref: "thread-late-usd", options: {} }, makePowers());
    expect(logCalls[2]?.args).toEqual([
      "thread",
      "log",
      "thread-late-usd",
      "--json",
      "--after-seq",
      "25",
      "--all",
    ]);
    // t-late reported no turn/usage usd, so its snapshot is not proven to close it.
    expect(pass3.work).toEqual([
      {
        id: "t-next",
        startedAt: new Date(1796159050000).toISOString(),
        endedAt: new Date(1796159095000).toISOString(),
      },
    ]);
  });

  it("merges built-in transcript collector readings with native USD and sets holder model", () => {
    const usageRequests: WorldProcessRequest[] = [];
    const powers: WorldPowers = {
      read: fakeRead(),
      roots: {},
      files: fakeFiles(),
      network() {
        throw new Error("no network");
      },
      process(req): WorldProcessResult {
        if (req.executable === "python3") {
          usageRequests.push(req);
          return processResult(
            0,
            JSON.stringify({
              files: [
                JSON.stringify({
                  type: "PLANNER_RESPONSE",
                  created_at: new Date(1796156950000).toISOString(),
                  model: "gemini-4-neon-high",
                  input_tokens: 20_000,
                  output_tokens: 4_000,
                  cache_read_tokens: 100_000,
                }),
              ],
            }),
          );
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-usage-merge",
                status: "idle",
                providerId: "acp-antigravity",
                archivedAt: null,
                deletedAt: null,
                updatedAt: 1796157000000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(
            0,
            JSON.stringify({
              events: [
                {
                  id: "e0",
                  seq: 1,
                  type: "thread/identity",
                  threadId: "thread-usage-merge",
                  data: { providerThreadId: "conv-merge" },
                },
                {
                  id: "e1",
                  seq: 5,
                  type: "turn/started",
                  threadId: "thread-usage-merge",
                  createdAt: 1796156900000,
                  scope: { kind: "turn", turnId: "t-merge" },
                  data: {},
                },
                {
                  id: "e2",
                  seq: 8,
                  type: "thread/contextWindowUsage/updated",
                  threadId: "thread-usage-merge",
                  createdAt: 1796156950000,
                  scope: { kind: "turn", turnId: "t-merge" },
                  data: {
                    contextWindowUsage: {
                      usedTokens: 99999,
                      cost: { amount: 0.1, currency: "USD" },
                    },
                  },
                },
                {
                  id: "e3",
                  seq: 10,
                  type: "turn/completed",
                  threadId: "thread-usage-merge",
                  createdAt: 1796156990000,
                  scope: { kind: "turn", turnId: "t-merge" },
                  data: { status: "completed" },
                },
              ],
            }),
          );
        }
        return processResult(0, "{}");
      },
    };

    const report = bbRunner.poll({ ref: "thread-usage-merge", options: {} }, powers);
    expect(usageRequests).toHaveLength(1);
    expect(usageRequests[0]?.args).toEqual(TRANSCRIPT_COLLECTOR_GRANT.args);
    expect(JSON.parse(usageRequests[0]?.stdin ?? "")).toEqual({
      family: "antigravity",
      providerThreadId: "conv-merge",
    });
    expect(report).toEqual({
      ref: "thread-usage-merge",
      state: "idle",
      holder: {
        pollThread: "thread-usage-merge",
        pollUpdatedAt: "1796157000000",
        pollLastSeq: "10",
        pollLastUsd: "0.1",
        pollLastUsdTurn: "t-merge",
        pollProviderThreadId: "conv-merge",
        pollProviderThreadIdRank: "provider",
        pollRecentTurns: JSON.stringify([
          {
            id: "t-merge",
            startedAt: new Date(1796156900000).toISOString(),
            endedAt: new Date(1796156990000).toISOString(),
            hasFixedUsd: false,
            recordedKeys: ["tokens.input", "tokens.output", "tokens.cacheRead", "usd"],
            recordedUsd: 0.1,
            snapshotUsd: 0.1,
          },
        ]),
        runner: "bb",
        thread: "thread-usage-merge",
        provider: "acp-antigravity",
        model: "gemini-4-neon-high",
      },
      work: [
        {
          id: "t-merge",
          startedAt: new Date(1796156900000).toISOString(),
          endedAt: new Date(1796156990000).toISOString(),
          evidence: {
            readings: {
              usd: 0.1,
              "tokens.input": 20_000,
              "tokens.output": 4_000,
              "tokens.cacheRead": 100_000,
            },
            readingsScope: "turn",
          },
        },
      ],
    });
  });

  it("fails soft to native bb work when transcript collector exits non-zero or prints invalid JSON", () => {
    for (const [ref, usageReply] of [
      ["thread-fail-exit", processResult(1, "", "boom")],
      ["thread-fail-json", processResult(0, "not-valid-json")],
    ] as const) {
      const powers: WorldPowers = {
        read: fakeRead(),
        roots: {},
        files: fakeFiles(),
        network() {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "python3") return usageReply;
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: ref,
                  status: "idle",
                  providerId: "acp-claude",
                  archivedAt: null,
                  deletedAt: null,
                  updatedAt: 1796158000000,
                },
              }),
            );
          }
          if (group === "thread" && sub === "log") {
            return processResult(
              0,
              JSON.stringify([
                {
                  id: "e0",
                  seq: 0,
                  type: "thread/identity",
                  threadId: ref,
                  data: { providerThreadId: "sess-soft" },
                },
                {
                  id: "e1",
                  seq: 1,
                  type: "turn/started",
                  threadId: ref,
                  createdAt: 1796157900000,
                  scope: { kind: "turn", turnId: "t-soft" },
                  data: {},
                },
                {
                  id: "e2",
                  seq: 2,
                  type: "thread/contextWindowUsage/updated",
                  threadId: ref,
                  createdAt: 1796157950000,
                  scope: { kind: "turn", turnId: "t-soft" },
                  data: {
                    contextWindowUsage: {
                      usedTokens: 12000,
                      cost: { amount: 0.18, currency: "USD" },
                    },
                  },
                },
                {
                  id: "e3",
                  seq: 3,
                  type: "turn/completed",
                  threadId: ref,
                  createdAt: 1796157990000,
                  scope: { kind: "turn", turnId: "t-soft" },
                  data: { status: "completed" },
                },
              ]),
            );
          }
          return processResult(0, "{}");
        },
      };
      expect(bbRunner.poll({ ref, options: {} }, powers)).toEqual({
        ref,
        state: "idle",
        holder: {
          pollThread: ref,
          pollUpdatedAt: "1796158000000",
          pollLastSeq: "3",
          pollLastUsd: "0.18",
          pollLastUsdTurn: "t-soft",
          pollProviderThreadId: "sess-soft",
          pollProviderThreadIdRank: "provider",
          pollRecentTurns: JSON.stringify([
            {
              id: "t-soft",
              startedAt: new Date(1796157900000).toISOString(),
              endedAt: new Date(1796157990000).toISOString(),
              hasFixedUsd: false,
              recordedKeys: ["usd"],
              recordedUsd: 0.18,
              snapshotUsd: 0.18,
            },
          ]),
          runner: "bb",
          thread: ref,
          provider: "acp-claude",
        },
        work: [
          {
            id: "t-soft",
            startedAt: new Date(1796157900000).toISOString(),
            endedAt: new Date(1796157990000).toISOString(),
            evidence: { readings: { usd: 0.18 }, readingsScope: "turn" },
          },
        ],
      });
    }
  });
});
