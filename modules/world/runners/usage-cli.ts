import { readFileSync } from "node:fs";
import type { UsageCommandInput, UsageTurnWindow } from "./bb-usage.ts";
import { collectTranscriptUsage } from "./usage-transcripts.ts";

type Rec = Readonly<Record<string, unknown>>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const optStr = (o: Rec, k: string): string | undefined => {
  const v = o[k];
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
};

function parseTurnWindows(raw: unknown): readonly UsageTurnWindow[] {
  if (!Array.isArray(raw)) return [];
  const turns: UsageTurnWindow[] = [];
  for (const item of raw) {
    if (!isRec(item)) continue;
    const id = optStr(item, "id");
    const startedAt = optStr(item, "startedAt");
    const endedAt = optStr(item, "endedAt");
    if (id !== undefined && startedAt !== undefined && endedAt !== undefined) {
      turns.push({ id, startedAt, endedAt });
    }
  }
  return turns;
}

function parseUsageInput(raw: string): UsageCommandInput | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRec(parsed)) return undefined;
  const thread = optStr(parsed, "thread");
  if (thread === undefined || !Array.isArray(parsed["turns"])) return undefined;
  const turns = parseTurnWindows(parsed["turns"]);
  const contextTurns = parseTurnWindows(parsed["contextTurns"]);
  const providerId = optStr(parsed, "providerId");
  const providerThreadId = optStr(parsed, "providerThreadId");
  return {
    thread,
    ...(providerId !== undefined ? { providerId } : {}),
    ...(providerThreadId !== undefined ? { providerThreadId } : {}),
    turns,
    ...(contextTurns.length > 0 ? { contextTurns } : {}),
  };
}

function main(): void {
  let raw = "";
  try {
    raw = readFileSync(0, "utf8");
  } catch {
    process.stdout.write("{}\n");
    return;
  }
  const input = parseUsageInput(raw);
  if (input === undefined) {
    process.stdout.write("{}\n");
    return;
  }
  try {
    const output = collectTranscriptUsage(input);
    process.stdout.write(`${JSON.stringify(output)}\n`);
  } catch {
    process.stdout.write("{}\n");
  }
}

main();
