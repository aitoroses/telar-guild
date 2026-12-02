/**
 * Self-contained target-seat transcript discovery and collection for bb-hosted
 * seats (Claude, Codex, Antigravity). QuickJS-pure: zero `node:` imports.
 */

import type { ProcessGrantDecl, WorldPowers, WorldProcessResult } from "telar/spec";
import { isRec } from "./bb-cli.ts";
import {
  attributeTranscriptUsage,
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
  type AttributedTranscriptUsage,
  type TranscriptUsageEntry,
  type TurnWindowInput,
} from "./bb-transcripts.ts";

export type TranscriptProviderFamily = "claude" | "codex" | "antigravity";

export interface SeatTranscriptCollectInput {
  readonly providerId?: string | undefined;
  readonly family?: TranscriptProviderFamily | undefined;
  readonly providerThreadId?: string | undefined;
  readonly workspacePath?: string | undefined;
  readonly transcriptHome?: string | undefined;
  readonly turns: readonly TurnWindowInput[];
}

const PROVIDER_THREAD_ID_RE = /^[A-Za-z0-9._-]+$/;
const AGY_RE =
  /^(?:antigravity(?:$|[-_])|agy(?:$|-)|acp-(?:antigravity|gemini)|gemini(?:$|-))|antigravity/;
const CLAUDE_RE = /claude|anthropic/;
const CODEX_RE = /^(?:codex(?:$|[-_])|acp-(?:codex|gpt)|gpt-|openai(?:$|-))|codex/;

export function isValidProviderThreadId(id: string | undefined): id is string {
  return id !== undefined && id !== "." && id !== ".." && PROVIDER_THREAD_ID_RE.test(id);
}

/**
 * Classifies a `bb` provider identifier (including ACP variants such as
 * `acp-gpt6`, `acp-antigravity`, `acp-claude`) into a transcript family.
 */
export function classifyBbProviderFamily(
  providerId: string | undefined,
): TranscriptProviderFamily | undefined {
  const id = providerId?.trim().toLowerCase();
  if (id === undefined || id.length === 0) return undefined;
  if (AGY_RE.test(id)) return "antigravity";
  if (CLAUDE_RE.test(id)) return "claude";
  if (CODEX_RE.test(id)) return "codex";
  return undefined;
}

/**
 * Embedded Python 3 reader executed under an exact-args process grant.
 * Reads `{ family, providerThreadId, workspacePath, transcriptHome }` from stdin,
 * discovers only the target seat's `.jsonl` files under the canonical family root,
 * rejects invalid thread ids and symlink escapes, bounds reads, and prints
 * sorted deduplicated `{"files": [{"path": ..., "content": ...}]}`.
 */
export const TRANSCRIPT_COLLECTOR_PY: string = `import json, os, re, sys
MAX_FILE, MAX_TOTAL = 16 * 1024 * 1024, 32 * 1024 * 1024
ID_RE, SLUG_RE = re.compile(r'[A-Za-z0-9._-]+'), re.compile(r'[^A-Za-z0-9-]')
FAMILIES = {
    'claude': ('CLAUDE_CONFIG_DIR', '~/.claude', 'projects'),
    'codex': ('CODEX_HOME', '~/.codex', 'sessions'),
    'antigravity': ('ANTIGRAVITY_HOME', '~/.gemini/antigravity-cli', 'brain'),
}
def emit(files): sys.stdout.write(json.dumps({'files': files}))
def main():
    try: req = json.loads(sys.stdin.read())
    except Exception: return emit([])
    if not isinstance(req, dict): return emit([])
    family, tid = req.get('family'), req.get('providerThreadId')
    if family not in FAMILIES or not isinstance(tid, str) or tid in ('.', '..') or not ID_RE.fullmatch(tid):
        return emit([])
    env_key, default_home, subdir = FAMILIES[family]
    raw_home = req.get('transcriptHome')
    if not isinstance(raw_home, str) or not raw_home.strip():
        raw_home = os.environ.get(env_key) or default_home
    root = os.path.realpath(os.path.join(os.path.expanduser(raw_home), subdir))
    if not os.path.isdir(root): return emit([])
    def inside(p):
        try:
            r = os.path.realpath(p)
            return r if r != root and os.path.commonpath([root, r]) == root else None
        except (OSError, ValueError): return None
    def admit(p):
        r = inside(p)
        return r if r and r.endswith('.jsonl') and os.path.isfile(r) else None
    found = set()
    def collect_claude_dir(proj_dir):
        m = admit(os.path.join(proj_dir, tid + '.jsonl'))
        if m: found.add(m)
        sub_dir = os.path.join(proj_dir, tid, 'subagents')
        sub_real = inside(sub_dir)
        if sub_real and os.path.isdir(sub_real):
            try:
                for name in sorted(os.listdir(sub_real)):
                    if name.endswith('.jsonl'):
                        f = admit(os.path.join(sub_dir, name))
                        if f: found.add(f)
            except OSError: pass
    if family == 'claude':
        ws = req.get('workspacePath')
        if isinstance(ws, str) and ws.strip():
            paths = [ws]
            s = ws.rstrip('/')
            if s and s != ws: paths.append(s)
            try:
                rp = os.path.realpath(ws)
                if rp and rp not in paths: paths.append(rp)
            except OSError: pass
            for slug in dict.fromkeys(SLUG_RE.sub('-', p) for p in paths):
                collect_claude_dir(os.path.join(root, slug))
        if not found:
            try:
                for name in sorted(os.listdir(root)):
                    child = os.path.join(root, name)
                    child_real = inside(child)
                    if child_real and os.path.isdir(child_real): collect_claude_dir(child)
            except OSError: pass
    elif family == 'codex':
        exact, suffix = tid + '.jsonl', '-' + tid + '.jsonl'
        for dirpath, _dirnames, filenames in os.walk(root, followlinks=False):
            for name in filenames:
                if name == exact or name.endswith(suffix):
                    f = admit(os.path.join(dirpath, name))
                    if f: found.add(f)
    elif family == 'antigravity':
        f = admit(os.path.join(root, tid, '.system_generated', 'logs', 'transcript.jsonl'))
        if f: found.add(f)
    out, total = [], 0
    for path in sorted(found):
        rem = MAX_TOTAL - total
        if rem <= 0: break
        try:
            with open(path, 'rb') as fh: raw = fh.read(min(MAX_FILE, rem))
        except OSError: continue
        total += len(raw)
        out.append({'path': path, 'content': raw.decode('utf-8', errors='replace')})
    emit(out)
main()`;

