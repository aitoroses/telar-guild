/** Self-contained target-seat transcript collector for bb-hosted seats (QuickJS-pure). */

import type { ProcessGrantDecl, WorldPowers, WorldProcessResult } from "telar/spec";
import { isRec } from "./bb-cli.ts";
import {
  attributeTranscriptUsage,
  parseAntigravityTranscript,
  parseClaudeTranscript,
  parseCodexTranscript,
  type AttributedTranscriptUsage,
  type TurnWindowInput,
} from "./bb-transcripts.ts";

export type TranscriptProviderFamily = "claude" | "codex" | "antigravity";
export type TranscriptHomes = Readonly<Partial<Record<TranscriptProviderFamily, string>>>;

export interface SeatTranscriptCollectInput {
  readonly providerId?: string | undefined;
  readonly family?: TranscriptProviderFamily | undefined;
  readonly providerThreadId?: string | undefined;
  readonly workspacePath?: string | undefined;
  readonly transcriptHome?: string | undefined;
  readonly transcriptHomes?: TranscriptHomes | undefined;
  readonly turns: readonly TurnWindowInput[];
}

export function resolveTranscriptHome(
  family: TranscriptProviderFamily,
  transcriptHomes?: TranscriptHomes,
  transcriptHome?: string,
): string | undefined {
  const raw = transcriptHomes !== undefined ? transcriptHomes[family] : transcriptHome;
  return raw !== undefined && raw.trim().length > 0 ? raw : undefined;
}

const PROVIDER_THREAD_ID_RE = /^[A-Za-z0-9._-]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AGY_RE =
  /^(?:antigravity(?:$|[-_])|agy(?:$|-)|acp-(?:antigravity|gemini)|gemini(?:$|-))|antigravity/;
const CLAUDE_RE = /claude|anthropic/;
const CODEX_RE = /^(?:codex(?:$|[-_])|acp-(?:codex|gpt)|gpt-|openai(?:$|-))|codex/;

export function isValidProviderThreadId(id: string | undefined): id is string {
  return id !== undefined && id !== "." && id !== ".." && PROVIDER_THREAD_ID_RE.test(id);
}

/** Classifies a `bb` provider id (including ACP ids such as `acp-gpt6`) into a transcript family. */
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

/** Embedded Python 3 target-seat JSONL reader executed under `TRANSCRIPT_COLLECTOR_GRANT`. */
export const TRANSCRIPT_COLLECTOR_PY: string = `import json, os, re, sys
MAX_FILE, MAX_TOTAL = 16 * 1024 * 1024, 32 * 1024 * 1024
ID_RE, SLUG_RE = re.compile(r'[A-Za-z0-9._-]+'), re.compile(r'[^A-Za-z0-9-]')
CODEX_RE = re.compile(r'rollout-[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}-[0-9]{2}-[0-9]{2}-(.+)\\.jsonl')
FAMILIES = {'claude': ('CLAUDE_CONFIG_DIR', '~/.claude', 'projects'), 'codex': ('CODEX_HOME', '~/.codex', 'sessions'), 'antigravity': ('ANTIGRAVITY_HOME', '~/.gemini/antigravity-cli', 'brain')}
def emit(files): sys.stdout.write(json.dumps({'files': files}))
def main():
    try: req = json.loads(sys.stdin.read())
    except Exception: return emit([])
    if not isinstance(req, dict): return emit([])
    family, tid = req.get('family'), req.get('providerThreadId')
    if family not in FAMILIES or not isinstance(tid, str) or tid in ('.', '..') or not ID_RE.fullmatch(tid): return emit([])
    env_key, default_home, subdir = FAMILIES[family]
    raw_home = req.get('transcriptHome')
    if not isinstance(raw_home, str) or not raw_home.strip(): raw_home = os.environ.get(env_key) or default_home
    root = os.path.realpath(os.path.join(os.path.expanduser(raw_home), subdir))
    if not os.path.isdir(root): return emit([])
    def inside(p):
        try:
            r = os.path.realpath(p)
            return r if r != root and os.path.commonpath([root, r]) == root else None
        except (OSError, ValueError): return None
    def codex_name(name):
        m = CODEX_RE.fullmatch(name)
        return name == tid + '.jsonl' or (m is not None and m.group(1) == tid)
    def codex_meta_ok(text):
        for line in text.splitlines():
            if not line.strip(): continue
            try: rec = json.loads(line)
            except Exception: continue
            p = rec.get('payload') if isinstance(rec, dict) and rec.get('type') == 'session_meta' else None
            if isinstance(p, dict) and any(isinstance(p.get(k), str) and p[k].strip() and p[k] != tid for k in ('id', 'session_id')): return False
        return True
    def owns(r):
        p = os.path.relpath(r, root).split(os.sep)
        if family == 'claude': return (len(p) == 2 and p[1] == tid + '.jsonl') or (len(p) == 4 and p[1] == tid and p[2] == 'subagents' and p[3].endswith('.jsonl'))
        if family == 'codex': return codex_name(p[-1])
        return p == [tid, '.system_generated', 'logs', 'transcript.jsonl']
    def admit(p):
        r = inside(p)
        return r if r and r.endswith('.jsonl') and os.path.isfile(r) and owns(r) else None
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
            for slug in dict.fromkeys(SLUG_RE.sub('-', p) for p in paths): collect_claude_dir(os.path.join(root, slug))
        if not found:
            try:
                for name in sorted(os.listdir(root)):
                    child = os.path.join(root, name)
                    child_real = inside(child)
                    if child_real and os.path.isdir(child_real): collect_claude_dir(child)
            except OSError: pass
    elif family == 'codex':
        for dirpath, _dirnames, filenames in os.walk(root, followlinks=False):
            for name in filenames:
                if codex_name(name):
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
        text = raw.decode('utf-8', errors='replace')
        if family == 'codex' and not codex_meta_ok(text): continue
        total += len(raw)
        out.append({'path': path, 'content': text})
    emit(out)
main()`;

