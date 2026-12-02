import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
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
const CLAUDE_PROVIDER_RE = /(?:^|[-_/.])(?:claude|anthropic)(?:$|[-_/.0-9])/;
const CODEX_PROVIDER_RE = /(?:^|[-_/.])(?:codex|openai|gpt\d*|o[34])(?:$|[-_/.0-9])/;
const ANTIGRAVITY_PROVIDER_RE = /(?:^|[-_/.])(?:antigravity|gemini)(?:$|[-_/.0-9])/;
const ALL_PROVIDERS: readonly TranscriptProvider[] = ["claude", "codex", "antigravity"];

export function isSafeProviderThreadId(id: string | undefined): id is string {
  return (
    typeof id === "string" && id.length > 0 && SAFE_THREAD_ID_RE.test(id) && !id.includes("..")
  );
}

export function resolveTranscriptProvider(
  providerId: string | undefined,
): TranscriptProvider | undefined {
  if (providerId === undefined) return undefined;
  const lower = providerId.trim().toLowerCase();
  if (lower.length === 0) return undefined;
  if (lower.includes("claude") || CLAUDE_PROVIDER_RE.test(lower)) return "claude";
  if (lower.includes("codex") || lower.includes("openai") || CODEX_PROVIDER_RE.test(lower)) {
    return "codex";
  }
  if (lower.includes("antigravity") || ANTIGRAVITY_PROVIDER_RE.test(lower)) return "antigravity";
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

interface VerifiedTranscriptTarget {
  readonly canonicalRoot: string;
  readonly canonicalFile: string;
  readonly dev: number;
  readonly ino: number;
}

function canonicalConfiguredRoot(rootPath: string): string | undefined {
  try {
    const real = realpathSync(rootPath);
    return lstatSync(real).isDirectory() ? real : undefined;
  } catch {
    return undefined;
  }
}

function isInsideCanonicalRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = path.relative(canonicalRoot, canonicalTarget);
  return rel.length > 0 && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function verifyContainedSubdir(canonicalRoot: string, subPath: string): string | undefined {
  try {
    const lst = lstatSync(subPath);
    if (lst.isSymbolicLink() || !lst.isDirectory()) return undefined;
    const canonicalSub = realpathSync(subPath);
    return isInsideCanonicalRoot(canonicalRoot, canonicalSub) ? canonicalSub : undefined;
  } catch {
    return undefined;
  }
}

function verifyContainedRegularFile(
  canonicalRoot: string,
  candidatePath: string,
): VerifiedTranscriptTarget | undefined {
  try {
    const lst = lstatSync(candidatePath);
    if (lst.isSymbolicLink() || !lst.isFile()) return undefined;
    const canonicalFile = realpathSync(candidatePath);
    if (!isInsideCanonicalRoot(canonicalRoot, canonicalFile)) return undefined;
    return { canonicalRoot, canonicalFile, dev: lst.dev, ino: lst.ino };
  } catch {
    return undefined;
  }
}

function readVerifiedFile(target: VerifiedTranscriptTarget): string | undefined {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  let fd: number | undefined;
  try {
    fd = openSync(target.canonicalFile, flags);
    const st = fstatSync(fd);
    if (!st.isFile() || st.dev !== target.dev || st.ino !== target.ino) return undefined;
    return readFileSync(fd, "utf8");
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close errors after read
      }
    }
  }
}

