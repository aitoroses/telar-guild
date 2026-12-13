import * as Schema from "effect/Schema";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const FAKE_ACP_RUNTIME = "guild/runtime/acp/1";

// An ACP agent that logs each session and prompt as one JSON line and ends every turn. Given an
// `answer`, it pays `answerCase` with it through `telar answer` on its first prompt. On
// `limitedAccount` it answers every prompt with a JSON-RPC 429, which the runtime classifies `limited`.
const FAKE_ACP = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const seat = process.env.TELAR_SEAT ?? "";
const log = (entry) => appendFileSync(cfg.log, JSON.stringify({ seat, cwd: process.cwd(), account: process.env.TELAR_ACCOUNT, ...entry }) + "\\n");
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
for await (const line of createInterface({ input: process.stdin })) {
  if (line.trim() === "") continue;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (msg.method === "session/new" || msg.method === "session/load") {
    const session = msg.params?.sessionId ?? "sess-" + seat.replace(/[^A-Za-z0-9]+/g, "-");
    log({ event: msg.method, session });
    send({ id: msg.id, result: { sessionId: session, models: { currentModelId: "model-a" } } });
  } else if (msg.method === "session/prompt") {
    const text = msg.params.prompt.map((block) => block.text ?? "").join("");
    log({ event: "prompt", session: msg.params.sessionId, text });
    if (cfg.limitedAccount !== undefined && process.env.TELAR_ACCOUNT === cfg.limitedAccount) {
      send({ id: msg.id, error: { code: 429, message: "usage limit" } });
      continue;
    }
    if (cfg.answer !== undefined && !existsSync(cfg.answerFile)) {
      writeFileSync(cfg.answerFile, JSON.stringify(cfg.answer));
      execFileSync(process.env.TELAR_BIN, ["answer", cfg.answerCase, cfg.answerFile]);
    }
    send({ id: msg.id, result: { stopReason: "end_turn", usage: { inputTokens: 1000, outputTokens: 200 } } });
  }
}
`;

export interface FakeAcpAnswer {
  readonly answerCase: string;
  readonly answer: object;
  readonly limitedAccount?: string;
}

export interface FakeAcp {
  readonly executable: string;
  readonly cfgFile: string;
  readonly log: string;
  readonly profile: (account?: string) => {
    readonly runtime: typeof FAKE_ACP_RUNTIME;
    readonly account: string;
    readonly cfg: {
      readonly executable: string;
      readonly args: readonly [string];
      readonly pricing: Readonly<
        Record<string, { readonly input: number; readonly output: number }>
      >;
    };
  };
}

/** Writes a fake ACP agent into `binDir`, logging to `log`, and returns its profile. */
export function writeFakeAcp(
  binDir: string,
  log: string,
  answer?: FakeAcpAnswer,
  name = "fake-acp",
  inputUsdPerMillion = 3,
): FakeAcp {
  const executable = path.join(binDir, name);
  writeFileSync(executable, `#!${process.execPath}\n${FAKE_ACP}`);
  chmodSync(executable, 0o755);
  const cfgFile = path.join(binDir, `${name}.json`);
  writeFileSync(
    cfgFile,
    JSON.stringify({
      log,
      ...(answer !== undefined
        ? { ...answer, answerFile: path.join(binDir, `${name}-answer.json`) }
        : {}),
    }),
  );
  return {
    executable,
    cfgFile,
    log,
    profile: (account = "acct-fake") => ({
      runtime: FAKE_ACP_RUNTIME,
      account,
      cfg: {
        executable,
        args: [cfgFile],
        pricing: { "model-a": { input: inputUsdPerMillion, output: 15 } },
      },
    }),
  };
}

export interface AcpEvent {
  readonly event: "session/new" | "session/load" | "prompt";
  readonly seat: string;
  readonly session: string;
  readonly cwd: string;
  readonly account?: string | undefined;
  readonly text?: string | undefined;
}

const AcpEventSchema: Schema.Codec<AcpEvent, string> = Schema.fromJsonString(
  Schema.Struct({
    event: Schema.Literals(["session/new", "session/load", "prompt"]),
    seat: Schema.String,
    session: Schema.String,
    cwd: Schema.String,
    account: Schema.optional(Schema.String),
    text: Schema.optional(Schema.String),
  }),
);

export function acpEvents(logSlice: string): readonly AcpEvent[] {
  return logSlice
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => Schema.decodeUnknownSync(AcpEventSchema)(line));
}

export interface AcpPrompt {
  readonly seat: string;
  readonly session: string;
  readonly prompt: string;
}

/** The prompts in a slice of the fake ACP log, each with the seat (`<installation>/<seat>`) it went to. */
export function acpPrompts(logSlice: string): readonly AcpPrompt[] {
  return acpEvents(logSlice)
    .filter((event) => event.event === "prompt")
    .map(({ seat, session, text }) => ({ seat, session, prompt: text ?? "" }));
}

/** The seats (`<installation>/<seat>`) that opened a new ACP session in a slice of the log. */
export function acpSessionSeats(logSlice: string): readonly string[] {
  return acpEvents(logSlice)
    .filter((event) => event.event === "session/new")
    .map((event) => event.seat);
}

export function readLog(file: string): string {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
