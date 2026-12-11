import { describe, expect, it } from "vitest";
import {
  fakeFiles,
  fakeRead,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import { bbRunner, parseBbCompletedTurns } from "../index.ts";
import { flagArgOf, processResult } from "./bb-runner-harness.ts";

describe("guild/runner/bb/1: late native USD and usage cursors", () => {
  it("falls back to late native USD when transcript omits usd or fails, and suppresses it when transcript supplied usd", () => {
    for (const mode of ["omit-usd", "fail", "has-usd"] as const) {
      let showUpdatedAt = 1796160000000;
      let seatHolder: Record<string, string> = { runner: "bb", thread: `thread-f2-${mode}` };
      const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
        if (h === undefined) return;
        for (const [k, v] of Object.entries(h)) {
          if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
        }
      };
      let logEvents: unknown[] = [
        {
          id: "e0",
          seq: 5,
          type: "thread/identity",
          threadId: `thread-f2-${mode}`,
          data: { providerThreadId: `s-${mode}` },
        },
        {
          id: "e1",
          seq: 10,
          type: "turn/started",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796159900000,
          scope: { kind: "turn", turnId: "t1" },
          data: {},
        },
        {
          id: "e2",
          seq: 20,
          type: "turn/completed",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796159990000,
          scope: { kind: "turn", turnId: "t1" },
          data: { status: "completed" },
        },
      ];
      let usageCall = 0;
      const makePowers = (): WorldPowers => ({
        read: fakeRead({
          seats: [
            {
              id: `s-f2-${mode}`,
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
          if (req.executable === "python3") {
            usageCall += 1;
            if (usageCall === 1) {
              if (mode === "fail") return processResult(1, "", "collector unavailable");
              const model = mode === "omit-usd" ? "unpriced-model" : "claude-opus-5-5";
              return processResult(
                0,
                JSON.stringify({
                  files: [
                    JSON.stringify({
                      type: "assistant",
                      timestamp: new Date(1796159950000).toISOString(),
                      message: {
                        id: "m1",
                        model,
                        usage: { input_tokens: 10_000, output_tokens: 2_000 },
                      },
                    }),
                  ],
                }),
              );
            }
            return processResult(1, "", "collector unavailable");
          }
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "show") {
            return processResult(
              0,
              JSON.stringify({
                thread: {
                  id: `thread-f2-${mode}`,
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
            return processResult(0, JSON.stringify(logEvents));
          }
          return processResult(0, "{}");
        },
      });

      const options = {};
      const pass1 = bbRunner.poll({ ref: `thread-f2-${mode}`, options }, makePowers());
      mergeHolder(pass1.holder);

      showUpdatedAt = 1796160005000;
      logEvents = [
        {
          id: "e3",
          seq: 25,
          type: "thread/contextWindowUsage/updated",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160004000,
          scope: { kind: "turn", turnId: "t1" },
          data: {
            contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
          },
        },
      ];
      const pass2 = bbRunner.poll({ ref: `thread-f2-${mode}`, options }, makePowers());
      mergeHolder(pass2.holder);

      showUpdatedAt = 1796160100000;
      logEvents = [
        {
          id: "e4",
          seq: 30,
          type: "turn/started",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160050000,
          scope: { kind: "turn", turnId: "t2" },
          data: {},
        },
        {
          id: "e5",
          seq: 35,
          type: "thread/contextWindowUsage/updated",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160080000,
          scope: { kind: "turn", turnId: "t2" },
          data: {
            contextWindowUsage: { usedTokens: 70000, cost: { amount: 0.6, currency: "USD" } },
          },
        },
        {
          id: "e6",
          seq: 40,
          type: "turn/completed",
          threadId: `thread-f2-${mode}`,
          createdAt: 1796160095000,
          scope: { kind: "turn", turnId: "t2" },
          data: { status: "completed" },
        },
      ];
      const pass3 = bbRunner.poll({ ref: `thread-f2-${mode}`, options }, makePowers());

      if (mode === "has-usd") {
        expect(JSON.parse(pass1.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
          expect.objectContaining({ id: "t1", hasFixedUsd: true }),
        ]);
        expect(pass2.work).toBeUndefined();
      } else {
        expect(JSON.parse(pass1.holder?.["pollRecentTurns"] ?? "[]")).toEqual([
          expect.objectContaining({ id: "t1", hasFixedUsd: false }),
        ]);
        expect(pass2.work).toEqual([
          {
            id: "t1:cost:25",
            startedAt: new Date(1796159900000).toISOString(),
            endedAt: new Date(1796159990000).toISOString(),
            evidence: { readings: { usd: 0.25 }, readingsScope: "turn" },
          },
        ]);
      }
      // t1 reported no turn/usage usd, so its 0.25 snapshot is not proven to close it.
      expect(pass3.work).toEqual([
        {
          id: "t2",
          startedAt: new Date(1796160050000).toISOString(),
          endedAt: new Date(1796160095000).toISOString(),
        },
      ]);
    }
  });

  it("bounds parseBbCompletedTurns cursor and usage before an unfinished turn/started so the next poll preserves startedAt", () => {
    const t1Start = 1796161000000;
    const t1End = 1796161010000;
    const t2Start = 1796161020000;
    const t2End = 1796161050000;

    const splitResult = parseBbCompletedTurns(
      JSON.stringify([
        {
          id: "e1",
          seq: 10,
          type: "turn/started",
          threadId: "thread-f3",
          createdAt: t1Start,
          scope: { kind: "turn", turnId: "t1" },
          data: {},
        },
        {
          id: "e2",
          seq: 20,
          type: "turn/completed",
          threadId: "thread-f3",
          createdAt: t1End,
          scope: { kind: "turn", turnId: "t1" },
          data: { status: "completed" },
        },
        {
          id: "e3",
          seq: 25,
          type: "turn/started",
          threadId: "thread-f3",
          createdAt: t2Start,
          scope: { kind: "turn", turnId: "t2" },
          data: {},
        },
        {
          id: "e4",
          seq: 26,
          type: "thread/contextWindowUsage/updated",
          threadId: "thread-f3",
          createdAt: 1796161025000,
          scope: { kind: "turn", turnId: "t2" },
          data: {
            contextWindowUsage: { usedTokens: 40000, cost: { amount: 0.4, currency: "USD" } },
          },
        },
      ]),
    );
    expect(splitResult.turns).toEqual([
      {
        id: "t1",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
      },
    ]);
    expect(splitResult.lastSeq).toBe(20);
    expect(splitResult.trailingNativeUsdEvents).toBeUndefined();
    expect(splitResult.baseline).toBeUndefined();

    const onlyPending = parseBbCompletedTurns(
      JSON.stringify([
        {
          id: "e3",
          seq: 21,
          type: "turn/started",
          threadId: "thread-f3",
          createdAt: t2Start,
          scope: { kind: "turn", turnId: "t2" },
          data: {},
        },
      ]),
      undefined,
      20,
    );
    expect(onlyPending.turns).toEqual([]);
    expect(onlyPending.lastSeq).toBeUndefined();

    let showUpdatedAt = 1796161011000;
    let seatHolder: Record<string, string> = { runner: "bb", thread: "thread-f3-poll" };
    const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
      if (h === undefined) return;
      for (const [k, v] of Object.entries(h)) {
        if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
      }
    };
    const allEvents: { seq: number; [k: string]: unknown }[] = [
      {
        id: "e0",
        seq: 1,
        type: "thread/identity",
        threadId: "thread-f3-poll",
        data: { providerThreadId: "s-f3" },
      },
      {
        id: "e0b",
        seq: 2,
        type: "provider.env-resolved",
        threadId: "thread-f3-poll",
        data: { env: { CLAUDE_CONFIG_DIR: "/srv/c" } },
      },
      {
        id: "e1",
        seq: 10,
        type: "turn/started",
        threadId: "thread-f3-poll",
        createdAt: t1Start,
        scope: { kind: "turn", turnId: "t1" },
        data: {},
      },
      {
        id: "e1b",
        seq: 15,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-f3-poll",
        createdAt: t1Start + 5000,
        scope: { kind: "turn", turnId: "t1" },
        data: {
          contextWindowUsage: { usedTokens: 10000, cost: { amount: 0.1, currency: "USD" } },
        },
      },
      {
        id: "e2",
        seq: 20,
        type: "turn/completed",
        threadId: "thread-f3-poll",
        createdAt: t1End,
        scope: { kind: "turn", turnId: "t1" },
        // t1's turn/usage equals its stream delta, so its snapshot closed it.
        data: { status: "completed", usage: { costUsd: 0.1 } },
      },
      {
        id: "e3",
        seq: 25,
        type: "turn/started",
        threadId: "thread-f3-poll",
        createdAt: t2Start,
        scope: { kind: "turn", turnId: "t2" },
        data: {},
      },
      {
        id: "e4",
        seq: 26,
        type: "thread/contextWindowUsage/updated",
        threadId: "thread-f3-poll",
        createdAt: 1796161025000,
        scope: { kind: "turn", turnId: "t2" },
        data: {
          contextWindowUsage: { usedTokens: 40000, cost: { amount: 0.4, currency: "USD" } },
        },
      },
    ];
    const logCalls: WorldProcessRequest[] = [];
    const usageStdins: string[] = [];
    const makePowers = (): WorldPowers => ({
      read: fakeRead({
        seats: [
          {
            id: "s-f3",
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
        if (req.executable === "python3") {
          usageStdins.push(req.stdin ?? "");
          return processResult(0, JSON.stringify({ files: [] }));
        }
        const [group, sub] = req.args ?? [];
        if (group === "thread" && sub === "show") {
          return processResult(
            0,
            JSON.stringify({
              thread: {
                id: "thread-f3-poll",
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
          const afterRaw = flagArgOf(req.args, "--after-seq");
          const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
          const filtered =
            after !== undefined ? allEvents.filter((ev) => ev.seq > after) : allEvents;
          return processResult(0, JSON.stringify(filtered));
        }
        return processResult(0, "{}");
      },
    });

    const options = {};
    const poll1 = bbRunner.poll({ ref: "thread-f3-poll", options }, makePowers());
    mergeHolder(poll1.holder);
    expect(poll1.work).toEqual([
      {
        id: "t1",
        startedAt: new Date(t1Start).toISOString(),
        endedAt: new Date(t1End).toISOString(),
        evidence: { readings: { usd: 0.1 }, readingsScope: "turn" },
      },
    ]);

    showUpdatedAt = 1796161051000;
    allEvents.push({
      id: "e5",
      seq: 30,
      type: "turn/completed",
      threadId: "thread-f3-poll",
      createdAt: t2End,
      scope: { kind: "turn", turnId: "t2" },
      data: { status: "completed" },
    });
    const poll2 = bbRunner.poll({ ref: "thread-f3-poll", options }, makePowers());
    expect(flagArgOf(logCalls[1]?.args, "--after-seq")).toBe("20");
    expect(poll2.work).toEqual([
      {
        id: "t2",
        startedAt: new Date(t2Start).toISOString(),
        endedAt: new Date(t2End).toISOString(),
        evidence: { readings: { usd: 0.3 }, readingsScope: "turn" },
      },
    ]);
    const claudeStdins = usageStdins
      .map((s): unknown => JSON.parse(s))
      .filter((p) => typeof p === "object" && p !== null && "family" in p && p.family === "claude");
    expect(claudeStdins[1]).toEqual({
      family: "claude",
      providerThreadId: "s-f3",
      transcriptHome: "/srv/c",
    });
  });

  it("matches late scoped native USD events to their originating turn across split polls and preserves unscoped fallback", () => {
    const tAStart = 1796162000000;
    const tAEnd = 1796162010000;
    const tBStart = 1796162020000;
    const tBEnd = 1796162030000;
    const tLateAt = 1796162040000;
    const tOldAt = 1796162050000;
    const tUnscopedAt = 1796162060000;
    const tCStart = 1796162070000;
    const tCEnd = 1796162080000;

    const runScenario = (mode: "b-has-adapter-usd" | "b-no-adapter-usd" | "a-has-adapter-usd") => {
      const threadId = `thread-f4-${mode}`;
      let showUpdatedAt = 1796162011000;
      let seatHolder: Record<string, string> = { runner: "bb", thread: threadId };
      const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
        if (h === undefined) return;
        for (const [k, v] of Object.entries(h)) {
          if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
        }
      };
      const allEvents: { seq: number; [k: string]: unknown }[] = [
        {
          id: "e1",
          seq: 10,
          type: "turn/started",
          threadId,
          createdAt: tAStart,
          scope: { kind: "turn", turnId: "A" },
          data: {},
        },
        {
          id: "e2",
          seq: 20,
          type: "turn/completed",
          threadId,
          createdAt: tAEnd,
          scope: { kind: "turn", turnId: "A" },
          data: {
            status: "completed",
            usage: mode === "a-has-adapter-usd" ? { costUsd: 0.3 } : { inputTokens: 100 },
          },
        },
      ];
      const makePowers = (): WorldPowers => ({
        read: fakeRead({
          seats: [
            {
              id: `s-f4-${mode}`,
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
                  id: threadId,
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
            const afterRaw = flagArgOf(req.args, "--after-seq");
            const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
            const filtered =
              after !== undefined ? allEvents.filter((ev) => ev.seq > after) : allEvents;
            return processResult(0, JSON.stringify(filtered));
          }
          return processResult(0, "{}");
        },
      });

      const options = {};

      const pass1 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass1.holder);

      showUpdatedAt = 1796162031000;
      allEvents.push(
        {
          id: "e3",
          seq: 30,
          type: "turn/started",
          threadId,
          createdAt: tBStart,
          scope: { kind: "turn", turnId: "B" },
          data: {},
        },
        {
          id: "e4",
          seq: 40,
          type: "turn/completed",
          threadId,
          createdAt: tBEnd,
          scope: { kind: "turn", turnId: "B" },
          data: {
            status: "completed",
            ...(mode === "b-has-adapter-usd" ? { usage: { costUsd: 0.5 } } : {}),
          },
        },
      );
      const pass2 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass2.holder);

      showUpdatedAt = 1796162041000;
      allEvents.push({
        id: "e5",
        seq: 45,
        type: "thread/contextWindowUsage/updated",
        threadId,
        createdAt: tLateAt,
        scope: { kind: "turn", turnId: "A" },
        data: {
          contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
        },
      });
      const pass3 = bbRunner.poll({ ref: threadId, options }, makePowers());
      mergeHolder(pass3.holder);

      return {
        pass1,
        pass2,
        pass3,
        allEvents,
        makePowers,
        options,
        threadId,
        mergeHolder,
        setUpdatedAt: (n: number) => {
          showUpdatedAt = n;
        },
      };
    };

    const withBAdapter = runScenario("b-has-adapter-usd");
    expect(withBAdapter.pass3.work).toEqual([
      {
        id: "A:cost:45",
        startedAt: new Date(tAStart).toISOString(),
        endedAt: new Date(tAEnd).toISOString(),
        evidence: { readings: { usd: 0.25 }, readingsScope: "turn" },
      },
    ]);

    withBAdapter.setUpdatedAt(1796162051000);
    withBAdapter.allEvents.push({
      id: "e6",
      seq: 50,
      type: "thread/contextWindowUsage/updated",
      threadId: withBAdapter.threadId,
      createdAt: tOldAt,
      scope: { kind: "turn", turnId: "turn-evicted" },
      data: {
        contextWindowUsage: { usedTokens: 60000, cost: { amount: 0.35, currency: "USD" } },
      },
    });
    const pass4 = bbRunner.poll(
      { ref: withBAdapter.threadId, options: withBAdapter.options },
      withBAdapter.makePowers(),
    );
    withBAdapter.mergeHolder(pass4.holder);
    // The baseline closed A, not this unknown turn or its predecessor: the delta is not charged.
    expect(pass4.work).toBeUndefined();
    expect(pass4.holder?.["pollLastUsd"]).toBe("0.35");
    expect(pass4.holder?.["pollLastUsdTurn"]).toBe("turn-evicted");

    const withoutBAdapter = runScenario("b-no-adapter-usd");
    expect(withoutBAdapter.pass3.work).toEqual([
      {
        id: "A:cost:45",
        startedAt: new Date(tAStart).toISOString(),
        endedAt: new Date(tAEnd).toISOString(),
        evidence: { readings: { usd: 0.25 }, readingsScope: "turn" },
      },
    ]);
    withoutBAdapter.setUpdatedAt(1796162061000);
    withoutBAdapter.allEvents.push({
      id: "e7",
      seq: 55,
      type: "thread/contextWindowUsage/updated",
      threadId: withoutBAdapter.threadId,
      createdAt: tUnscopedAt,
      scope: { kind: "thread" },
      data: {
        contextWindowUsage: { usedTokens: 65000, cost: { amount: 0.4, currency: "USD" } },
      },
    });
    const passUnscoped = bbRunner.poll(
      { ref: withoutBAdapter.threadId, options: withoutBAdapter.options },
      withoutBAdapter.makePowers(),
    );
    // A reported no turn/usage usd, so 0.25 -> 0.4 is not proven to be B's alone.
    expect(passUnscoped.work).toBeUndefined();

    const withAAdapter = runScenario("a-has-adapter-usd");
    expect(withAAdapter.pass3.work).toBeUndefined();
    withAAdapter.setUpdatedAt(1796162081000);
    withAAdapter.allEvents.push(
      {
        id: "e8",
        seq: 60,
        type: "turn/started",
        threadId: withAAdapter.threadId,
        createdAt: tCStart,
        scope: { kind: "turn", turnId: "C" },
        data: {},
      },
      {
        id: "e9",
        seq: 65,
        type: "thread/contextWindowUsage/updated",
        threadId: withAAdapter.threadId,
        createdAt: 1796162075000,
        scope: { kind: "turn", turnId: "C" },
        data: {
          contextWindowUsage: { usedTokens: 70000, cost: { amount: 0.6, currency: "USD" } },
        },
      },
      {
        id: "e10",
        seq: 70,
        type: "turn/completed",
        threadId: withAAdapter.threadId,
        createdAt: tCEnd,
        scope: { kind: "turn", turnId: "C" },
        data: { status: "completed" },
      },
    );
    const passAfterSkipped = bbRunner.poll(
      { ref: withAAdapter.threadId, options: withAAdapter.options },
      withAAdapter.makePowers(),
    );
    // The baseline closed A, so 0.25 -> 0.6 spans B and C: C records no usd rather than both turns'.
    expect(passAfterSkipped.work).toEqual([
      {
        id: "C",
        startedAt: new Date(tCStart).toISOString(),
        endedAt: new Date(tCEnd).toISOString(),
      },
    ]);
  });

  it("attributes trailing native USD across >32-turn batches before truncating persisted history and guards evicted turns with fixed USD", () => {
    const baseMs = 1796163000000;
    const makeBatchEvents = (threadId: string, count: number, turn1FixedUsd = false) => {
      const events: { seq: number; [k: string]: unknown }[] = [];
      let seq = 1;
      for (let i = 1; i <= count; i++) {
        const startedAt = baseMs + i * 10_000;
        const endedAt = startedAt + 5_000;
        events.push(
          {
            id: `s-${i}`,
            seq: seq++,
            type: "turn/started",
            threadId,
            createdAt: startedAt,
            scope: { kind: "turn", turnId: `turn-${i}` },
            data: {},
          },
          {
            id: `c-${i}`,
            seq: seq++,
            type: "turn/completed",
            threadId,
            createdAt: endedAt,
            scope: { kind: "turn", turnId: `turn-${i}` },
            data: {
              status: "completed",
              ...(i === 1 && turn1FixedUsd ? { usage: { costUsd: 0.5 } } : {}),
            },
          },
        );
      }
      return { events, nextSeq: seq };
    };

    const batchThreadId = "thread-f5-batch-33";
    const batch = makeBatchEvents(batchThreadId, 33, true);
    const lateTurn1At = baseMs + 16_000;
    const lateTurn1Seq = batch.nextSeq;
    batch.events.push({
      id: "late-turn-1",
      seq: lateTurn1Seq,
      type: "thread/contextWindowUsage/updated",
      threadId: batchThreadId,
      createdAt: lateTurn1At,
      scope: { kind: "turn", turnId: "turn-1" },
      data: {
        contextWindowUsage: { usedTokens: 50000, cost: { amount: 0.25, currency: "USD" } },
      },
    });

    const batchPowers: WorldPowers = {
      read: fakeRead({
        seats: [
          {
            id: "s-f5-batch",
            role: "chief-of-staff",
            binding: { kind: "all" },
            labels: {},
            phase: "active",
            holder: { runner: "bb", thread: batchThreadId },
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
                id: batchThreadId,
                status: "idle",
                providerId: "acp-claude",
                archivedAt: null,
                deletedAt: null,
                updatedAt: baseMs + 400_000,
              },
            }),
          );
        }
        if (group === "thread" && sub === "log") {
          return processResult(0, JSON.stringify(batch.events));
        }
        return processResult(0, "{}");
      },
    };

    const batchPoll = bbRunner.poll({ ref: batchThreadId, options: {} }, batchPowers);
    expect(batchPoll.work).toHaveLength(33);
    expect(batchPoll.work?.filter((w) => w.id.startsWith("turn-1:cost:"))).toEqual([]);
    const turn1Usd = (batchPoll.work ?? [])
      .filter((w) => w.id === "turn-1" || w.id.startsWith("turn-1:cost:"))
      .reduce((sum, w) => sum + (w.evidence?.readings?.["usd"] ?? 0), 0);
    expect(turn1Usd).toBe(0.5);
    expect(batchPoll.holder?.["pollLastUsd"]).toBe("0.25");
    const persistedTurns: unknown = JSON.parse(batchPoll.holder?.["pollRecentTurns"] ?? "[]");
    expect(Array.isArray(persistedTurns)).toBe(true);
    expect(persistedTurns).toHaveLength(32);
    expect(persistedTurns).not.toContainEqual(expect.objectContaining({ id: "turn-1" }));
    expect(persistedTurns).toContainEqual(expect.objectContaining({ id: "turn-2" }));
    expect(persistedTurns).toContainEqual(expect.objectContaining({ id: "turn-33" }));

    for (const withFixedUsd of [true, false] as const) {
      const threadId = withFixedUsd ? "thread-f5-evicted-cmd" : "thread-f5-evicted-nocmd";
      const seeded = makeBatchEvents(threadId, 33, withFixedUsd);
      let showUpdatedAt = baseMs + 500_000;
      let seatHolder: Record<string, string> = { runner: "bb", thread: threadId };
      const mergeHolder = (h?: Readonly<Record<string, string | undefined>>) => {
        if (h === undefined) return;
        for (const [k, v] of Object.entries(h)) {
          if (v !== undefined) seatHolder = { ...seatHolder, [k]: v };
        }
      };
      const makePowers = (): WorldPowers => ({
        read: fakeRead({
          seats: [
            {
              id: `s-${threadId}`,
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
                  id: threadId,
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
            const afterRaw = flagArgOf(req.args, "--after-seq");
            const after = afterRaw !== undefined ? Number(afterRaw) : undefined;
            const filtered =
              after !== undefined ? seeded.events.filter((ev) => ev.seq > after) : seeded.events;
            return processResult(0, JSON.stringify(filtered));
          }
          return processResult(0, "{}");
        },
      });

      const pass1 = bbRunner.poll({ ref: threadId, options: {} }, makePowers());
      mergeHolder(pass1.holder);

      const evictedLateAt = baseMs + 600_000;
      const evictedLateSeq = seeded.nextSeq;
      showUpdatedAt = evictedLateAt + 1_000;
      seeded.events.push({
        id: "late-evicted-turn-1",
        seq: evictedLateSeq,
        type: "thread/contextWindowUsage/updated",
        threadId,
        createdAt: evictedLateAt,
        scope: { kind: "turn", turnId: "turn-1" },
        data: {
          contextWindowUsage: { usedTokens: 60000, cost: { amount: 0.25, currency: "USD" } },
        },
      });
      const pass2 = bbRunner.poll({ ref: threadId, options: {} }, makePowers());
      mergeHolder(pass2.holder);

      // The evicted turn's predecessor is unknown, so a 33-turn snapshot is never charged to it.
      expect(pass2.work).toBeUndefined();
      expect(pass2.holder?.["pollLastUsd"]).toBe("0.25");
    }
  });
});