function findClaudeTarget(
  claudeDir: string,
  threadId: string,
): VerifiedTranscriptTarget | undefined {
  const canonicalRoot = canonicalConfiguredRoot(claudeDir);
  if (canonicalRoot === undefined) return undefined;
  const projectsDir = verifyContainedSubdir(canonicalRoot, path.join(canonicalRoot, "projects"));
  if (projectsDir === undefined) return undefined;
  let entries;
  try {
    entries = readdirSync(projectsDir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const targetName = `${threadId}.jsonl`;
  for (const entry of entries) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const projDir = verifyContainedSubdir(canonicalRoot, path.join(projectsDir, entry.name));
    if (projDir === undefined) continue;
    const verified = verifyContainedRegularFile(canonicalRoot, path.join(projDir, targetName));
    if (verified !== undefined) return verified;
  }
  return undefined;
}

function walkCodexSessions(
  dir: string,
  canonicalRoot: string,
  exactName: string,
  suffixName: string,
  depth: number,
): VerifiedTranscriptTarget | undefined {
  if (depth > 4) return undefined;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return undefined;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const candidate = path.join(dir, entry.name);
    if (entry.isFile()) {
      if (entry.name === exactName || entry.name.endsWith(suffixName)) {
        const verified = verifyContainedRegularFile(canonicalRoot, candidate);
        if (verified !== undefined) return verified;
      }
    } else if (entry.isDirectory()) {
      const subDir = verifyContainedSubdir(canonicalRoot, candidate);
      if (subDir === undefined) continue;
      const found = walkCodexSessions(subDir, canonicalRoot, exactName, suffixName, depth + 1);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

function findCodexTarget(codexDir: string, threadId: string): VerifiedTranscriptTarget | undefined {
  const canonicalRoot = canonicalConfiguredRoot(codexDir);
  if (canonicalRoot === undefined) return undefined;
  const sessionsDir = verifyContainedSubdir(canonicalRoot, path.join(canonicalRoot, "sessions"));
  if (sessionsDir === undefined) return undefined;
  return walkCodexSessions(
    sessionsDir,
    canonicalRoot,
    `${threadId}.jsonl`,
    `-${threadId}.jsonl`,
    0,
  );
}

function findAntigravityTarget(
  antigravityDirs: readonly string[],
  threadId: string,
): VerifiedTranscriptTarget | undefined {
  for (const dir of antigravityDirs) {
    const canonicalRoot = canonicalConfiguredRoot(dir);
    if (canonicalRoot === undefined) continue;
    const candidates = [
      path.join(canonicalRoot, "brain", threadId, ".system_generated", "logs", "transcript.jsonl"),
      path.join(canonicalRoot, "brain", threadId, "transcript.jsonl"),
      path.join(canonicalRoot, threadId, "transcript.jsonl"),
    ];
    for (const candidate of candidates) {
      const verified = verifyContainedRegularFile(canonicalRoot, candidate);
      if (verified !== undefined) return verified;
    }
  }
  return undefined;
}

function findTargetForProvider(
  provider: TranscriptProvider,
  providerThreadId: string,
  resolved: ResolvedTranscriptRoots,
): VerifiedTranscriptTarget | undefined {
  if (provider === "claude") return findClaudeTarget(resolved.claudeDir, providerThreadId);
  if (provider === "codex") return findCodexTarget(resolved.codexDir, providerThreadId);
  return findAntigravityTarget(resolved.antigravityDirs, providerThreadId);
}

function parseForProvider(
  provider: TranscriptProvider,
  content: string,
  turns: UsageCommandInput["turns"],
  contextTurns?: UsageCommandInput["contextTurns"],
): UsageCommandOutput {
  if (provider === "claude") return parseClaudeTranscript(content, turns, contextTurns);
  if (provider === "codex") return parseCodexTranscript(content, turns, contextTurns);
  return parseAntigravityTranscript(content, turns, contextTurns);
}

export function collectTranscriptUsage(
  input: UsageCommandInput,
  roots?: TranscriptRoots,
  env: NodeJS.ProcessEnv = process.env,
  homeDir?: string,
): UsageCommandOutput {
  if (input.turns.length === 0) return {};
  if (!isSafeProviderThreadId(input.providerThreadId)) return {};
  const resolved = resolveTranscriptRoots(roots, env, homeDir);
  const directProvider = resolveTranscriptProvider(input.providerId);
  const candidates: readonly TranscriptProvider[] =
    directProvider !== undefined ? [directProvider] : ALL_PROVIDERS;

  for (const provider of candidates) {
    const target = findTargetForProvider(provider, input.providerThreadId, resolved);
    if (target === undefined) continue;
    const content = readVerifiedFile(target);
    if (content === undefined) return {};
    return parseForProvider(provider, content, input.turns, input.contextTurns);
  }
  return {};
}
