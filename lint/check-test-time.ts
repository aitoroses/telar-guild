import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type TestTimeKind = "real-time-wait" | "elapsed-time-assertion";
export type TestTimeRule =
  | "set-timeout"
  | "set-interval"
  | "timers-promises"
  | "atomics-wait"
  | "effect-sleep"
  | "embedded-timer"
  | "shell-sleep"
  | "performance-now"
  | "process-hrtime"
  | "date-elapsed"
  | "expect-elapsed";
export interface TestTimeBaselineEntry {
  readonly file: string;
  readonly scope: string;
  readonly kind: TestTimeKind;
  readonly rule: TestTimeRule;
  readonly snippet: string;
  readonly count: number;
}
export interface TestTimeScanHit extends Omit<TestTimeBaselineEntry, "count"> {
  readonly line: number;
  readonly scopeStartLine: number;
  readonly scopeEndLine: number;
  readonly helper: string;
}
export interface TestTimeFinding {
  readonly file: string;
  readonly line?: number;
  readonly scope?: string;
  readonly kind?: TestTimeKind;
  readonly rule?: TestTimeRule;
  readonly message: string;
}
export interface CheckTestTimeOptions {
  readonly rootDir?: string;
  readonly baselinePath?: string;
  readonly baseline?: unknown;
  readonly base?: string;
}

interface Token {
  readonly kind: "ident" | "string" | "template" | "number" | "punct" | "regex";
  readonly text: string;
  readonly line: number;
  readonly endLine: number;
  readonly exprs?: readonly (readonly Token[])[];
}
type ScopeSpan = readonly [name: string, start: number, end: number];
type DiffHunk = readonly [start: number, count: number];
type Binding = "clock" | "date" | "elapsed" | "other" | "t-out" | "t-int" | "t-ns";
type EmitFn = (line: number, kind: TestTimeKind, rule: TestTimeRule) => void;
type ScanCtx = readonly [
  (line: number) => ScopeSpan,
  Map<string, Array<readonly [number, number]>>,
];

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_BASELINE = "lint/test-time-baseline.json";
const W = (s: string): ReadonlySet<string> => new Set(s.split(" "));
const RULES = W(
  "set-timeout set-interval timers-promises atomics-wait effect-sleep embedded-timer shell-sleep performance-now process-hrtime date-elapsed expect-elapsed",
);
const ENTRY_KEYS = ["file", "scope", "kind", "rule", "snippet"] as const;
const ENTRY_ALL = W("file scope kind rule snippet count");
const CALL_RULES: readonly (readonly [readonly string[], TestTimeKind, TestTimeRule])[] = [
  [["Atomics", "wait"], "real-time-wait", "atomics-wait"],
  [["Atomics", "waitAsync"], "real-time-wait", "atomics-wait"],
  [["Effect", "sleep"], "real-time-wait", "effect-sleep"],
  [["Clock", "sleep"], "real-time-wait", "effect-sleep"],
  [["performance", "now"], "elapsed-time-assertion", "performance-now"],
  [["process", "hrtime"], "elapsed-time-assertion", "process-hrtime"],
  [["process", "hrtime", "bigint"], "elapsed-time-assertion", "process-hrtime"],
];
const FAKE_DRIVERS =
  /^(?:advanceTimersByTime|advanceTimersToNextTimer|runAllTimers|runOnlyPendingTimers)(?:Async)?$/;
const UNCOND_BAD = W("&& || ?? ? : => ( [ , =");
const CMP_STOP = W(", ; ? : && || ?? = == != === !== =>");
const CMP_KW = /^(?:return|throw|if|while|const|let|var|case)$/;
const GLOBALS = /^(?:globalThis|window|global|self)$/;
const MATCHERS = /^toBe(?:LessThan|GreaterThan)(?:OrEqual)?$|^toBeCloseTo$/;
const CTRL_KW = /^(?:if|for|while|switch|catch|with)$/;
const PARAM_MOD = /^(?:readonly|public|private|protected|override)$/;
const CALL_SC = /^(?:describe|suite|it|test|(?:before|after)(?:Each|All))$/;
const SH_PRE = /^(?:if|then|elif|else|do|while|until|!|exec|command|builtin|time|nohup)$/;
const RE_KW = /^(?:return|throw|case|in|instanceof|of|typeof|void|delete|await|yield|new|else|do)$/;
const RE_PUNCT = W(
  "( [ { , ; : ? = += -= *= /= %= **= &= |= ^= &&= ||= ??= <<= >>= >>>= ! ~ + - * / % ** & | ^ && || ?? < > <= >= == != === !== << >> >>> => ...",
);
const STMT_KW =
  /^(?:import|export|const|let|var|function|async|class|interface|type|describe|suite|it|test|beforeEach|afterEach|beforeAll|afterAll|return|if|for|while|switch|try)$/;
const CONT_P = W(". ?. ( [ + - * / % ** && || ?? ? : , = => == != === !== < > <= >= & | ^");
const CONT_K = /^(?:as|satisfies|else|in|of|instanceof)$/;
const PUNCT_RE =
  />>>=|===|!==|>>>|<<=|>>=|\*\*=|&&=|\|\|=|\?\?=|\.\.\.|=>|==|!=|<=|>=|&&|\|\||\?\?|\?\.|\+\+|--|\*\*|<<|>>|[+\-*/%&|^]=|[()[\]{}.,;:?!~+\-*/%&|^<>@=]/y;