export const TRANSCRIPT_COLLECTOR_GRANT: ProcessGrantDecl & {
  readonly executable: "python3";
  readonly args: readonly ["-c", string];
} = Object.freeze({
  executable: "python3",
  args: Object.freeze(["-c", TRANSCRIPT_COLLECTOR_PY] as const),
});

function parseCollectorFiles(stdout: string): readonly string[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!isRec(parsed) || !Array.isArray(parsed["files"])) return undefined;
  const contents: string[] = [];
  for (const item of parsed["files"]) {
    const text =
      typeof item === "string"
        ? item
        : isRec(item) && typeof item["content"] === "string"
          ? item["content"]
          : "";
    if (text.length > 0) contents.push(text);
  }
  return contents.length > 0 ? contents : undefined;
}

function decodeFamilyTranscript(
  family: TranscriptProviderFamily,
  jsonl: string,
): readonly TranscriptUsageEntry[] {
  if (family === "claude") return parseClaudeTranscript(jsonl);
  if (family === "codex") return parseCodexTranscript(jsonl);
  return parseAntigravityTranscript(jsonl);
}

/**
 * Collects target-seat transcript JSONL via `TRANSCRIPT_COLLECTOR_GRANT`,
 * decodes with `bb-transcripts.ts`, and attributes usage to completed turns.
 * Fails soft (`undefined`) on unknown family, invalid thread id, process error,
 * malformed JSON, or empty transcript files.
 */
export function collectSeatTranscriptUsage(
  input: SeatTranscriptCollectInput,
  powers: Pick<WorldPowers, "process">,
): AttributedTranscriptUsage | undefined {
  const family = input.family ?? classifyBbProviderFamily(input.providerId);
  if (
    family === undefined ||
    !isValidProviderThreadId(input.providerThreadId) ||
    input.turns.length === 0
  ) {
    return undefined;
  }
  let out: WorldProcessResult;
  try {
    out = powers.process({
      executable: TRANSCRIPT_COLLECTOR_GRANT.executable,
      args: TRANSCRIPT_COLLECTOR_GRANT.args,
      stdin: JSON.stringify({
        family,
        providerThreadId: input.providerThreadId,
        ...(input.workspacePath !== undefined ? { workspacePath: input.workspacePath } : {}),
        ...(input.transcriptHome !== undefined ? { transcriptHome: input.transcriptHome } : {}),
      }),
    });
  } catch {
    return undefined;
  }
  if (out.exitCode !== 0 || out.stdout.trim().length === 0) return undefined;
  const files = parseCollectorFiles(out.stdout);
  if (files === undefined) return undefined;
  const entries: TranscriptUsageEntry[] = [];
  for (const content of files) entries.push(...decodeFamilyTranscript(family, content));
  return attributeTranscriptUsage(input.turns, entries);
}
