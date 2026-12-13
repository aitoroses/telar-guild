import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  fakeFiles,
  fakeRead,
  type RunnerReport,
  type WorldPowers,
  type WorldProcessRequest,
  type WorldProcessResult,
} from "telar/spec";
import {
  collectSeatTranscriptUsage,
  parseBbCompletedTurns,
  parseBbShow,
  type TranscriptUsageEntry,
  type UsageTokens,
  buildHolder,
  collectBbWork,
  cursorHolderFields,
  holderOverlayFrom,
  readPollCursor,
} from "../index.ts";

export const jsonl = (...items: readonly unknown[]): string =>
  items.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("\n");

export const ts = (hms: string): string => `2026-12-02T${hms}Z`;

export const turn = (
  id: string,
  s: string,
  e: string,
): { readonly id: string; readonly startedAt: string; readonly endedAt: string } => ({
  id,
  startedAt: ts(s),
  endedAt: ts(e),
});

export const tok = (i: number, o: number, r = 0, w5 = 0, w1 = 0): UsageTokens => ({
  input: i,
  output: o,
  cacheRead: r,
  cacheWrite5m: w5,
  cacheWrite1h: w1,
});

export const claudeMsg = (
  hms: string,
  id: string,
  model: string,
  usage: Record<string, unknown>,
): Readonly<Record<string, unknown>> => ({
  type: "assistant",
  timestamp: ts(hms),
  message: { id, model, usage },
});

export const codexCount = (
  hms: string,
  info: Record<string, unknown> | null,
): Readonly<Record<string, unknown>> => ({
  type: "event_msg",
  timestamp: ts(hms),
  payload: { type: "token_count", info },
});

export const cu = (
  input_tokens: number,
  output_tokens: number,
  cached_input_tokens = 0,
): Readonly<Record<string, number>> => ({
  input_tokens,
  cached_input_tokens,
  output_tokens,
});

export const mkEntry = (hms: string, model: string, t: UsageTokens): TranscriptUsageEntry => ({
  timestampMs: Date.parse(ts(hms)),
  model,
  tokens: {
    input: t.input,
    output: t.output,
    cacheRead: t.cacheRead ?? 0,
    cacheWrite5m: t.cacheWrite5m ?? 0,
    cacheWrite1h: t.cacheWrite1h ?? 0,
  },
});

export const writeJsonl = (file: string, ...items: readonly unknown[]): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonl(...items));
};

export const linkFile = (target: string, dest: string): void => {
  mkdirSync(dirname(dest), { recursive: true });
  symlinkSync(target, dest);
};

export const procRes = (r: Partial<WorldProcessResult> = {}): WorldProcessResult => ({
  exitCode: 0,
  stdout: "",
  stderr: "",
  startedAt: ts("10:00:00"),
  endedAt: ts("10:00:00"),
  ...r,
});

export const runRealProcess = (req: WorldProcessRequest): WorldProcessResult => {
  const res = spawnSync(req.executable, [...(req.args ?? [])], {
    input: req.stdin ?? "",
    encoding: "utf8",
  });
  return procRes({ exitCode: res.status ?? 1, stdout: res.stdout ?? "", stderr: res.stderr ?? "" });
};

export function withTempBox<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "guild-transcript-collect-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const mkShowReply = (thread: Record<string, unknown>, envPath?: string | null): string =>
  JSON.stringify({
    thread: { id: "thr_1", providerId: "acp-gpt6", updatedAt: 1_796_042_070_939, ...thread },
    ...(envPath !== undefined ? { environment: { id: "env_1", path: envPath } } : {}),
  });

export const showReply = (
  t: Record<string, unknown>,
  p?: string | null,
): ReturnType<typeof parseBbShow> => parseBbShow(mkShowReply(t, p), "fb");

export const collectReal = (
  providerId: string,
  providerThreadId: string,
  transcriptHome?: string,
  workspacePath?: string,
  transcriptHomes?: Readonly<Partial<Record<"claude" | "codex" | "antigravity", string>>>,
): ReturnType<typeof collectSeatTranscriptUsage> =>
  collectSeatTranscriptUsage(
    {
      providerId,
      providerThreadId,
      turns: [turn("t1", "10:00:00", "10:00:10")],
      transcriptHome,
      transcriptHomes,
      workspacePath,
    },
    { process: runRealProcess },
  );

export type BbLogEventFixture = {
  readonly seq: number;
  readonly type: string;
  readonly scope?: { readonly turnId: string };
  readonly createdAt?: string;
  readonly data?: Record<string, unknown>;
};

export const logEv = (
  seq: number,
  type: string,
  data?: Record<string, unknown>,
  turnId?: string,
  hms?: string,
): BbLogEventFixture => ({
  seq,
  type,
  ...(turnId !== undefined ? { scope: { turnId } } : {}),
  ...(hms !== undefined ? { createdAt: ts(hms) } : {}),
  ...(data !== undefined ? { data } : {}),
});