export const TRANSCRIPT_COLLECTOR_GRANT: ProcessGrantDecl & {
  readonly executable: "python3";
  readonly args: readonly ["-I", "-c", string];
} = Object.freeze({
  executable: "python3",
  args: Object.freeze(["-I", "-c", TRANSCRIPT_COLLECTOR_PY] as const),
});

function parseCollectorReply(stdout: string): readonly string[] | undefined {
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
  return contents;
}

const ALL_TRANSCRIPT_FAMILIES: readonly TranscriptProviderFamily[] = [
  "claude",
  "codex",
  "antigravity",
];

const DECODERS = {
  claude: parseClaudeTranscript,
  codex: parseCodexTranscript,
  antigravity: parseAntigravityTranscript,
} as const;

function collectForFamily(
  family: TranscriptProviderFamily,
  input: SeatTranscriptCollectInput,
  powers: Pick<WorldPowers, "process">,
):
  | { readonly status: "found"; readonly files: readonly string[] }
  | { readonly status: "empty" }
  | { readonly status: "error" } {
  const resolvedHome = resolveTranscriptHome(family, input.transcriptHomes, input.transcriptHome);
  let out: WorldProcessResult;
  try {
    out = powers.process({
      executable: TRANSCRIPT_COLLECTOR_GRANT.executable,
      args: TRANSCRIPT_COLLECTOR_GRANT.args,
      stdin: JSON.stringify({
        family,
        providerThreadId: input.providerThreadId,
        ...(input.workspacePath !== undefined ? { workspacePath: input.workspacePath } : {}),
        ...(resolvedHome !== undefined ? { transcriptHome: resolvedHome } : {}),
      }),
    });
  } catch {
    return { status: "error" };
  }
  if (out.exitCode !== 0 || out.stdout.trim().length === 0) return { status: "error" };
  const files = parseCollectorReply(out.stdout);
  if (files === undefined) return { status: "error" };
  return files.length > 0 ? { status: "found", files } : { status: "empty" };
}

/** Collects target-seat transcript JSONL via `TRANSCRIPT_COLLECTOR_GRANT`, failing soft (`undefined`). */
export function collectSeatTranscriptUsage(
  input: SeatTranscriptCollectInput,
  powers: Pick<WorldPowers, "process">,
): AttributedTranscriptUsage | undefined {
  const primary = input.family ?? classifyBbProviderFamily(input.providerId);
  if (
    primary === undefined ||
    !isValidProviderThreadId(input.providerThreadId) ||
    input.turns.length === 0
  ) {
    return undefined;
  }
  const first = collectForFamily(primary, input, powers);
  if (first.status === "found") {
    return attributeTranscriptUsage(input.turns, first.files.flatMap(DECODERS[primary]));
  }
  if (
    first.status === "error" ||
    input.family !== undefined ||
    !UUID_RE.test(input.providerThreadId)
  ) {
    return undefined;
  }
  for (const fallback of ALL_TRANSCRIPT_FAMILIES) {
    if (fallback === primary) continue;
    const next = collectForFamily(fallback, input, powers);
    if (next.status === "found") {
      return attributeTranscriptUsage(input.turns, next.files.flatMap(DECODERS[fallback]));
    }
  }
  return undefined;
}
