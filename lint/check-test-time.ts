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
export interface TestTimeScanHit {
  readonly file: string;
  readonly line: number;
  readonly scope: string;
  readonly scopeStartLine: number;
  readonly scopeEndLine: number;
  readonly kind: TestTimeKind;
  readonly rule: TestTimeRule;
  readonly snippet: string;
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
type VarKind = "clock" | "date" | "elapsed" | "other";
type EmitFn = (line: number, kind: TestTimeKind, rule: TestTimeRule) => void;

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_BASELINE = "lint/test-time-baseline.json";
const W = (s: string): ReadonlySet<string> => new Set(s.split(" "));
const RULES = W(
  "set-timeout set-interval timers-promises atomics-wait effect-sleep embedded-timer shell-sleep performance-now process-hrtime date-elapsed expect-elapsed",
);
const CALL_RULES: readonly (readonly [readonly string[], TestTimeKind, TestTimeRule])[] = [
  [["Atomics", "wait"], "real-time-wait", "atomics-wait"],
  [["Atomics", "waitAsync"], "real-time-wait", "atomics-wait"],
  [["Effect", "sleep"], "real-time-wait", "effect-sleep"],
  [["Clock", "sleep"], "real-time-wait", "effect-sleep"],
  [["performance", "now"], "elapsed-time-assertion", "performance-now"],
  [["process", "hrtime"], "elapsed-time-assertion", "process-hrtime"],
  [["process", "hrtime", "bigint"], "elapsed-time-assertion", "process-hrtime"],
];
const GLOBALS = /^(?:globalThis|window|global|self)$/;
const MATCHERS = /^toBe(?:LessThan|GreaterThan)(?:OrEqual)?$|^toBeCloseTo$/;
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
const SH_SHEBANG =
  /^#!\s*(?:\/usr\/bin\/env\s+(?:-S\s+)?)?(?:\/(?:usr\/)?bin\/)?(?:bash|dash|zsh|ksh|ash|sh)\b/;
const CODE_STR =
  /=>|\bnew\s+Promise\b|\bfunction\b|\bawait\b|\basync\b|\bprocess\.|\b(?:const|let|var|import|export)\b|\brequire\s*\(|(?:^|[\s"'])-e\s+|;\s*$|\{[^}]*\}/;
const EMBED_TIMER = /\b(?:(?:globalThis|window|global)\.)?(?:setTimeout|setInterval)\s*\(\s*[^)\s]/;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const posix = (p: string): string => p.split(path.sep).join("/");
const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isKind = (v: unknown): v is TestTimeKind =>
  v === "real-time-wait" || v === "elapsed-time-assertion";
const isRule = (v: unknown): v is TestTimeRule => typeof v === "string" && RULES.has(v);
const isOpen = (t: Token | undefined): boolean => t?.kind === "punct" && "({[".includes(t.text);
const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
const gitOut = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    maxBuffer: 32 * 1024 * 1024,
  });
const norm = (raw: string): string => {
  const s = raw.trim().replace(/\s+/g, " ");
  return s.length > 160 ? `${s.slice(0, 157)}...` : s;
};
const keyOf = (
  e: Pick<TestTimeBaselineEntry, "file" | "scope" | "kind" | "rule" | "snippet">,
): string => JSON.stringify([e.file, e.scope, e.kind, e.rule, e.snippet]);
const sticky = (re: RegExp, src: string, i: number): string | undefined => (
  (re.lastIndex = i),
  re.exec(src)?.[0]
);

function helperFor(rule: TestTimeRule): string {
  if (rule === "effect-sleep")
    return "Use Effect TestClock.adjust(...) instead of Effect.sleep/Clock.sleep.";
  if (rule === "shell-sleep")
    return "Use explicit stdout/exit/file-barrier synchronization instead of shell sleep.";
  if (rule === "atomics-wait" || rule === "embedded-timer")
    return "Use explicit stdout/exit/file-barrier synchronization, vi.useFakeTimers(), or an injected nowMs clock instead.";
  if (rule === "set-timeout" || rule === "set-interval" || rule === "timers-promises")
    return "Use vi.useFakeTimers() + vi.advanceTimersByTime()/vi.setSystemTime(), an injected nowMs clock, or scenario .clock({ advanceMs }) instead.";
  return "Use an injected nowMs clock, vi.useFakeTimers() + vi.setSystemTime()/vi.advanceTimersByTime(), scenario .clock({ advanceMs }), or Effect TestClock.adjust(...) instead.";
}

function lexSlice(
  src: string,
  start: number,
  startLine: number,
  stopBrace: boolean,
): readonly [Token[], number, number] {
  const tokens: Token[] = [];
  let i = start;
  let line = startLine;
  let depth = 0;
  while (i < src.length) {
    const skipped = sticky(SKIP_RE, src, i);
    if (skipped !== undefined) {
      if (skipped.includes("\n")) line += skipped.split("\n").length - 1;
      i += skipped.length;
      continue;
    }
    const ch = src[i] ?? "";
    if (ch === "\n") {
      line += 1;
      i += 1;
    } else if (ch === "'" || ch === '"' || ch === "`") {
      const tokLine = line;
      const exprs: Token[][] = [];
      let text = "";
      for (i += 1; i < src.length;) {
        const c = src[i] ?? "";
        if (c === ch) {
          i += 1;
          break;
        }
        if (c === "\\") {
          const n = src[i + 1] ?? "";
          i += 2;
          if (n === "\n") line += 1;
          else text += n === "n" ? "\n" : n === "r" ? "\r" : n === "t" ? "\t" : n;
        } else if (ch === "`" && c === "$" && src[i + 1] === "{") {
          const [inner, endIdx, endLine] = lexSlice(src, i + 2, line, true);
          exprs.push(inner);
          text += `__EXPR__${"\n".repeat(endLine - line)}`;
          line = endLine;
          i = endIdx;
        } else {
          if (c === "\n") line += 1;
          text += c;
          i += 1;
        }
      }
      tokens.push(
        ch === "`"
          ? { kind: "template", text, line: tokLine, endLine: line, exprs }
          : { kind: "string", text, line: tokLine, endLine: line },
      );
    } else if (
      ch === "/" &&
      (tokens.at(-1) === undefined ||
        (tokens.at(-1)?.kind === "ident" && RE_KW.test(tokens.at(-1)?.text ?? "")) ||
        (tokens.at(-1)?.kind === "punct" && RE_PUNCT.has(tokens.at(-1)?.text ?? "")))
    ) {
      let j = i + 1;
      for (let cls = false; j < src.length && src[j] !== "\n"; j += 1) {
        if (src[j] === "\\") j += 1;
        else if (src[j] === "[") cls = true;
        else if (src[j] === "]") cls = false;
        else if (src[j] === "/" && !cls) break;
      }
      if (src[j] === "/") {
        for (j += 1; j < src.length && /[A-Za-z]/.test(src[j] ?? ""); j += 1);
        tokens.push({ kind: "regex", text: src.slice(i, j), line, endLine: line });
        i = j;
      } else {
        tokens.push({ kind: "punct", text: "/", line, endLine: line });
        i += 1;
      }
    } else if (stopBrace && (ch === "{" || ch === "}")) {
      if (ch === "{") depth += 1;
      else if (depth === 0) return [tokens, i + 1, line];
      else depth -= 1;
      tokens.push({ kind: "punct", text: ch, line, endLine: line });
      i += 1;
    } else {
      const num = sticky(NUM_RE, src, i);
      const id = num === undefined ? sticky(ID_RE, src, i) : undefined;
      const text = num ?? id ?? sticky(PUNCT_RE, src, i) ?? ch;
      const kind = num !== undefined ? "number" : id !== undefined ? "ident" : "punct";
      tokens.push({ kind, text, line, endLine: line });
      i += text.length;
    }
  }
  return [tokens, i, line];
}

function buildCloseOf(ts: readonly Token[]): ReadonlyMap<number, number> {
  const closeOf = new Map<number, number>();
  const stack: Array<readonly [string, number]> = [];
  for (const [i, t] of ts.entries()) {
    if (isOpen(t)) stack.push([t.text, i]);
    else if (t.kind === "punct" && ")}]".includes(t.text)) {
      const want = t.text === ")" ? "(" : t.text === "}" ? "{" : "[";
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s]?.[0] === want) {
          closeOf.set(stack[s]?.[1] ?? 0, i);
          stack.length = s;
          break;
        }
      }
    }
  }
  return closeOf;
}