const NUM_RE = /(?:[0-9][0-9A-Za-z_.]*|\.[0-9][0-9A-Za-z_]*)/y;
const ID_RE = /[A-Za-z_$][A-Za-z0-9_$]*/y;
const SKIP_RE = /(?:[ \t\r]+|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))+/y;
const STR_RE = /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/y;
const TPL_RE = /(?:[^`\\$]|\\[\s\S]|\$(?!\{))+/y;
const REGEX_RE = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[A-Za-z]*/y;
const SH_SHEBANG =
  /^#!\s*(?:\/usr\/bin\/env\s+(?:-S\s+)?)?(?:\/(?:usr\/)?bin\/)?(?:bash|dash|zsh|ksh|ash|sh)\b/;
const CODE_STR =
  /=>|\bnew\s+Promise\b|\bfunction\b|\bawait\b|\basync\b|\bprocess\.|\b(?:const|let|var|import|export)\b|\brequire\s*\(|(?:^|[\s"'])-e\s+|;\s*$|\{[^}]*\}/;
const EMBED_TIMER = /\b(?:(?:globalThis|window|global)\.)?(?:setTimeout|setInterval)\s*\(\s*[^)\s]/;
const TIMER_MOD = /^(?:node:)?timers$/;
const TIMER_P_MOD = /^(?:node:)?timers\/promises$/;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const posix = (p: string): string => p.split(path.sep).join("/");
const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isKind = (v: unknown): v is TestTimeKind =>
  v === "real-time-wait" || v === "elapsed-time-assertion";
const isRule = (v: unknown): v is TestTimeRule => typeof v === "string" && RULES.has(v);
const isOpen = (t: Token | undefined): boolean => t?.kind === "punct" && "({[".includes(t.text);
const isClose = (t: Token | undefined): boolean => t?.kind === "punct" && ")}]".includes(t.text);
const pushMap = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
  const list = m.get(k);
  if (list === undefined) m.set(k, [v]);
  else list.push(v);
};
const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
const GIT_OPTS = { encoding: "utf8", stdio: "pipe", maxBuffer: 32 * 1024 * 1024 } as const;
const gitOut = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "core.quotepath=false", "-c", "core.fsmonitor=false", ...args], {
    cwd,
    ...GIT_OPTS,
  });
const norm = (raw: string): string => {
  const s = raw.trim().replace(/\s+/g, " ");
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};
const keyOf = (e: Omit<TestTimeBaselineEntry, "count">): string =>
  JSON.stringify([e.file, e.scope, e.kind, e.rule, e.snippet]);
const sticky = (re: RegExp, src: string, i: number): string | undefined => {
  re.lastIndex = i;
  return re.exec(src)?.[0];
};
const lsDir = (d: string) => tryOr(() => fs.readdirSync(d, { withFileTypes: true }), []);
const ESC_MAP: Readonly<Record<string, string>> = { "\n": "", n: "\n", r: "\r", t: "\t" };
const unesc = (s: string): string => s.replace(/\\([\s\S])/g, (_, n: string) => ESC_MAP[n] ?? n);
const countNl = (s: string): number => (s.includes("\n") ? s.split("\n").length - 1 : 0);

function helperFor(rule: TestTimeRule): string {
  const f = "vi.useFakeTimers() + vi.advanceTimersByTime()/vi.setSystemTime()";
  if (rule === "effect-sleep")
    return "Use Effect TestClock.adjust(...) instead of Effect.sleep/Clock.sleep.";
  if (rule === "shell-sleep")
    return "Use explicit stdout/exit/file-barrier synchronization instead of shell sleep.";
  if (rule === "atomics-wait" || rule === "embedded-timer")
    return "Use explicit stdout/exit/file-barrier synchronization, vi.useFakeTimers(), or an injected nowMs clock instead.";
  if (rule === "set-timeout" || rule === "set-interval" || rule === "timers-promises")
    return `Use ${f}, an injected nowMs clock, or scenario .clock({ advanceMs }) instead.`;
  return `Use an injected nowMs clock, ${f}, scenario .clock({ advanceMs }), or Effect TestClock.adjust(...) instead.`;
}

function lexSlice(src: string, start: number, startLine: number, stopBrace: boolean) {
  const tokens: Token[] = [];
  let [i, line, depth] = [start, startLine, 0];
  const push = (kind: Token["kind"], text: string, tl = line, el = line): void => {
    tokens.push({ kind, text, line: tl, endLine: el });
  };
  while (i < src.length) {
    const skipped = sticky(SKIP_RE, src, i);
    if (skipped !== undefined) {
      [line, i] = [line + countNl(skipped), i + skipped.length];
      continue;
    }
    const ch = src[i] ?? "";
    const prev = tokens.at(-1);
    if (ch === "\n") [line, i] = [line + 1, i + 1];
    else if (ch === "'" || ch === '"') {
      const raw = sticky(STR_RE, src, i) ?? ch;
      const nl = countNl(raw);
      push("string", unesc(raw.slice(1, -1)), line, line + nl);
      [line, i] = [line + nl, i + raw.length];
    } else if (ch === "`") {
      const tokLine = line;
      const exprs: Token[][] = [];
      let text = "";
      for (i += 1; i < src.length && src[i] !== "`";) {
        const chunk = sticky(TPL_RE, src, i);
        if (chunk !== undefined)
          [line, text, i] = [line + countNl(chunk), text + unesc(chunk), i + chunk.length];
        else if (src[i] === "$" && src[i + 1] === "{") {
          const [inner, endIdx, endLine] = lexSlice(src, i + 2, line, true);
          exprs.push(inner);
          [text, line, i] = [`${text}__EXPR__${"\n".repeat(endLine - line)}`, endLine, endIdx];
        } else text += src[i++] ?? "";
      }
      if (src[i] === "`") i += 1;
      tokens.push({ kind: "template", text, line: tokLine, endLine: line, exprs });
    } else if (
      ch === "/" &&
      (!prev || (prev.kind === "ident" ? RE_KW.test(prev.text) : RE_PUNCT.has(prev.text)))
    ) {
      const re = sticky(REGEX_RE, src, i);
      push(re !== undefined ? "regex" : "punct", re ?? "/");
      i += (re ?? "/").length;
    } else if (stopBrace && (ch === "{" || ch === "}")) {
      if (ch === "{") depth += 1;
      else if (depth === 0) return [tokens, i + 1, line] as const;
      else depth -= 1;
      push("punct", ch);
      i += 1;
    } else {
      const num = sticky(NUM_RE, src, i);
      const id = num === undefined ? sticky(ID_RE, src, i) : undefined;
      const text = num ?? id ?? sticky(PUNCT_RE, src, i) ?? ch;
      push(num !== undefined ? "number" : id !== undefined ? "ident" : "punct", text);
      i += text.length;
    }
  }
  return [tokens, i, line] as const;
}

