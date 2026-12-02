import { readdirSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UsageCommandInput, UsageCommandOutput } from "./bb-usage.ts";
import {
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
} from "./usage-parsers.ts";

export type TranscriptProvider = "claude" | "codex" | "antigravity";

export interface TranscriptRoots {
  readonly claudeDir?: string | undefined;
  readonly codexDir?: string | undefined;
  readonly antigravityDir?: string | undefined;
}

export interface ResolvedTranscriptRoots {
  readonly claudeDir: string;
  readonly codexDir: string;
  readonly antigravityDirs: readonly string[];
}

const SAFE_THREAD_ID_RE = /^[A-Za-z0-9._:-]+$/;

export function isSafeProviderThreadId(id: string | undefined): id is string {
  return (
    typeof id === "string" && id.length > 0 && SAFE_THREAD_ID_RE.test(id) && !id.includes("..")
  );
}

export function resolveTranscriptProvider(
  providerId: string | undefined,
): TranscriptProvider | undefined {
  if (providerId === undefined) return undefined;
  const lower = providerId.toLowerCase();
  if (lower.includes("claude")) return "claude";
  if (lower.includes("codex")) return "codex";
  if (lower.includes("antigravity")) return "antigravity";
  return undefined;
}

function nonEmptyEnv(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const val = env[key];
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : undefined;
}

export function resolveTranscriptRoots(
  overrides?: TranscriptRoots,
  env: NodeJS.ProcessEnv = process.env,
  homeDir?: string,
): ResolvedTranscriptRoots {
  const home = homeDir ?? os.homedir();
  const claudeDir =
    overrides?.claudeDir ?? nonEmptyEnv(env, "CLAUDE_CONFIG_DIR") ?? path.join(home, ".claude");
  const codexDir =
    overrides?.codexDir ?? nonEmptyEnv(env, "CODEX_HOME") ?? path.join(home, ".codex");
  const envAntigravity = nonEmptyEnv(env, "ANTIGRAVITY_DIR");
  const antigravityDirs =
    overrides?.antigravityDir !== undefined
      ? [overrides.antigravityDir]
      : envAntigravity !== undefined
        ? [envAntigravity]
        : [
            path.join(home, ".gemini", "antigravity-cli"),
            path.join(home, ".gemini", "antigravity"),
          ];
  return { claudeDir, codexDir, antigravityDirs };
}

function isRegularFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isInsideRoot(root: string, candidate: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function findClaudeTranscript(claudeDir: string, threadId: string): string | undefined {
  const projectsDir = path.join(claudeDir, "projects");
  let entries;
  try {
    entries = readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const targetName = `${threadId}.jsonl`;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(projectsDir, entry.name, targetName);
    if (isInsideRoot(projectsDir, candidate) && isRegularFile(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function walkCodexSessions(
  dir: string,
  root: string,
  exactName: string,
  suffixName: string,
  depth: number,
): string | undefined {
  if (depth > 4) return undefined;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    const candidate = path.join(dir, entry.name);
    if (entry.isFile()) {
      if (
        (entry.name === exactName || entry.name.endsWith(suffixName)) &&
        isInsideRoot(root, candidate)
      ) {
        return candidate;
      }
    } else if (entry.isDirectory()) {
      const found = walkCodexSessions(candidate, root, exactName, suffixName, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function findCodexTranscript(codexDir: string, threadId: string): string | undefined {
  const sessionsDir = path.join(codexDir, "sessions");
  return walkCodexSessions(sessionsDir, sessionsDir, `${threadId}.jsonl`, `-${threadId}.jsonl`, 0);
}

function findAntigravityTranscript(
  antigravityDirs: readonly string[],
  threadId: string,
): string | undefined {
  for (const dir of antigravityDirs) {
    const candidates = [
      path.join(dir, "brain", threadId, ".system_generated", "logs", "transcript.jsonl"),
      path.join(dir, "brain", threadId, "transcript.jsonl"),
      path.join(dir, threadId, "transcript.jsonl"),
    ];
    for (const candidate of candidates) {
      if (isInsideRoot(dir, candidate) && isRegularFile(candidate)) {
        return candidate;
      }
    }
  }
  return undefined;
}

export function findTranscriptFile(
  provider: TranscriptProvider,
  providerThreadId: string,
  roots?: TranscriptRoots,
  env: NodeJS.ProcessEnv = process.env,
  homeDir?: string,
): string | undefined {
  if (!isSafeProviderThreadId(providerThreadId)) return undefined;
  const resolved = resolveTranscriptRoots(roots, env, homeDir);
  if (provider === "claude") {
    return findClaudeTranscript(resolved.claudeDir, providerThreadId);
  }
  if (provider === "codex") {
    return findCodexTranscript(resolved.codexDir, providerThreadId);
  }
  return findAntigravityTranscript(resolved.antigravityDirs, providerThreadId);
}

export function collectTranscriptUsage(
  input: UsageCommandInput,
  roots?: TranscriptRoots,
  env: NodeJS.ProcessEnv = process.env,
  homeDir?: string,
): UsageCommandOutput {
  if (input.turns.length === 0) return {};
  const provider = resolveTranscriptProvider(input.providerId);
  if (provider === undefined) return {};
  if (!isSafeProviderThreadId(input.providerThreadId)) return {};
  const filePath = findTranscriptFile(provider, input.providerThreadId, roots, env, homeDir);
  if (filePath === undefined) return {};

  let content: string;
  try {
    content = readFileSync(filePath, "utf8");
  } catch {
    return {};
  }

  if (provider === "claude") return parseClaudeTranscript(content, input.turns);
  if (provider === "codex") return parseCodexTranscript(content, input.turns);
  return parseAntigravityTranscript(content, input.turns);
}