function scanShellLines(
  lines: readonly (readonly [number, string])[],
  emit: EmitFn,
  checkJs: boolean,
): void {
  let hdEnd: string | undefined;
  let stripTabs = false;
  let buf: Array<readonly [number, string]> = [];
  for (const [line, text] of lines) {
    if (hdEnd !== undefined) {
      if ((stripTabs ? text.replace(/^\t+/, "") : text) === hdEnd) {
        if (buf.length > 0 && SH_SHEBANG.test(buf[0]?.[1].trim() ?? ""))
          scanShellLines(buf, emit, checkJs);
        hdEnd = undefined;
        buf = [];
      } else buf.push([line, text]);
      continue;
    }
    const hd = /<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/.exec(text);
    if (hd !== null) {
      stripTabs = hd[1] === "-";
      hdEnd = hd[2] ?? hd[3] ?? hd[4];
      buf = [];
    }
    const scrubbed = text
      .replace(/'[^']*'/g, " Q ")
      .replace(/"(?:\\.|[^"\\$]|\$(?!\())*"/g, " Q ")
      .replace(/#.*$/, "");
    for (const seg of scrubbed.split(/[;|&(){}`]|\$\(/)) {
      const cmd = seg
        .trim()
        .split(/\s+/)
        .find((w) => w.length > 0 && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !SH_PRE.test(w));
      if (cmd === "sleep" || cmd === "/bin/sleep" || cmd === "/usr/bin/sleep") {
        emit(line, "real-time-wait", "shell-sleep");
        break;
      }
    }
    if (checkJs && !/^\s*#/.test(text) && EMBED_TIMER.test(text))
      emit(line, "real-time-wait", "embedded-timer");
  }
}

function analyzeTokens(
  ts: readonly Token[],
  emit: EmitFn,
  stack: Map<string, VarKind>[],
  scopes?: ScopeSpan[],
): void {
  const closeOf = buildCloseOf(ts);
  const isP = (i: number, s: string): boolean => ts[i]?.kind === "punct" && ts[i]?.text === s;
  const isId = (i: number, s?: string): boolean =>
    ts[i]?.kind === "ident" && (s === undefined || ts[i]?.text === s);

  const stmtEnd = (start: number, limit: number, stopComma: boolean): number => {
    for (let i = start; i <= limit; i += 1) {
      const t = ts[i];
      if (t === undefined) break;
      if (isP(i, ";") || (stopComma && isP(i, ","))) return stopComma ? i - 1 : i;
      if (isOpen(t)) i = Math.min(limit, closeOf.get(i) ?? i);
      const cur = ts[i];
      const nxt = ts[i + 1];
      if (cur === undefined || nxt === undefined || nxt.line <= cur.endLine) continue;
      const cont =
        (cur.kind === "punct" && CONT_P.has(cur.text)) ||
        (nxt.kind === "punct" && CONT_P.has(nxt.text)) ||
        (nxt.kind === "ident" && CONT_K.test(nxt.text));
      if (!cont && (stopComma || isP(i, "}") || (nxt.kind === "ident" && STMT_KW.test(nxt.text))))
        return i;
    }
    return Math.min(limit, ts.length - 1);
  };

  if (scopes !== undefined && ts.length > 0) {
    const parseCall = (
      start: number,
      re: RegExp,
    ): readonly [string, number, number] | undefined => {
      const first = ts[start];
      if (first?.kind !== "ident" || !re.test(first.text)) return undefined;
      for (let i = start + 1; i < ts.length;) {
        if (isP(i, ".") && isId(i + 1)) {
          i += 2;
          if (!isP(i, "(")) continue;
          const c1 = closeOf.get(i);
          if (c1 === undefined) return undefined;
          if (!isP(c1 + 1, "(")) return [first.text, i, c1];
          const c2 = closeOf.get(c1 + 1);
          return c2 === undefined ? undefined : [first.text, c1 + 1, c2];
        }
        const c = isP(i, "(") ? closeOf.get(i) : undefined;
        return c === undefined ? undefined : [first.text, i, c];
      }
      return undefined;
    };
    const collect = (from: number, to: number): void => {
      for (let i = from; i <= to;) {
        const t = ts[i];
        if (t === undefined) break;
        if (isP(i, ";")) {
          i += 1;
          continue;
        }
        const desc = parseCall(i, /^(?:describe|suite)$/);
        if (desc !== undefined) {
          for (let j = desc[1] + 1; j < desc[2]; j += 1) {
            const c = isP(j, "{") ? closeOf.get(j) : undefined;
            if (c !== undefined && c < desc[2]) {
              collect(j + 1, c - 1);
              j = c;
            }
          }
          i = desc[2] + 1;
          continue;
        }
        const test = parseCall(i, /^(?:it|test)$/);
        const call = test ?? parseCall(i, /^(?:before|after)(?:Each|All)$/);
        if (call !== undefined) {
          const end = isP(call[2] + 1, ";") ? call[2] + 1 : call[2];
          const arg = ts[call[1] + 1];
          const title =
            arg?.kind === "string" || arg?.kind === "template"
              ? norm(arg.text)
              : `line ${String(t.line)}`;
          const name = test !== undefined ? `${call[0]}(${JSON.stringify(title)})` : call[0];
          scopes.push([name, t.line, ts[end]?.endLine ?? t.endLine]);
          i = end + 1;
          continue;
        }
        let cur = i;
        while (isId(cur, "export") || isId(cur, "default") || isId(cur, "async")) cur += 1;
        const kw = ts[cur]?.kind === "ident" ? ts[cur]?.text : undefined;
        if (kw === "function" || kw === "class") {
          const ni = isP(cur + 1, "*") ? cur + 2 : cur + 1;
          let b = ni + 1;
          while (b <= to && !isP(b, "{") && !isP(b, ";"))
            b = isP(b, "(") || isP(b, "[") ? (closeOf.get(b) ?? b) + 1 : b + 1;
          if (isP(b, "{")) {
            const c = closeOf.get(b) ?? to;
            scopes.push([
              `${kw} ${isId(ni) ? (ts[ni]?.text ?? "") : `anon@${String(t.line)}`}`,
              t.line,
              ts[c]?.endLine ?? t.endLine,
            ]);
            i = c + 1;
            continue;
          }
        }
        if (kw === "const" || kw === "let" || kw === "var") {
          const end = stmtEnd(i, to, false);
          if (isId(cur + 1))
            scopes.push([
              `${kw} ${ts[cur + 1]?.text ?? ""}`,
              t.line,
              ts[end]?.endLine ?? t.endLine,
            ]);
          i = end + 1;
          continue;
        }
        i = isOpen(t) ? (closeOf.get(i) ?? i) + 1 : i + 1;
      }
    };
    collect(0, ts.length - 1);
  }

  const lookupVar = (name: string): VarKind | undefined => {
    for (let k = stack.length - 1; k >= 0; k -= 1) {
      const v = stack[k]?.get(name);
      if (v !== undefined) return v;
    }
    return undefined;
  };
  const matchCall = (i: number, parts: readonly string[]): number | undefined => {
    let idx = isId(i) && GLOBALS.test(ts[i]?.text ?? "") && isP(i + 1, ".") ? i + 2 : i;
    for (const [k, part] of parts.entries()) {
      if (k > 0) {
        if (!isP(idx, ".")) return undefined;
        idx += 1;
      }
      if (!isId(idx, part)) return undefined;
      idx += 1;
    }
    return isP(idx, "(") ? closeOf.get(idx) : undefined;
  };
  const getTimeEnd = (dot: number): number | undefined =>
    isP(dot, ".") && (isId(dot + 1, "getTime") || isId(dot + 1, "valueOf")) && isP(dot + 2, "(")
      ? closeOf.get(dot + 2)
      : undefined;
  const matchClock = (
    i: number,
  ): readonly [number, "live-date" | "live-other" | "date" | "var-clock"] | undefined => {
    if (isP(i - 1, ".")) return undefined;
    const dn = matchCall(i, ["Date", "now"]);
    if (dn !== undefined) return [dn, "live-date"];
    const other =
      matchCall(i, ["performance", "now"]) ??
      matchCall(i, ["process", "hrtime"]) ??
      matchCall(i, ["process", "hrtime", "bigint"]);
    if (other !== undefined) return [other, "live-other"];
    if (isId(i, "new") && isId(i + 1, "Date") && isP(i + 2, "(") && closeOf.get(i + 2) === i + 3) {
      const mc = getTimeEnd(i + 4);
      return mc !== undefined ? [mc, "live-date"] : [i + 3, "date"];
    }
    if (!isId(i)) return undefined;
    const vk = lookupVar(ts[i]?.text ?? "");
    if (vk === "clock") return [i, "var-clock"];
    const mc = vk === "date" ? getTimeEnd(i + 1) : undefined;
    return mc !== undefined ? [mc, "var-clock"] : undefined;
  };
  const inspect = (from: number, to: number): readonly [boolean, VarKind] => {
    if (from > to) return [false, "other"];
    const direct = matchClock(from);
    if (direct !== undefined && direct[0] === to)
      return [direct[1] !== "date", direct[1] === "date" ? "date" : "clock"];
    let hasMinus = false;
    let hasTime = false;
    let hasElapsed = false;
    let topClock = false;
    for (let i = from, d = 0; i <= to; i += 1) {
      const t = ts[i];
      if (t === undefined) continue;
      if (isOpen(t)) d += 1;
      else if (t.kind === "punct" && ")}]".includes(t.text)) d = Math.max(0, d - 1);
      if (isP(i, "-")) hasMinus = true;
      const mc = matchClock(i);
      if (mc !== undefined && mc[1] !== "date") {
        hasTime = true;
        if (d === 0) topClock = true;
      }
      if (isId(i) && !isP(i - 1, ".") && lookupVar(t.text) === "elapsed") {
        hasElapsed = true;
        hasTime = true;
      }
    }
    return [
      hasTime,
      hasElapsed || (hasMinus && hasTime) ? "elapsed" : topClock ? "clock" : "other",
    ];
  };

  const clockEnds = new Map<number, "live-date" | "var-clock">();
  const isTimers = (k: number): boolean =>
    ts[k]?.kind === "string" && /^(?:node:)?timers\/promises$/.test(ts[k]?.text ?? "");
  for (let i = 0; i < ts.length; i += 1) {
    const t = ts[i];
    if (t === undefined) continue;
    if (isP(i, "{")) {
      stack.push(new Map<string, VarKind>());
      continue;
    }
    if (isP(i, "}")) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    if (t.kind === "string" || t.kind === "template") {
      const strLines: Array<readonly [number, string]> = t.text
        .split("\n")
        .map((text, idx) => [t.kind === "template" ? t.line + idx : t.line, text]);
      const trimmed = t.text.trimStart();
      const isShell = SH_SHEBANG.test(trimmed);
      if (isShell) scanShellLines(strLines, emit, false);
      if (isShell || trimmed.startsWith("#!") || CODE_STR.test(t.text)) {
        for (const [ln, text] of strLines)
          if (!/^\s*(?:\/\/|\*|#)/.test(text) && EMBED_TIMER.test(text))
            emit(ln, "real-time-wait", "embedded-timer");
      }
      if (t.exprs !== undefined) for (const expr of t.exprs) analyzeTokens(expr, emit, stack);
      continue;
    }
    const clk = matchClock(i);
    if (clk !== undefined && (clk[1] === "live-date" || clk[1] === "var-clock"))
      clockEnds.set(clk[0], clk[1]);
    if (
      (isId(i, "from") && isTimers(i + 1)) ||
      ((isId(i, "import") || isId(i, "require")) && isP(i + 1, "(") && isTimers(i + 2))
    ) {
      emit(t.line, "real-time-wait", "timers-promises");
      continue;
    }
    if (isId(i, "const") || isId(i, "let") || isId(i, "var")) {
      if (isId(i + 1)) {
        let eq = i + 2;
        if (isP(eq, ":")) {
          for (eq += 1; eq < ts.length && !isP(eq, "=") && !isP(eq, ";");)
            eq = isOpen(ts[eq]) ? (closeOf.get(eq) ?? eq) + 1 : eq + 1;
        }
        if (isP(eq, "="))
          stack
            .at(-1)
            ?.set(ts[i + 1]?.text ?? "", inspect(eq + 1, stmtEnd(eq + 1, ts.length - 1, true))[1]);
      } else if (isP(i + 1, "[")) {
        const bc = closeOf.get(i + 1);
        if (
          bc !== undefined &&
          isP(bc + 1, "=") &&
          matchCall(bc + 2, ["process", "hrtime"]) !== undefined
        ) {
          for (let j = i + 2; j < bc; j += 1)
            if (isId(j)) stack.at(-1)?.set(ts[j]?.text ?? "", "elapsed");
        }
      }
      continue;
    }
    if (isId(i) && isP(i + 1, "=") && !isP(i - 1, ".")) {
      const vk = inspect(i + 2, stmtEnd(i + 2, ts.length - 1, true))[1];
      const frame = stack.findLast((m) => m.has(t.text));
      if (frame !== undefined) frame.set(t.text, vk);
      else if (vk !== "other") stack.at(-1)?.set(t.text, vk);
    }
    if (isId(i, "setTimeout") || isId(i, "setInterval")) {
      const isGlobal = isP(i - 1, ".") && isId(i - 2) && GLOBALS.test(ts[i - 2]?.text ?? "");
      const bc = isP(i - 1, "{") || isP(i - 1, ",");
      const skip =
        (isP(i + 1, ":") && bc) ||
        (isP(i - 1, ".") && !isGlobal) ||
        (bc && !isP(i + 1, "(")) ||
        isId(i - 1, "function") ||
        isId(i - 1, "as");
      if (!skip)
        emit(t.line, "real-time-wait", t.text === "setTimeout" ? "set-timeout" : "set-interval");
      continue;
    }
    if (t.kind === "ident" && !isP(i - 1, ".")) {
      const hit = CALL_RULES.find(([parts]) => matchCall(i, parts) !== undefined);
      if (hit !== undefined) {
        emit(t.line, hit[1], hit[2]);
        continue;
      }
    }
    if (isP(i, "-") && i > 0) {
      const lhs = clockEnds.get(i - 1);
      const rhs = ts[i + 1];
      const rhsClk = matchClock(i + 1);
      const ok =
        lhs !== undefined &&
        rhs !== undefined &&
        rhs.kind !== "number" &&
        rhs.kind !== "string" &&
        ((rhsClk !== undefined && rhsClk[1] !== "date") ||
          (lhs === "live-date" && rhs.kind === "ident" && !/^[A-Z][A-Z0-9_]*$/.test(rhs.text)));
      if (ok) emit(t.line, "elapsed-time-assertion", "date-elapsed");
      continue;
    }
    if (isId(i, "expect") && !isP(i - 1, ".") && isP(i + 1, "(")) {
      const c = closeOf.get(i + 1);
      if (c === undefined) continue;
      let firstEnd = c - 1;
      for (let j = i + 2, d = 0; j < c; j += 1) {
        if (isOpen(ts[j])) d += 1;
        else if (ts[j]?.kind === "punct" && ")}]".includes(ts[j]?.text ?? "")) d -= 1;
        else if (d === 0 && isP(j, ",")) {
          firstEnd = j - 1;
          break;
        }
      }
      const m =
        isP(c + 1, ".") && /^(?:not|resolves|rejects)$/.test(ts[c + 2]?.text ?? "") ? c + 3 : c + 1;
      const matcher = isP(m, ".") && isId(m + 1) ? ts[m + 1]?.text : undefined;
      if (
        matcher !== undefined &&
        MATCHERS.test(matcher) &&
        isP(m + 2, "(") &&
        inspect(i + 2, firstEnd)[0]
      ) {
        emit(t.line, "elapsed-time-assertion", "expect-elapsed");
      }
    }
  }
}

export function scanTestFile(file: string, content: string): readonly TestTimeScanHit[] {
  const normFile = posix(file);
  const rawLines = content.split(/\r?\n/);
  const hits: TestTimeScanHit[] = [];
  const scopes: ScopeSpan[] = [];
  const emit: EmitFn = (line, kind, rule) => {
    let best: ScopeSpan | undefined;
    for (const s of scopes)
      if (line >= s[1] && line <= s[2] && (best === undefined || s[2] - s[1] <= best[2] - best[1]))
        best = s;
    const [scope, scopeStartLine, scopeEndLine] = best ?? ["file", 1, Math.max(1, rawLines.length)];
    hits.push({
      file: normFile,
      line,
      scope,
      scopeStartLine,
      scopeEndLine,
      kind,
      rule,
      snippet: norm(rawLines[line - 1] ?? ""),
      helper: helperFor(rule),
    });
  };
  if (normFile.endsWith(".sh")) {
    scanShellLines(
      rawLines.map((text, idx): readonly [number, string] => [idx + 1, text]),
      emit,
      true,
    );
    return hits;
  }
  const [tokens] = lexSlice(content, 0, 1, false);
  analyzeTokens(tokens, emit, [new Map<string, VarKind>()], scopes);
  return hits;
}

const lsDir = (d: string) => tryOr(() => fs.readdirSync(d, { withFileTypes: true }), []);

function collectTestFiles(rootDir: string): readonly string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of lsDir(dir)) {
      if (e.name === "node_modules" || e.name === ".git") continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (e.isFile() && /\.(?:ts|mts|js|mjs)$/.test(e.name))
        out.push(posix(path.relative(rootDir, full)));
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
    const extra = Object.keys(item).filter(
      (k) => !/^(?:file|scope|kind|rule|snippet|count)$/.test(k),
    );
    if (extra.length > 0) bad(`${at} has unknown keys: ${extra.join(", ")}.`);
    const { file, scope, kind, rule, snippet, count } = item;
    if (
      !isStr(file) ||
      !isStr(scope) ||
      !isKind(kind) ||
      !isRule(rule) ||
      !isStr(snippet) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1
    ) {
      bad(`${at} has invalid fields.`);
      continue;
    }
    const entry: TestTimeBaselineEntry = { file, scope, kind, rule, snippet, count };
    const k = keyOf(entry);
    if (seen.has(k)) bad(`${at} duplicates an earlier entry.`);
    seen.add(k);
    const prev = parsed.at(-1);
    if (
      prev !== undefined &&
      (cmp(prev.file, file) ||
        cmp(prev.scope, scope) ||
        cmp(prev.kind, kind) ||
        cmp(prev.rule, rule) ||
        cmp(prev.snippet, snippet)) > 0
    ) {
      bad(`${label} entries must be sorted by (file, scope, kind, rule, snippet).`);
    }
    parsed.push(entry);
  }
  return valid ? parsed : undefined;
}

function parseDiffHunks(diff: string): ReadonlyMap<string, readonly DiffHunk[]> {
  const byFile = new Map<string, DiffHunk[]>();
  let cur: string | undefined;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      cur = line.slice(6);
      if (!byFile.has(cur)) byFile.set(cur, []);
    } else if (line.startsWith("+++ /dev/null")) cur = undefined;
    else if (cur !== undefined && line.startsWith("@@ ")) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m !== null) byFile.get(cur)?.push([Number(m[1]), m[2] === undefined ? 1 : Number(m[2])]);
    }
  }
  return byFile;
}

const overlapsDiff = (start: number, end: number, hunks: readonly DiffHunk[]): boolean =>
  hunks.some(([s, c]) => (c === 0 ? s >= start && s < end : s <= end && s + c - 1 >= start));

export function checkTestTime(options?: CheckTestTimeOptions): readonly TestTimeFinding[] {
  const rootDir = path.resolve(options?.rootDir ?? ROOT);
  const findings: TestTimeFinding[] = [];
  const addErr = (
    file: string,
    message: string,
    m?: {
      readonly line?: number;
      readonly scope?: string;
      readonly kind?: TestTimeKind;
      readonly rule?: TestTimeRule;
    },
  ): void => {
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
  const rawBaseline: unknown =
    options?.baseline ??
    tryOr<unknown>(() => JSON.parse(fs.readFileSync(baselineFile, "utf8")), undefined);
  if (rawBaseline === undefined) {
    addErr(relBase, `Missing or unreadable baseline file "${relBase}".`);
    return findings;
  }
  const baseline = parseBaseline(rawBaseline, relBase, addErr);
  if (baseline === undefined) return findings;

  const rawBase =
    options?.base ??
    process.env["TEST_TIME_BASE"] ??
    tryOr(() => gitOut(rootDir, "merge-base", "origin/main", "HEAD").trim(), "");
  const base = rawBase.length > 0 ? rawBase : undefined;
  let baseBaseline: readonly TestTimeBaselineEntry[] | undefined;
  let diffByFile: ReadonlyMap<string, readonly DiffHunk[]> = new Map();
  if (base !== undefined) {
    const commit = tryOr(
      () => gitOut(rootDir, "rev-parse", "--verify", `${base}^{commit}`).trim(),
      "",
    );
    if (commit.length === 0) {
      addErr(relBase, `Invalid TEST_TIME_BASE "${base}".`);
      return findings;
    }
    const spec = `${commit}:${relBase}`;
    if (tryOr(() => (gitOut(rootDir, "cat-file", "-e", spec), true), false)) {
      const prevRaw = tryOr<unknown>(() => JSON.parse(gitOut(rootDir, "show", spec)), undefined);
      baseBaseline = parseBaseline(prevRaw, `${base}:${relBase}`, addErr);
    }
    diffByFile = parseDiffHunks(
      tryOr(
        () => gitOut(rootDir, "diff", "-U0", "--no-renames", "--no-ext-diff", "--relative", commit),
        "",
      ),
    );
  }

  if (base !== undefined && baseBaseline !== undefined) {
    const baseCounts = new Map(baseBaseline.map((e) => [keyOf(e), e.count]));
    for (const e of baseline) {
      const prev = baseCounts.get(keyOf(e));
      const tag = `${e.file} (${e.scope}, ${e.rule})`;
      if (prev === undefined)
        addErr(
          relBase,
          `${relBase} may only shrink against ${base}: cannot add entry for ${tag}.`,
          e,
        );
      else if (e.count > prev)
        addErr(
          relBase,
          `${relBase} may only shrink against ${base}: count increased from ${String(prev)} to ${String(e.count)} for ${tag}.`,
          e,
        );
    }
  }

  const hitsByKey = new Map<string, TestTimeScanHit[]>();
  for (const rel of collectTestFiles(rootDir)) {
    for (const hit of scanTestFile(rel, fs.readFileSync(path.join(rootDir, rel), "utf8"))) {
      const k = keyOf(hit);
      const list = hitsByKey.get(k);
      if (list === undefined) hitsByKey.set(k, [hit]);
      else list.push(hit);
    }
  }
  const baseMap = new Map(baseline.map((e) => [keyOf(e), e]));

  for (const [k, keyHits] of hitsByKey) {
    const allowed = baseMap.get(k)?.count ?? 0;
    for (const [idx, h] of keyHits.entries()) {
      if (idx >= allowed) {
        addErr(h.file, `${h.kind} (${h.rule}) in ${h.scope}: "${h.snippet}". ${h.helper}`, h);
        continue;
      }
      const hunks = base === undefined ? undefined : diffByFile.get(h.file);
      if (hunks !== undefined && overlapsDiff(h.scopeStartLine, h.scopeEndLine, hunks)) {
        const span = `${String(h.scopeStartLine)}-${String(h.scopeEndLine)}`;
        const msg = `Baselined ${h.kind} (${h.rule}) in touched scope ${h.scope} (lines ${span}) against ${base}: "${h.snippet}". ${h.helper} Remove the entry from ${relBase} once migrated.`;
        addErr(h.file, msg, h);
      }
    }
  }

  for (const e of baseline) {
    const actual = hitsByKey.get(keyOf(e))?.length ?? 0;
    const tag = `${e.file} (${e.scope}, ${e.rule})`;
    if (actual === 0)
      addErr(
        relBase,
        `Stale baseline entry in ${relBase} for ${tag}: "${e.snippet}"; remove it.`,
        e,
      );
    else if (actual < e.count)
      addErr(
        relBase,
        `Stale baseline count in ${relBase} for ${tag}: found ${String(actual)}, baseline lists ${String(e.count)}; lower it.`,
        e,
      );
  }
  return findings;
}

const mainArg = process.argv[1];
if (mainArg !== undefined && path.resolve(mainArg) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== "--check") {
    process.stderr.write("Usage: node lint/check-test-time.ts --check\n");
    process.exitCode = 2;
  } else {
    const findings = checkTestTime({ rootDir: ROOT });
    for (const f of findings)
      process.stderr.write(
        `test-time[${f.line !== undefined ? `${f.file}:${String(f.line)}` : f.file}]: ${f.message}\n`,
      );
    if (findings.length > 0) process.exitCode = 1;
    else process.stdout.write("check-test-time: ok\n");
  }
}