function buildBrackets(ts: readonly Token[]) {
  const [closeOf, openOf] = [new Map<number, number>(), new Map<number, number>()];
  const st: Array<readonly [string, number]> = [];
  for (const [i, t] of ts.entries()) {
    if (isOpen(t)) st.push([t.text, i]);
    else if (isClose(t)) {
      const want = t.text === ")" ? "(" : t.text === "}" ? "{" : "[";
      const s = st.findLastIndex(([ch]) => ch === want);
      if (s >= 0) {
        const op = st[s]?.[1] ?? 0;
        closeOf.set(op, i);
        openOf.set(i, op);
        st.length = s;
      }
    }
  }
  return [closeOf, openOf] as const;
}

function scanShellLines(lines: readonly (readonly [number, string])[], emit: EmitFn, js: boolean) {
  let hd: [string, boolean, Array<readonly [number, string]>] | undefined;
  for (const [line, text] of lines) {
    if (hd) {
      if ((hd[1] ? text.replace(/^\t+/, "") : text) === hd[0]) {
        if (SH_SHEBANG.test(hd[2][0]?.[1].trim() ?? "")) scanShellLines(hd[2], emit, js);
        hd = undefined;
      } else hd[2].push([line, text]);
      continue;
    }
    const m = /<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/.exec(text);
    if (m) hd = [m[2] ?? m[3] ?? m[4] ?? "", m[1] === "-", []];
    const clean = text.replace(/'[^']*'/g, " Q ").replace(/"(?:\\.|[^"\\$]|\$(?!\())*"/g, " Q ");
    const hasSleep = clean
      .replace(/#.*$/, "")
      .split(/[;|&(){}`]|\$\(/)
      .some((seg) => {
        const c = seg
          .trim()
          .split(/\s+/)
          .find((w) => w && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !SH_PRE.test(w));
        return c === "sleep" || c === "/bin/sleep" || c === "/usr/bin/sleep";
      });
    if (hasSleep) emit(line, "real-time-wait", "shell-sleep");
    if (js && !/^\s*#/.test(text) && EMBED_TIMER.test(text))
      emit(line, "real-time-wait", "embedded-timer");
  }
}

function analyzeTokens(
  ts: readonly Token[],
  emit: EmitFn,
  stack: Map<string, Binding>[],
  ctx: ScanCtx,
  scopes?: ScopeSpan[],
): void {
  const [closeOf, openOf] = buildBrackets(ts);
  const isP = (i: number, s: string): boolean => ts[i]?.kind === "punct" && ts[i]?.text === s;
  const isId = (i: number, s?: string): boolean =>
    ts[i]?.kind === "ident" && (s === undefined || ts[i]?.text === s);
  const scopeKey = (line: number): string => {
    const s = ctx[0](line);
    return `${String(s[1])}:${String(s[2])}`;
  };
  const stmtEnd = (start: number, limit: number, stopComma: boolean): number => {
    for (let i = start; i <= limit; i += 1) {
      const t = ts[i];
      if (t === undefined) break;
      if (isP(i, ";")) return stopComma ? i - 1 : i;
      if (stopComma && (isP(i, ",") || isClose(t))) return i - 1;
      if (isOpen(t)) i = Math.min(limit, closeOf.get(i) ?? i);
      const [cur, nxt] = [ts[i], ts[i + 1]];
      if (!cur || !nxt || nxt.line <= cur.endLine) continue;
      const pCont =
        (cur.kind === "punct" && CONT_P.has(cur.text)) ||
        (nxt.kind === "punct" && CONT_P.has(nxt.text));
      if (!pCont && !(nxt.kind === "ident" && CONT_K.test(nxt.text)))
        if (stopComma || isP(i, "}") || (nxt.kind === "ident" && STMT_KW.test(nxt.text))) return i;
    }
    return Math.min(limit, ts.length - 1);
  };
  const skipType = (k: number): number => {
    if (!isP(k, ":")) return k;
    for (let i = k + 1, ang = 0, lim = Math.min(ts.length, k + 40); i < lim; i += 1) {
      const t = ts[i];
      if (!t || (t.kind === "ident" && STMT_KW.test(t.text))) return -1;
      if (isOpen(t)) i = closeOf.get(i) ?? i;
      else if (isP(i, "<")) ang += 1;
      else if (isP(i, ">") && ang > 0) ang -= 1;
      else if (ang === 0 && (isClose(t) || (t.kind === "punct" && "{=>;,=".includes(t.text))))
        return i;
    }
    return -1;
  };
  const paramIdxs = new Set<number>();
  const braceParams = new Map<number, string[]>();
  const arrowScopes = new Map<number, readonly [number, readonly string[]]>();
  const collectNames = (from: number, to: number, inObj: boolean, out: string[] = []): string[] => {
    for (let k = from, skip = 0, ang = 0; k <= to; k += 1) {
      const t = ts[k];
      if (!t) break;
      if (skip > 0) {
        if (isOpen(t)) k = closeOf.get(k) ?? k;
        else if (skip === 1 && isP(k, "<")) ang += 1;
        else if (skip === 1 && isP(k, ">") && ang > 0) ang -= 1;
        else if (isP(k, "=")) [skip, ang] = [2, 0];
        else if (ang === 0 && isP(k, ",")) skip = 0;
      } else if (isP(k, "{") || isP(k, "[")) {
        collectNames(k + 1, (closeOf.get(k) ?? to) - 1, isP(k, "{"), out);
        k = closeOf.get(k) ?? k;
      } else if (isP(k, ":") || isP(k, "=")) {
        if (!inObj || !isP(k, ":")) skip = isP(k, ":") ? 1 : 2;
      } else if (isId(k) && !PARAM_MOD.test(t.text) && !(inObj && isP(k + 1, ":"))) {
        out.push(t.text);
        paramIdxs.add(k);
      }
    }
    return out;
  };
  const pushFrame = (ps?: readonly string[]): void => {
    const m = new Map<string, Binding>();
    if (ps !== undefined) for (const nm of ps) m.set(nm, "other");
    stack.push(m);
  };

  const isVi = (i: number): boolean =>
    isId(i, "vi") && !isP(i - 1, ".") && isP(i + 1, ".") && isId(i + 2) && isP(i + 3, "(");
  if (scopes !== undefined && ts.length > 0) {
    const collect = (from: number, to: number): void => {
      for (let i = from; i <= to;) {
        const t = ts[i];
        if (t === undefined) break;
        let call: readonly [string, number, number] | undefined;
        if (t.kind === "ident" && CALL_SC.test(t.text)) {
          let p = i + 1;
          while (isP(p, ".") && isId(p + 1)) p += 2;
          let c = isP(p, "(") ? closeOf.get(p) : undefined;
          if (c !== undefined && isP(c + 1, "(")) [p, c] = [c + 1, closeOf.get(c + 1)];
          if (c !== undefined) call = [t.text, p, c];
        }
        if (isP(i, ";")) i += 1;
        else if (call && (call[0] === "describe" || call[0] === "suite")) {
          for (let j = call[1] + 1; j < call[2]; j += 1) {
            const c = isP(j, "{") ? closeOf.get(j) : undefined;
            if (c !== undefined && c < call[2]) {
              collect(j + 1, c - 1);
              j = c;
            }
          }
          i = call[2] + 1;
        } else if (call) {
          const [end, arg] = [isP(call[2] + 1, ";") ? call[2] + 1 : call[2], ts[call[1] + 1]];
          const title =
            arg?.kind === "string" || arg?.kind === "template"
              ? norm(arg.text)
              : `line ${String(t.line)}`;
          const nm =
            call[0] === "it" || call[0] === "test"
              ? `${call[0]}(${JSON.stringify(title)})`
              : call[0];
          scopes.push([nm, t.line, ts[end]?.endLine ?? t.endLine]);
          i = end + 1;
        } else {
          let cur = i;
          while (isId(cur, "export") || isId(cur, "default") || isId(cur, "async")) cur += 1;
          const kw = ts[cur]?.kind === "ident" ? ts[cur]?.text : undefined;
          if (kw === "function" || kw === "class") {
            const ni = isP(cur + 1, "*") ? cur + 2 : cur + 1;
            let b = ni + 1;
            while (b <= to && !isP(b, "{") && !isP(b, ";"))
              b = isP(b, "(") || isP(b, "[") ? (closeOf.get(b) ?? b) + 1 : b + 1;
            const c = isP(b, "{") ? (closeOf.get(b) ?? to) : undefined;
            if (c !== undefined) {
              const nm = `${kw} ${isId(ni) ? (ts[ni]?.text ?? "") : `anon@${String(t.line)}`}`;
              scopes.push([nm, t.line, ts[c]?.endLine ?? t.endLine]);
              i = c + 1;
              continue;
            }
          }
          const isDecl = kw === "const" || kw === "let" || kw === "var";
          const end = isDecl ? stmtEnd(i, to, false) : isOpen(t) ? (closeOf.get(i) ?? i) : i;
          if (isDecl && isId(cur + 1))
            scopes.push([
              `${kw} ${ts[cur + 1]?.text ?? ""}`,
              t.line,
              ts[end]?.endLine ?? t.endLine,
            ]);
          i = end + 1;
        }
      }
    };
    collect(0, ts.length - 1);

    const isUncond = (idx: number): boolean => {
      const st = isId(idx - 1, "await") ? idx - 1 : idx;
      const p = ts[st - 1];
      if (!p) return true;
      const op = p.kind === "punct" && p.text === ")" ? openOf.get(st - 1) : undefined;
      if (op !== undefined && isId(op - 1) && CTRL_KW.test(ts[op - 1]?.text ?? "")) return false;
      if (p.endLine === (ts[st]?.line ?? 0)) return p.kind === "punct" && ";{}".includes(p.text);
      return !(p.text === "else" && p.kind === "ident") && !UNCOND_BAD.has(p.text);
    };
    const blks: Array<[boolean, number | undefined, boolean]> = [[false, undefined, false]];
    const endFake = (b: [boolean, number | undefined, boolean], end: number): void => {
      if (b[1] !== undefined && b[2]) pushMap(ctx[1], scopeKey(ts[b[1]]?.line ?? 1), [b[1], end]);
      [b[1], b[2]] = [undefined, false];
    };
    for (let i = 0; i < ts.length; i += 1) {
      if (isP(i, "{")) blks.push([isId(i - 1, "try"), undefined, false]);
      else if (isP(i, "}") && blks.length > 1) endFake(blks.pop() ?? [false, undefined, false], i);
      else if (isVi(i)) {
        const [fn, c, cur] = [ts[i + 2]?.text ?? "", closeOf.get(i + 3), blks.at(-1)];
        if (fn === "useRealTimers") {
          const hit = blks.findLast((b) => b[1] !== undefined);
          if (hit) endFake(hit, i);
        } else if (cur && isUncond(i)) {
          const adv =
            c !== undefined && ts.slice(i + 4, c).some((x) => x.text === "shouldAdvanceTime");
          if (fn === "useFakeTimers" && c !== undefined && !adv) [cur[1], cur[2]] = [i, false];
          else if (FAKE_DRIVERS.test(fn)) {
            for (let b = blks.length - 1; b >= 0; b -= 1) {
              const blk = blks[b];
              if (!blk || blk[1] !== undefined || !blk[0]) {
                if (blk && blk[1] !== undefined) blk[2] = true;
                break;
              }
            }
          }
        }
      }
    }
    for (const blk of blks) endFake(blk, ts.length);
  }

  const lookupVar = (name: string): Binding | undefined =>
    stack.findLast((m) => m.has(name))?.get(name);
  const matchCall = (i: number, parts: readonly string[]): number | undefined => {
    let idx = isId(i) && GLOBALS.test(ts[i]?.text ?? "") && isP(i + 1, ".") ? i + 2 : i;
    for (let k = 0; k < parts.length; k += 1)
      if ((k > 0 && !isP(idx++, ".")) || !isId(idx++, parts[k])) return undefined;
    return isP(idx, "(") ? closeOf.get(idx) : undefined;
  };
  const getTimeEnd = (dot: number): number | undefined =>
    isP(dot, ".") && /^(?:getTime|valueOf)$/.test(ts[dot + 1]?.text ?? "") && isP(dot + 2, "(")
      ? closeOf.get(dot + 2)
      : undefined;
  const matchClock = (
    i: number,
  ): readonly [number, "live-date" | "live-other" | "date" | "var-clock"] | undefined => {
    if (isP(i - 1, ".")) return undefined;
    const dn = matchCall(i, ["Date", "now"]);
    if (dn !== undefined) return [dn, "live-date"];
    for (const [parts] of CALL_RULES.slice(4)) {
      const e = matchCall(i, parts);
      if (e !== undefined) return [e, "live-other"];
    }
    if (isId(i, "new") && isId(i + 1, "Date") && isP(i + 2, "(") && closeOf.get(i + 2) === i + 3) {
      const mc = getTimeEnd(i + 4);
      return mc !== undefined ? [mc, "live-date"] : [i + 3, "date"];
    }
    const vk = isId(i) ? lookupVar(ts[i]?.text ?? "") : undefined;
    const mc = vk === "date" ? getTimeEnd(i + 1) : undefined;
    return vk === "clock" ? [i, "var-clock"] : mc !== undefined ? [mc, "var-clock"] : undefined;
  };
  const inspect = (from: number, to: number): readonly [boolean, Binding] => {
    if (from > to) return [false, "other"];
    const d0 = matchClock(from);
    if (d0 && d0[0] === to) return [d0[1] !== "date", d0[1] === "date" ? "date" : "clock"];
    let flags = 0; // 1=clockMinus, 2=time, 4=elapsed, 8=topClock
    for (let i = from, d = 0; i <= to; i += 1) {
      const t = ts[i];
      if (!t) continue;
      if (isP(i, "{")) {
        i = closeOf.get(i) ?? i;
        continue;
      }
      if (isOpen(t)) d += 1;
      else if (isClose(t)) d = Math.max(0, d - 1);
      const rc = isP(i, "-") ? matchClock(isP(i + 1, "(") ? i + 2 : i + 1) : undefined;
      if (rc && rc[1] !== "date") flags |= 1;
      const mc = matchClock(i);
      if (mc && mc[1] !== "date") flags |= 2 | (d === 0 ? 8 : 0);
      if (isId(i) && !isP(i - 1, ".") && lookupVar(t.text) === "elapsed") flags |= 6;
    }
    const k: Binding =
      (flags & 4) !== 0 || (flags & 3) === 3 ? "elapsed" : (flags & 8) !== 0 ? "clock" : "other";
    return [(flags & 2) !== 0, k];
  };
  const bindTimers = (from: number, to: number, sep: "as" | ":"): void => {
    for (let k = from; k < to; k += 1) {
      if (!isId(k) || isId(k, "type")) continue;
      const imp = ts[k]?.text ?? "";
      const ren = (sep === "as" ? isId(k + 1, "as") : isP(k + 1, ":")) && isId(k + 2);
      const bnd: Binding | undefined =
        imp === "setTimeout" ? "t-out" : imp === "setInterval" ? "t-int" : undefined;
      if (bnd !== undefined) stack.at(-1)?.set(ren ? (ts[k + 2]?.text ?? "") : imp, bnd);
      if (ren) k += 2;
    }
  };
  const scanBound = (start: number, dir: -1 | 1): number => {
    let k = start;
    for (let d = 0; k >= 0 && k < ts.length; k += dir) {
      const tk = ts[k];
      if (!tk) break;
      if (dir === 1 ? isOpen(tk) : isClose(tk)) d += 1;
      else if (dir === 1 ? isClose(tk) : isOpen(tk)) {
        if (d === 0) break;
        d -= 1;
      } else if (
        d === 0 &&
        ((tk.kind === "punct" && CMP_STOP.has(tk.text)) ||
          (dir === -1 && tk.kind === "ident" && CMP_KW.test(tk.text)))
      )
        break;
    }
    return k - dir;
  };

  const clockEnds = new Map<number, "live-date" | "var-clock">();
  const dateLines = new Set<number>();
  const popAt = new Map<number, number>();
  const setCur = (nm: string, b: Binding): void => {
    stack.at(-1)?.set(nm, b);
  };
  const emitDate = (line: number): void => {
    if (!dateLines.has(line)) {
      dateLines.add(line);
      emit(line, "elapsed-time-assertion", "date-elapsed");
    }
  };
  const isMod = (k: number, re: RegExp): boolean =>
    ts[k]?.kind === "string" && re.test(ts[k]?.text ?? "");
  const isModCall = (k: number, re: RegExp): boolean =>
    (isId(k, "require") || isId(k, "import")) && isP(k + 1, "(") && isMod(k + 2, re);
  const isFakeDriven = (idx: number): boolean =>
    (ctx[1].get(scopeKey(ts[idx]?.line ?? 1)) ?? []).some(([s, e]) => idx > s && idx < e);

  for (let i = 0; i < ts.length; i += 1) {
    const t = ts[i];
    if (!t) continue;
    const ar = arrowScopes.get(i);
    if (ar) {
      pushFrame(ar[1]);
      popAt.set(ar[0], (popAt.get(ar[0]) ?? 0) + 1);
    }
    if (isP(i, "{")) pushFrame(braceParams.get(i));
    else if (isP(i, "}")) {
      if (stack.length > 1) stack.pop();
    } else if (isP(i, "(")) {
      const c = closeOf.get(i);
      if (c !== undefined && (isP(c + 1, "=>") || isP(c + 1, "{") || isP(c + 1, ":"))) {
        const isCatch = isId(i - 1, "catch") && isP(c + 1, "{");
        const aft = isCatch ? c + 1 : skipType(c + 1);
        const fnPrev =
          isP(i - 1, "*") ||
          isP(i - 1, ">") ||
          (isId(i - 1) && !CTRL_KW.test(ts[i - 1]?.text ?? ""));
        if (isCatch || (isP(aft, "{") && fnPrev) || isP(aft, "=>")) {
          const names = collectNames(i + 1, c - 1, false);
          const br = isP(aft, "=>") ? (isP(aft + 1, "{") ? aft + 1 : -1) : aft;
          if (br >= 0) for (const nm of names) pushMap(braceParams, br, nm);
          else if (names.length > 0)
            arrowScopes.set(aft, [stmtEnd(aft + 1, ts.length - 1, true), names]);
        }
      }
    } else if (t.kind === "string" || t.kind === "template") {
      const strLines: Array<readonly [number, string]> = t.text
        .split("\n")
        .map((text, idx) => [t.kind === "template" ? t.line + idx : t.line, text]);
      const isShell = SH_SHEBANG.test(t.text.trimStart());
      if (isShell) scanShellLines(strLines, emit, false);
      if (isShell || t.text.trimStart().startsWith("#!") || CODE_STR.test(t.text))
        for (const [ln, text] of strLines)
          if (!/^\s*(?:\/\/|\*|#)/.test(text) && EMBED_TIMER.test(text))
            emit(ln, "real-time-wait", "embedded-timer");
      if (t.exprs) for (const expr of t.exprs) analyzeTokens(expr, emit, stack, ctx);
    } else if (isId(i, "import") && !isP(i + 1, "(") && !isId(i + 1, "type")) {
      let f = i + 1;
      while (f < ts.length && !isId(f, "from") && !isP(f, ";"))
        f = isOpen(ts[f]) ? (closeOf.get(f) ?? f) + 1 : f + 1;
      if (isId(f, "from") && isMod(f + 1, TIMER_MOD)) {
        for (let j = i + 1; j < f; j += 1) {
          if (isP(j, "*") && isId(j + 1, "as") && isId(j + 2))
            setCur(ts[(j += 2)]?.text ?? "", "t-ns");
          else if (isP(j, "{")) {
            const c = closeOf.get(j) ?? f;
            bindTimers(j + 1, c, "as");
            j = c;
          } else if (isId(j)) setCur(ts[j]?.text ?? "", "t-ns");
        }
        i = f + 1;
      } else if (isId(f, "from") && isMod(f + 1, TIMER_P_MOD)) {
        emit(ts[f]?.line ?? t.line, "real-time-wait", "timers-promises");
        i = f + 1;
      }
    } else if (isModCall(i, TIMER_P_MOD)) {
      emit(t.line, "real-time-wait", "timers-promises");
    } else if (isId(i, "function")) {
      const ni = isP(i + 1, "*") ? i + 2 : i + 1;
      if (isId(ni)) {
        setCur(ts[ni]?.text ?? "", "other");
        paramIdxs.add(ni);
      }
    } else if (isId(i, "const") || isId(i, "let") || isId(i, "var")) {
      if (isId(i + 1)) {
        const eq = skipType(i + 2);
        const rs = isId(eq + 1, "await") ? eq + 2 : eq + 1;
        let vk: Binding = "other";
        if (isP(eq, "="))
          vk = isModCall(rs, TIMER_MOD)
            ? "t-ns"
            : inspect(eq + 1, stmtEnd(eq + 1, ts.length - 1, true))[1];
        setCur(ts[i + 1]?.text ?? "", vk);
      } else if (isP(i + 1, "{") || isP(i + 1, "[")) {
        const bc = closeOf.get(i + 1);
        if (bc !== undefined && isP(bc + 1, "=")) {
          const rs = isId(bc + 2, "await") ? bc + 3 : bc + 2;
          const isTSrc = isModCall(rs, TIMER_MOD) || (isId(rs) && GLOBALS.test(ts[rs]?.text ?? ""));
          if (isP(i + 1, "{") && isTSrc) {
            bindTimers(i + 2, bc, ":");
            i = bc;
          } else if (isP(i + 1, "[") && matchCall(bc + 2, ["process", "hrtime"]) !== undefined) {
            for (let j = i + 2; j < bc; j += 1) if (isId(j)) setCur(ts[j]?.text ?? "", "elapsed");
          } else for (const nm of collectNames(i + 2, bc - 1, isP(i + 1, "{"))) setCur(nm, "other");
        }
      }
    } else if (isId(i) && !isP(i - 1, ".") && isP(i + 1, "=>")) {
      if (isP(i + 2, "{")) pushMap(braceParams, i + 2, t.text);
      else arrowScopes.set(i + 1, [stmtEnd(i + 2, ts.length - 1, true), [t.text]]);
    } else if (!paramIdxs.has(i)) {
      const clk = matchClock(i);
      if (clk && (clk[1] === "live-date" || clk[1] === "var-clock")) clockEnds.set(clk[0], clk[1]);
      if (isId(i) && isP(i + 1, "=") && !isP(i - 1, ".")) {
        const vk = inspect(i + 2, stmtEnd(i + 2, ts.length - 1, true))[1];
        const frame = stack.findLast((m) => m.has(t.text));
        if (frame) frame.set(t.text, vk);
        else if (vk !== "other") setCur(t.text, vk);
      }
      const bnd = t.kind === "ident" ? lookupVar(t.text) : undefined;
      const alias = bnd === "t-out" ? "set-timeout" : bnd === "t-int" ? "set-interval" : undefined;
      if (alias !== undefined || isId(i, "setTimeout") || isId(i, "setInterval")) {
        const prev2 = isP(i - 1, ".") && isId(i - 2) ? (ts[i - 2]?.text ?? "") : undefined;
        const [isNs, isGlob] = [
          prev2 !== undefined && lookupVar(prev2) === "t-ns",
          prev2 !== undefined && GLOBALS.test(prev2),
        ];
        const bc = isP(i - 1, "{") || isP(i - 1, ",");
        const skipRaw =
          (isP(i - 1, ".") && !isNs && !isGlob) ||
          (!isNs && !isGlob && bnd === "other") ||
          (bc && !isP(i + 1, "(")) ||
          (!isNs && isFakeDriven(i));
        const skip =
          (isP(i + 1, ":") && bc) || isId(i - 1, "as") || (alias ? isP(i - 1, ".") : skipRaw);
        if (!skip)
          emit(
            t.line,
            "real-time-wait",
            alias ?? (t.text === "setTimeout" ? "set-timeout" : "set-interval"),
          );
      } else if (t.kind === "ident" && !isP(i - 1, ".")) {
        const hit = CALL_RULES.find(([parts]) => matchCall(i, parts) !== undefined);
        if (hit !== undefined) emit(t.line, hit[1], hit[2]);
        else if (t.text === "expect" && isP(i + 1, "(")) {
          const c = closeOf.get(i + 1);
          if (c !== undefined) {
            const end = stmtEnd(i + 2, c - 1, true);
            const mod = isP(c + 1, ".") && /^(?:not|resolves|rejects)$/.test(ts[c + 2]?.text ?? "");
            const m = mod ? c + 3 : c + 1;
            const mt = isP(m, ".") && isId(m + 1) ? ts[m + 1]?.text : undefined;
            if (mt && MATCHERS.test(mt) && isP(m + 2, "(") && inspect(i + 2, end)[0])
              emit(t.line, "elapsed-time-assertion", "expect-elapsed");
          }
        }
      } else if (isP(i, "-") && i > 0) {
        const lhs = clockEnds.get(i - 1);
        const rc = matchClock(isP(i + 1, "(") ? i + 2 : i + 1);
        if (lhs !== undefined && rc !== undefined && rc[1] !== "date") emitDate(t.line);
      } else if (isP(i, "<") || isP(i, "<=") || isP(i, ">") || isP(i, ">=")) {
        const [lh, lk] = inspect(scanBound(i - 1, -1), i - 1);
        const [rh, rk] = inspect(i + 1, scanBound(i + 1, 1));
        if ((lh && rh) || lk === "elapsed" || rk === "elapsed") emitDate(t.line);
      }
    }
    for (let pops = popAt.get(i) ?? 0; pops > 0 && stack.length > 1; pops -= 1) stack.pop();
  }
}

export function scanTestFile(file: string, content: string): readonly TestTimeScanHit[] {
  const normFile = posix(file);
  const rawLines = content.split(/\r?\n/);
  const hits: TestTimeScanHit[] = [];
  const scopes: ScopeSpan[] = [];
  const scopeOf = (line: number): ScopeSpan => {
    let best: ScopeSpan | undefined;
    for (const s of scopes)
      if (line >= s[1] && line <= s[2] && (!best || s[2] - s[1] <= best[2] - best[1])) best = s;
    return best ?? ["file", 1, Math.max(1, rawLines.length)];
  };
  const emit: EmitFn = (line, kind, rule) => {
    const [scope, scopeStartLine, scopeEndLine] = scopeOf(line);
    const [snippet, helper] = [norm(rawLines[line - 1] ?? ""), helperFor(rule)];
    hits.push({
      file: normFile,
      line,
      scope,
      scopeStartLine,
      scopeEndLine,
      kind,
      rule,
      snippet,
      helper,
    });
  };
  if (normFile.endsWith(".sh")) {
    const sh = rawLines.map((t, idx) => [idx + 1, t] as const);
    scanShellLines(sh, emit, true);
    return hits;
  }
  const [tokens] = lexSlice(content, 0, 1, false);
  analyzeTokens(tokens, emit, [new Map<string, Binding>()], [scopeOf, new Map()], scopes);
  return hits;
}

function collectTestFiles(rootDir: string): readonly string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of lsDir(dir)) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      if (e.isDirectory()) walk(path.join(dir, e.name));
      else if (e.isFile() && /\.(?:ts|mts|js|mjs)$/.test(e.name))
        out.push(posix(path.relative(rootDir, path.join(dir, e.name))));
    }
  };
  walk(path.join(rootDir, "tests"));
  for (const m of lsDir(path.join(rootDir, "modules")))
    if (m.isDirectory()) walk(path.join(rootDir, "modules", m.name, "tests"));
  for (const e of lsDir(path.join(rootDir, "scripts")))
    if (e.isFile() && /^test-.*\.sh$/.test(e.name)) out.push(`scripts/${e.name}`);
  return out.toSorted(cmp);
}

function parseBaseline(
  raw: unknown,
  label: string,
  fail: (file: string, message: string) => void,
): readonly TestTimeBaselineEntry[] | undefined {
  if (!Array.isArray(raw)) {
    fail(label, `${label} must be a JSON array of baseline entries.`);
    return undefined;
  }
  const parsed: TestTimeBaselineEntry[] = [];
  const seen = new Set<string>();
  let valid = true;
  const bad = (msg: string): void => {
    fail(label, msg);
    valid = false;
  };
  for (const [idx, item] of raw.entries()) {
    const at = `${label}[${String(idx)}]`;
    if (!isRec(item)) {
      bad(`${at} must be an object.`);
      continue;
    }
    const extra = Object.keys(item).filter((k) => !ENTRY_ALL.has(k));
    if (extra.length > 0) bad(`${at} has unknown keys: ${extra.join(", ")}.`);
    const { file, scope, kind, rule, snippet, count } = item;
    const ok = isStr(file) && isStr(scope) && isKind(kind) && isRule(rule) && isStr(snippet);
    if (!ok || typeof count !== "number" || !Number.isInteger(count) || count < 1) {
      bad(`${at} has invalid fields.`);
      continue;
    }
    const entry: TestTimeBaselineEntry = { file, scope, kind, rule, snippet, count };
    const k = keyOf(entry);
    if (seen.has(k)) bad(`${at} duplicates an earlier entry.`);
    seen.add(k);
    const p = parsed.at(-1);
    if (p && ENTRY_KEYS.reduce((a, f) => a || cmp(p[f], entry[f]), 0) > 0)
      bad(`${label} entries must be sorted by (file, scope, kind, rule, snippet).`);
    parsed.push(entry);
  }
  return valid ? parsed : undefined;
}

export function checkTestTime(options?: CheckTestTimeOptions): readonly TestTimeFinding[] {
  const rootDir = path.resolve(options?.rootDir ?? ROOT);
  const findings: TestTimeFinding[] = [];
  const git = (...args: string[]): string => tryOr(() => gitOut(rootDir, ...args), "");
  const readJson = (s: string): unknown => tryOr<unknown>(() => JSON.parse(s), undefined);
  const addErr = (file: string, message: string, m?: Omit<TestTimeFinding, "file" | "message">) => {
    findings.push({
      file,
      ...(m?.line !== undefined ? { line: m.line } : {}),
      ...(m?.scope !== undefined ? { scope: m.scope } : {}),
      ...(m?.kind !== undefined ? { kind: m.kind } : {}),
      ...(m?.rule !== undefined ? { rule: m.rule } : {}),
      message,
    });
  };
  const baselineFile = path.resolve(rootDir, options?.baselinePath ?? DEFAULT_BASELINE);
  const relBase = posix(path.relative(rootDir, baselineFile));
  const rawBaseline =
    options?.baseline ?? readJson(tryOr(() => fs.readFileSync(baselineFile, "utf8"), ""));
  if (rawBaseline === undefined) {
    addErr(relBase, `Missing or unreadable baseline file "${relBase}".`);
    return findings;
  }
  const baseline = parseBaseline(rawBaseline, relBase, addErr);
  if (!baseline) return findings;

  const rawBase =
    options?.base ??
    process.env["TEST_TIME_BASE"] ??
    git("merge-base", "origin/main", "HEAD").trim();
  const base = rawBase.length > 0 ? rawBase : undefined;
  const diffByFile = new Map<string, DiffHunk[]>();
  if (base) {
    const commit = git("rev-parse", "--verify", `${base}^{commit}`).trim();
    if (!commit) {
      addErr(relBase, `Invalid TEST_TIME_BASE "${base}".`);
      return findings;
    }
    const spec = `${commit}:${relBase}`;
    const baseB =
      git("cat-file", "-t", spec).trim() === "blob"
        ? parseBaseline(readJson(git("show", spec)), `${base}:${relBase}`, addErr)
        : undefined;
    if (baseB) {
      const bc = new Map(baseB.map((e) => [keyOf(e), e.count]));
      const pfx = `${relBase} may only shrink against ${base}`;
      for (const e of baseline) {
        const [prev, tag] = [bc.get(keyOf(e)), `${e.file} (${e.scope}, ${e.rule})`];
        if (prev === undefined) addErr(relBase, `${pfx}: cannot add entry for ${tag}.`, e);
        else if (e.count > prev)
          addErr(
            relBase,
            `${pfx}: count increased from ${String(prev)} to ${String(e.count)} for ${tag}.`,
            e,
          );
      }
    }
    let cur: string | undefined;
    const diff = git("diff", "-U0", "--no-renames", "--no-ext-diff", "--relative", commit);
    for (const ln of diff.split(/\r?\n/)) {
      if (ln.startsWith("+++ b/")) cur = ln.slice(6);
      else if (ln.startsWith("+++ /dev/null")) cur = undefined;
      else if (cur && ln.startsWith("@@ ")) {
        const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(ln);
        if (m) pushMap(diffByFile, cur, [Number(m[1]), m[2] === undefined ? 1 : Number(m[2])]);
      }
    }
  }

  const hitsByKey = new Map<string, TestTimeScanHit[]>();
  for (const rel of collectTestFiles(rootDir))
    for (const hit of scanTestFile(rel, fs.readFileSync(path.join(rootDir, rel), "utf8")))
      pushMap(hitsByKey, keyOf(hit), hit);
  const baseCounts = new Map(baseline.map((e) => [keyOf(e), e.count]));

  for (const [k, keyHits] of hitsByKey) {
    const allowed = baseCounts.get(k) ?? 0;
    for (const [idx, h] of keyHits.entries()) {
      const [a, b] = [h.scopeStartLine, h.scopeEndLine];
      if (idx >= allowed)
        addErr(h.file, `${h.kind} (${h.rule}) in ${h.scope}: "${h.snippet}". ${h.helper}`, h);
      else if (
        base &&
        diffByFile
          .get(h.file)
          ?.some(([s, c]) => (c === 0 ? s >= a && s < b : s <= b && s + c - 1 >= a))
      ) {
        const msg = `Baselined ${h.kind} (${h.rule}) in touched scope ${h.scope} (lines ${String(a)}-${String(b)}) against ${base}: "${h.snippet}". ${h.helper} Remove the entry from ${relBase} once migrated.`;
        addErr(h.file, msg, h);
      }
    }
  }

  for (const e of baseline) {
    const actual = hitsByKey.get(keyOf(e))?.length ?? 0;
    const tag = `${e.file} (${e.scope}, ${e.rule})`;
    if (actual < e.count) {
      const msg =
        actual === 0
          ? `Stale baseline entry in ${relBase} for ${tag}: "${e.snippet}"; remove it.`
          : `Stale baseline count in ${relBase} for ${tag}: found ${String(actual)}, baseline lists ${String(e.count)}; lower it.`;
      addErr(relBase, msg, e);
    }
  }
  return findings;
}

const mainArg = process.argv[1];
if (mainArg && path.resolve(mainArg) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== "--check") {
    process.stderr.write("Usage: node lint/check-test-time.ts --check\n");
    process.exitCode = 2;
  } else {
    const findings = checkTestTime({ rootDir: ROOT });
    for (const f of findings) {
      const loc = f.line !== undefined ? `${f.file}:${String(f.line)}` : f.file;
      process.stderr.write(`test-time[${loc}]: ${f.message}\n`);
    }
    process.exitCode = findings.length > 0 ? 1 : 0;
    if (findings.length === 0) process.stdout.write("check-test-time: ok\n");
  }
}