export const rd = (
  i: number,
  o: number,
  cr?: number,
  cw?: number,
  usd?: number,
): Readonly<Record<string, number>> => ({
  "tokens.input": i,
  "tokens.output": o,
  ...(cr !== undefined ? { "tokens.cacheRead": cr } : {}),
  ...(cw !== undefined ? { "tokens.cacheWrite": cw } : {}),
  ...(usd !== undefined ? { usd } : {}),
});

export const pLog = (
  events: unknown,
  afterSeq?: number,
): ReturnType<typeof parseBbCompletedTurns> =>
  parseBbCompletedTurns(JSON.stringify(events), undefined, afterSeq);

export const codexMeta = (id?: string): Readonly<Record<string, unknown>> => ({
  type: "session_meta",
  timestamp: ts("10:00:00"),
  payload: { model: "gpt-6.2-sol", ...(id !== undefined ? { id } : {}) },
});

export const agyEv = (
  input_tokens: number,
  output_tokens: number,
  cache_read_tokens?: number,
): Readonly<Record<string, unknown>> => ({
  type: "PLANNER_RESPONSE",
  created_at: ts("10:00:05"),
  model: "gemini-4-neon-high",
  input_tokens,
  output_tokens,
  ...(cache_read_tokens !== undefined ? { cache_read_tokens } : {}),
});

export interface PollHarness {
  readonly pyCount: () => number;
  readonly poll: (updatedAt: number, events: readonly { readonly seq: number }[]) => RunnerReport;
}

/**
 * Polls one idle bb thread's log for usage, carrying the poll cursor between polls in the seat's
 * holder fields.
 */
export function makePollHarness(
  threadId: string,
  providerId: string,
  workspacePath?: string,
  initialHolder?: Readonly<Record<string, string>>,
): PollHarness {
  let holder: Record<string, string> = {
    runner: "bb",
    thread: threadId,
    ...initialHolder,
  };
  let pyCalls = 0;
  return {
    pyCount: () => pyCalls,
    poll: (updatedAt: number, events: readonly { readonly seq: number }[]): RunnerReport => {
      const powers: WorldPowers = {
        read: fakeRead(),
        roots: {},
        files: fakeFiles(),
        network: () => {
          throw new Error("no network");
        },
        process(req): WorldProcessResult {
          if (req.executable === "python3") return ((pyCalls += 1), runRealProcess(req));
          const [group, sub] = req.args ?? [];
          if (group === "thread" && sub === "log") {
            const idx = req.args?.indexOf("--after-seq") ?? -1;
            const after = idx >= 0 ? Number(req.args?.[idx + 1]) : undefined;
            const filtered = after !== undefined ? events.filter((e) => e.seq > after) : events;
            return procRes({ stdout: JSON.stringify({ events: filtered }) });
          }
          return procRes({ stdout: "{}" });
        },
      };
      const shown = parseBbShow(
        mkShowReply({ id: threadId, status: "idle", providerId, updatedAt }, workspacePath),
        threadId,
      );
      const collected = collectBbWork(
        shown,
        {},
        powers,
        readPollCursor(threadId, holder),
        holderOverlayFrom(holder),
      );
      const cursorFields =
        collected.cursor !== undefined
          ? cursorHolderFields(shown.id, collected.cursor, false)
          : undefined;
      const rep: RunnerReport = {
        ref: shown.id,
        state: shown.state,
        holder: buildHolder(shown.id, {}, shown.providerId, collected.overlay, cursorFields),
        ...(collected.work !== undefined && collected.work.length > 0
          ? { work: collected.work }
          : {}),
      };
      for (const [k, v] of Object.entries(rep.holder ?? {}))
        if (v !== undefined) holder = { ...holder, [k]: v };
      return rep;
    },
  };
}

export const cOpus = (
  hms: string,
  id: string,
  input_tokens = 10_000,
  output_tokens = 2_000,
): Readonly<Record<string, unknown>> =>
  claudeMsg(hms, id, "claude-opus-5-5", { input_tokens, output_tokens });

export const ctxCost = (seq: number, tid: string, hms: string, amount: number): BbLogEventFixture =>
  logEv(
    seq,
    "thread/contextWindowUsage/updated",
    { contextWindowUsage: { cost: { amount, currency: "USD" } } },
    tid,
    hms,
  );

export const idHdr = (
  providerThreadId: string,
  env: Record<string, string>,
): readonly BbLogEventFixture[] => [
  logEv(1, "thread/identity", { providerThreadId }),
  logEv(2, "provider.env-resolved", { env }),
];

export const pollOne = (
  h: PollHarness,
  providerThreadId: string,
  env: Record<string, string>,
  tid: string,
): RunnerReport =>
  h.poll(100, [
    ...idHdr(providerThreadId, env),
    logEv(3, "turn/started", undefined, tid, "10:00:00"),
    logEv(4, "turn/completed", undefined, tid, "10:00:10"),
  ]);
