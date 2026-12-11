import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RULE_LIST = [
  "set-timeout",
  "set-interval",
  "timers-promises",
  "atomics-wait",
  "effect-sleep",
  "embedded-timer",
  "shell-sleep",
  "performance-now",
  "process-hrtime",
  "date-elapsed",
  "expect-elapsed",
] as const;

export type TestTimeKind = "real-time-wait" | "elapsed-time-assertion";
export type TestTimeRule = (typeof RULE_LIST)[number];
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
type VarKind = "clock" | "date" | "elapsed" | "other";
type TimerRule = "set-timeout" | "set-interval";
type EmitFn = (line: number, kind: TestTimeKind, rule: TestTimeRule) => void;
interface ScanCtx {
  readonly scopeOf: (line: number) => ScopeSpan;
  readonly aliases: Map<string, TimerRule>;
  readonly ns: Set<string>;
  readonly wins: Map<string, Array<readonly [number, number]>>;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_BASELINE = "lint/test-time-baseline.json";
const W = (s: string): ReadonlySet<string> => new Set(s.split(" "));
const RULES: ReadonlySet<string> = new Set(RULE_LIST);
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
const CMP_STOP = W(", ; ? : && || ?? = == != === !== =>");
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
const STR_RE = /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"/y;
const TPL_RE = /(?:[^`\\$]|\\[\s\S]|\$(?!\{))+/y;
const REGEX_RE = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[A-Za-z]*/y;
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
const keyOf = (e: Omit<TestTimeBaselineEntry, "count">): string =>
  JSON.stringify([e.file, e.scope, e.kind, e.rule, e.snippet]);
const sticky = (re: RegExp, src: string, i: number): string | undefined => {
  re.lastIndex = i;
  return re.exec(src)?.[0];
};
const lsDir = (d: string) => tryOr(() => fs.readdirSync(d, { withFileTypes: true }), []);
const unesc = (s: string): string =>
  s.replace(/\\([\s\S])/g, (_, n: string) =>
    n === "\n" ? "" : n === "n" ? "\n" : n === "r" ? "\r" : n === "t" ? "\t" : n,
  );
const countNl = (s: string): number => (s.includes("\n") ? s.split("\n").length - 1 : 0);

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
  const push = (kind: Token["kind"], text: string, tokLine = line, endLine = line): void => {
    tokens.push({ kind, text, line: tokLine, endLine });
  };
  while (i < src.length) {
    const skipped = sticky(SKIP_RE, src, i);
    if (skipped !== undefined) {
      line += countNl(skipped);
      i += skipped.length;
      continue;
    }
    const ch = src[i] ?? "";
    if (ch === "\n") {
      line += 1;
      i += 1;
    } else if (ch === "'" || ch === '"') {
      const raw = sticky(STR_RE, src, i) ?? ch;
      const nl = countNl(raw);
      push("string", unesc(raw.slice(1, -1)), line, line + nl);
      line += nl;
      i += raw.length;
    } else if (ch === "`") {
      const tokLine = line;
      const exprs: Token[][] = [];
      let text = "";
      for (i += 1; i < src.length && src[i] !== "`";) {
        const chunk = sticky(TPL_RE, src, i);
        if (chunk !== undefined) {
          line += countNl(chunk);
          text += unesc(chunk);
          i += chunk.length;
        } else if (src[i] === "$" && src[i + 1] === "{") {
          const [inner, endIdx, endLine] = lexSlice(src, i + 2, line, true);
          exprs.push(inner);
          text += `__EXPR__${"\n".repeat(endLine - line)}`;
          line = endLine;
          i = endIdx;
        } else text += src[i++] ?? "";
      }
      if (src[i] === "`") i += 1;
      tokens.push({ kind: "template", text, line: tokLine, endLine: line, exprs });
    } else if (
      ch === "/" &&
      (tokens.at(-1) === undefined ||
        (tokens.at(-1)?.kind === "ident" && RE_KW.test(tokens.at(-1)?.text ?? "")) ||
        (tokens.at(-1)?.kind === "punct" && RE_PUNCT.has(tokens.at(-1)?.text ?? "")))
    ) {
      const re = sticky(REGEX_RE, src, i);
      const text = re ?? "/";
      push(re !== undefined ? "regex" : "punct", text);
      i += text.length;
    } else if (stopBrace && (ch === "{" || ch === "}")) {
      if (ch === "{") depth += 1;
      else if (depth === 0) return [tokens, i + 1, line];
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
  return [tokens, i, line];
}

function buildCloseOf(ts: readonly Token[]): ReadonlyMap<number, number> {
  const closeOf = new Map<number, number>();
  const stack: Array<readonly [string, number]> = [];
  for (const [i, t] of ts.entries()) {
    if (isOpen(t)) stack.push([t.text, i]);
    else if (isClose(t)) {
      const want = t.text === ")" ? "(" : t.text === "}" ? "{" : "[";
      for (let s = stack.length - 1; s >= 0; s -= 1) {
        if (stack[s]?.[0] !== want) continue;
        closeOf.set(stack[s]?.[1] ?? 0, i);
        stack.length = s;
        break;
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
  let hd: [string, boolean, Array<readonly [number, string]>] | undefined;
  for (const [line, text] of lines) {
    if (hd !== undefined) {
      if ((hd[1] ? text.replace(/^\t+/, "") : text) === hd[0]) {
        if (hd[2].length > 0 && SH_SHEBANG.test(hd[2][0]?.[1].trim() ?? ""))
          scanShellLines(hd[2], emit, checkJs);
        hd = undefined;
      } else hd[2].push([line, text]);
      continue;
    }
    const m = /<<(-?)\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))/.exec(text);
    if (m !== null) hd = [m[2] ?? m[3] ?? m[4] ?? "", m[1] === "-", []];
    const clean = text
      .replace(/'[^']*'/g, " Q ")
      .replace(/"(?:\\.|[^"\\$]|\$(?!\())*"/g, " Q ")
      .replace(/#.*$/, "");
    for (const seg of clean.split(/[;|&(){}`]|\$\(/)) {
      const words = seg.trim().split(/\s+/);
      const cmd = words.find((w) => w && !/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) && !SH_PRE.test(w));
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
  ctx: ScanCtx,
  scopes?: ScopeSpan[],
): void {
  const closeOf = buildCloseOf(ts);
  const isP = (i: number, s: string): boolean => ts[i]?.kind === "punct" && ts[i]?.text === s;
  const isId = (i: number, s?: string): boolean =>
    ts[i]?.kind === "ident" && (s === undefined || ts[i]?.text === s);
  const scopeKey = (line: number): string => {
    const s = ctx.scopeOf(line);
    return `${String(s[1])}:${String(s[2])}`;
  };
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
      let i = start + 1;
      while (isP(i, ".") && isId(i + 1)) i += 2;
      if (!isP(i, "(")) return undefined;
      let c = closeOf.get(i);
      if (c !== undefined && isP(c + 1, "(")) {
        i = c + 1;
        c = closeOf.get(i);
      }
      return c === undefined ? undefined : [first.text, i, c];
    };
    const addSc = (name: string, t: Token, endIdx: number): void => {
      scopes.push([name, t.line, ts[endIdx]?.endLine ?? t.endLine]);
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
          addSc(test !== undefined ? `${call[0]}(${JSON.stringify(title)})` : call[0], t, end);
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
            const nm = isId(ni) ? (ts[ni]?.text ?? "") : `anon@${String(t.line)}`;
            addSc(`${kw} ${nm}`, t, c);
            i = c + 1;
            continue;
          }
        }
        if (kw === "const" || kw === "let" || kw === "var") {
          const end = stmtEnd(i, to, false);
          if (isId(cur + 1)) addSc(`${kw} ${ts[cur + 1]?.text ?? ""}`, t, end);
          i = end + 1;
          continue;
        }
        i = isOpen(t) ? (closeOf.get(i) ?? i) + 1 : i + 1;
      }
    };
    collect(0, ts.length - 1);

    const openWin = new Map<string, [number, boolean]>();
    for (let i = 0; i < ts.length; i += 1) {
      if (!isId(i, "vi") || isP(i - 1, ".") || !isP(i + 1, ".") || !isId(i + 2) || !isP(i + 3, "("))
        continue;
      const fn = ts[i + 2]?.text ?? "";
      const c = closeOf.get(i + 3);
      const sk = scopeKey(ts[i]?.line ?? 1);
      const w = openWin.get(sk);
      if (fn === "useFakeTimers" && c !== undefined) {
        if (!ts.slice(i + 4, c).some((x) => x.kind === "ident" && x.text === "shouldAdvanceTime"))
          openWin.set(sk, [i, false]);
      } else if (fn === "useRealTimers" && w !== undefined) {
        if (w[1]) pushMap(ctx.wins, sk, [w[0], i]);
        openWin.delete(sk);
      } else if (w !== undefined && FAKE_DRIVERS.test(fn)) w[1] = true;
    }
    for (const [sk, w] of openWin) if (w[1]) pushMap(ctx.wins, sk, [w[0], ts.length]);
  }

  const lookupVar = (name: string): VarKind | undefined =>
    stack.findLast((m) => m.has(name))?.get(name);
  const matchCall = (i: number, parts: readonly string[]): number | undefined => {
    let idx = isId(i) && GLOBALS.test(ts[i]?.text ?? "") && isP(i + 1, ".") ? i + 2 : i;
    for (let k = 0; k < parts.length; k += 1) {
      if (k > 0 && !isP(idx++, ".")) return undefined;
      if (!isId(idx++, parts[k])) return undefined;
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
  const inspect = (from: number, to: number): readonly [boolean, VarKind, boolean, boolean] => {
    if (from > to) return [false, "other", false, false];
    const d0 = matchClock(from);
    if (d0 !== undefined && d0[0] === to) {
      const dt = d0[1] === "date";
      return [!dt, dt ? "date" : "clock", d0[1] === "live-date", false];
    }
    let flags = 0; // 1=minus, 2=time, 4=elapsed, 8=topClock, 16=live, 32=plus, 64=ident
    for (let i = from, d = 0; i <= to; i += 1) {
      const t = ts[i];
      if (t === undefined) continue;
      if (isP(i, "{")) {
        i = closeOf.get(i) ?? i;
        continue;
      }
      if (isOpen(t)) d += 1;
      else if (isClose(t)) d = Math.max(0, d - 1);
      if (isP(i, "-") && ts[i + 1]?.kind !== "number") flags |= 1;
      if (isP(i, "+") && d === 0) flags |= 32;
      const mc = matchClock(i);
      if (mc !== undefined && mc[1] !== "date")
        flags |= 2 | (d === 0 ? 8 : 0) | (mc[1] === "live-date" ? 16 : 0);
      if (isId(i) && !isP(i - 1, ".")) {
        if (!/^[A-Z][A-Z0-9_]*$/.test(t.text)) flags |= 64;
        if (lookupVar(t.text) === "elapsed") flags |= 6;
      }
    }
    const kind: VarKind =
      (flags & 4) !== 0 || (flags & 3) === 3 ? "elapsed" : (flags & 8) !== 0 ? "clock" : "other";
    return [(flags & 2) !== 0, kind, (flags & 16) !== 0, (flags & 96) === 96];
  };
  const bindTimers = (from: number, to: number, sep: "as" | ":"): void => {
    for (let k = from; k < to; k += 1) {
      if (!isId(k) || isId(k, "type")) continue;
      const imp = ts[k]?.text ?? "";
      const ren = (sep === "as" ? isId(k + 1, "as") : isP(k + 1, ":")) && isId(k + 2);
      if (imp === "setTimeout" || imp === "setInterval")
        ctx.aliases.set(
          ren ? (ts[k + 2]?.text ?? "") : imp,
          imp === "setTimeout" ? "set-timeout" : "set-interval",
        );
      if (ren) k += 2;
    }
  };
  const scanBound = (start: number, dir: -1 | 1): number => {
    let k = start;
    for (let d = 0; k >= 0 && k < ts.length; k += dir) {
      const tk = ts[k];
      if (tk === undefined) break;
      if (dir === 1 ? isOpen(tk) : isClose(tk)) d += 1;
      else if (dir === 1 ? isClose(tk) : isOpen(tk)) {
        if (d === 0) break;
        d -= 1;
      } else if (
        d === 0 &&
        ((tk.kind === "punct" && CMP_STOP.has(tk.text)) ||
          (dir === -1 &&
            tk.kind === "ident" &&
            /^(?:return|throw|if|while|const|let|var|case)$/.test(tk.text)))
      )
        break;
    }
    return k - dir;
  };

  const clockEnds = new Map<number, "live-date" | "var-clock">();
  const dateLines = new Set<number>();
  const emitDate = (line: number): void => {
    if (dateLines.has(line)) return;
    dateLines.add(line);
    emit(line, "elapsed-time-assertion", "date-elapsed");
  };
  const isMod = (k: number, re: RegExp): boolean =>
    ts[k]?.kind === "string" && re.test(ts[k]?.text ?? "");
  const isModCall = (k: number, re: RegExp): boolean =>
    (isId(k, "require") || isId(k, "import")) && isP(k + 1, "(") && isMod(k + 2, re);
  const isTimerSrc = (k: number): boolean => {
    const s = isId(k, "await") ? k + 1 : k;
    return isModCall(s, /^(?:node:)?timers$/) || (isId(s) && GLOBALS.test(ts[s]?.text ?? ""));
  };
  const isFakeDriven = (idx: number): boolean =>
    (ctx.wins.get(scopeKey(ts[idx]?.line ?? 1)) ?? []).some(([s, e]) => idx > s && idx < e);

  for (let i = 0; i < ts.length; i += 1) {
    const t = ts[i];
    if (t === undefined) continue;
    if (isP(i, "{")) stack.push(new Map<string, VarKind>());
    else if (isP(i, "}")) {
      if (stack.length > 1) stack.pop();
    } else if (t.kind === "string" || t.kind === "template") {
      const strLines: Array<readonly [number, string]> = t.text
        .split("\n")
        .map((text, idx) => [t.kind === "template" ? t.line + idx : t.line, text]);
      const trimmed = t.text.trimStart();
      const isShell = SH_SHEBANG.test(trimmed);
      if (isShell) scanShellLines(strLines, emit, false);
      if (isShell || trimmed.startsWith("#!") || CODE_STR.test(t.text))
        for (const [ln, text] of strLines)
          if (!/^\s*(?:\/\/|\*|#)/.test(text) && EMBED_TIMER.test(text))
            emit(ln, "real-time-wait", "embedded-timer");
      if (t.exprs !== undefined) for (const expr of t.exprs) analyzeTokens(expr, emit, stack, ctx);
    } else if (isId(i, "import") && !isP(i + 1, "(") && !isId(i + 1, "type")) {
      let f = i + 1;
      while (f < ts.length && !isId(f, "from") && !isP(f, ";"))
        f = isOpen(ts[f]) ? (closeOf.get(f) ?? f) + 1 : f + 1;
      if (isId(f, "from") && isMod(f + 1, /^(?:node:)?timers$/)) {
        for (let j = i + 1; j < f; j += 1) {
          if (isP(j, "*") && isId(j + 1, "as") && isId(j + 2)) {
            ctx.ns.add(ts[j + 2]?.text ?? "");
            j += 2;
          } else if (isP(j, "{")) {
            const c = closeOf.get(j) ?? f;
            bindTimers(j + 1, c, "as");
            j = c;
          } else if (isId(j)) ctx.ns.add(ts[j]?.text ?? "");
        }
        i = f + 1;
      } else if (isId(f, "from") && isMod(f + 1, /^(?:node:)?timers\/promises$/)) {
        emit(ts[f]?.line ?? t.line, "real-time-wait", "timers-promises");
        i = f + 1;
      }
    } else if (isModCall(i, /^(?:node:)?timers\/promises$/)) {
      emit(t.line, "real-time-wait", "timers-promises");
    } else if (isId(i, "const") || isId(i, "let") || isId(i, "var")) {
      if (isId(i + 1)) {
        let eq = i + 2;
        if (isP(eq, ":"))
          for (eq += 1; eq < ts.length && !isP(eq, "=") && !isP(eq, ";");)
            eq = isOpen(ts[eq]) ? (closeOf.get(eq) ?? eq) + 1 : eq + 1;
        if (isP(eq, "=")) {
          const rs = isId(eq + 1, "await") ? eq + 2 : eq + 1;
          if (isModCall(rs, /^(?:node:)?timers$/)) ctx.ns.add(ts[i + 1]?.text ?? "");
          const vk = inspect(eq + 1, stmtEnd(eq + 1, ts.length - 1, true))[1];
          stack.at(-1)?.set(ts[i + 1]?.text ?? "", vk);
        }
      } else if (isP(i + 1, "{") || isP(i + 1, "[")) {
        const bc = closeOf.get(i + 1);
        if (bc !== undefined && isP(bc + 1, "=")) {
          if (isP(i + 1, "{") && isTimerSrc(bc + 2)) {
            bindTimers(i + 2, bc, ":");
            i = bc;
          } else if (isP(i + 1, "[") && matchCall(bc + 2, ["process", "hrtime"]) !== undefined)
            for (let j = i + 2; j < bc; j += 1)
              if (isId(j)) stack.at(-1)?.set(ts[j]?.text ?? "", "elapsed");
        }
      }
    } else {
      const clk = matchClock(i);
      if (clk !== undefined && (clk[1] === "live-date" || clk[1] === "var-clock"))
        clockEnds.set(clk[0], clk[1]);
      if (isId(i) && isP(i + 1, "=") && !isP(i - 1, ".")) {
        const vk = inspect(i + 2, stmtEnd(i + 2, ts.length - 1, true))[1];
        const frame = stack.findLast((m) => m.has(t.text));
        if (frame !== undefined) frame.set(t.text, vk);
        else if (vk !== "other") stack.at(-1)?.set(t.text, vk);
      }
      const aliasRule = t.kind === "ident" ? ctx.aliases.get(t.text) : undefined;
      if (aliasRule !== undefined || isId(i, "setTimeout") || isId(i, "setInterval")) {
        const prev2 = isP(i - 1, ".") && isId(i - 2) ? (ts[i - 2]?.text ?? "") : undefined;
        const isNs = prev2 !== undefined && ctx.ns.has(prev2);
        const bc = isP(i - 1, "{") || isP(i - 1, ",");
        const badProp = isP(i - 1, ".") && !isNs && !(prev2 !== undefined && GLOBALS.test(prev2));
        const skip =
          (isP(i + 1, ":") && bc) ||
          isId(i - 1, "function") ||
          isId(i - 1, "as") ||
          (aliasRule !== undefined
            ? isP(i - 1, ".")
            : badProp || (bc && !isP(i + 1, "(")) || (!isNs && isFakeDriven(i)));
        const rule = aliasRule ?? (t.text === "setTimeout" ? "set-timeout" : "set-interval");
        if (!skip) emit(t.line, "real-time-wait", rule);
      } else if (t.kind === "ident" && !isP(i - 1, ".")) {
        const hit = CALL_RULES.find(([parts]) => matchCall(i, parts) !== undefined);
        if (hit !== undefined) emit(t.line, hit[1], hit[2]);
        else if (t.text === "expect" && isP(i + 1, "(")) {
          const c = closeOf.get(i + 1);
          if (c === undefined) continue;
          let end = c - 1;
          for (let j = i + 2, d = 0; j < c; j += 1) {
            if (isOpen(ts[j])) d += 1;
            else if (isClose(ts[j])) d -= 1;
            else if (d === 0 && isP(j, ",")) {
              end = j - 1;
              break;
            }
          }
          const mod = isP(c + 1, ".") && /^(?:not|resolves|rejects)$/.test(ts[c + 2]?.text ?? "");
          const m = mod ? c + 3 : c + 1;
          const mt = isP(m, ".") && isId(m + 1) ? ts[m + 1]?.text : undefined;
          if (mt !== undefined && MATCHERS.test(mt) && isP(m + 2, "(") && inspect(i + 2, end)[0])
            emit(t.line, "elapsed-time-assertion", "expect-elapsed");
        }
      } else if (isP(i, "-") && i > 0) {
        const lhs = clockEnds.get(i - 1);
        const rhs = ts[i + 1];
        const rc = matchClock(i + 1);
        const isLiveVar =
          lhs === "live-date" && rhs?.kind === "ident" && !/^[A-Z][A-Z0-9_]*$/.test(rhs.text);
        if (
          lhs !== undefined &&
          rhs !== undefined &&
          rhs.kind !== "number" &&
          rhs.kind !== "string"
        )
          if ((rc !== undefined && rc[1] !== "date") || isLiveVar) emitDate(t.line);
      } else if (isP(i, "<") || isP(i, "<=") || isP(i, ">") || isP(i, ">=")) {
        const [lh, lk, ll, lo] = inspect(scanBound(i - 1, -1), i - 1);
        const [rh, rk, rl, ro] = inspect(i + 1, scanBound(i + 1, 1));
        if ((lh && rh) || lk === "elapsed" || rk === "elapsed" || (ll && ro) || (rl && lo))
          emitDate(t.line);
      }
    }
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
      if (line >= s[1] && line <= s[2] && (best === undefined || s[2] - s[1] <= best[2] - best[1]))
        best = s;
    return best ?? ["file", 1, Math.max(1, rawLines.length)];
  };
  const emit: EmitFn = (line, kind, rule) => {
    const [scope, scopeStartLine, scopeEndLine] = scopeOf(line);
    const snippet = norm(rawLines[line - 1] ?? "");
    const helper = helperFor(rule);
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
    const shLines = rawLines.map((text, idx): readonly [number, string] => [idx + 1, text]);
    scanShellLines(shLines, emit, true);
    return hits;
  }
  const [tokens] = lexSlice(content, 0, 1, false);
  const ctx: ScanCtx = { scopeOf, aliases: new Map(), ns: new Set(), wins: new Map() };
  analyzeTokens(tokens, emit, [new Map<string, VarKind>()], ctx, scopes);
  return hits;
}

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
    const okCount = typeof count === "number" && Number.isInteger(count) && count >= 1;
    const ok = isStr(file) && isStr(scope) && isKind(kind) && isRule(rule) && isStr(snippet);
    if (!ok || !okCount) {
      bad(`${at} has invalid fields.`);
      continue;
    }
    const entry: TestTimeBaselineEntry = { file, scope, kind, rule, snippet, count };
    const k = keyOf(entry);
    if (seen.has(k)) bad(`${at} duplicates an earlier entry.`);
    seen.add(k);
    const p = parsed.at(-1);
    const ord = p
      ? cmp(p.file, file) ||
        cmp(p.scope, scope) ||
        cmp(p.kind, kind) ||
        cmp(p.rule, rule) ||
        cmp(p.snippet, snippet)
      : 0;
    if (ord > 0) bad(`${label} entries must be sorted by (file, scope, kind, rule, snippet).`);
    parsed.push(entry);
  }
  return valid ? parsed : undefined;
}

function parseDiffHunks(diff: string): ReadonlyMap<string, readonly DiffHunk[]> {
  const byFile = new Map<string, DiffHunk[]>();
  let cur: string | undefined;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) cur = line.slice(6);
    else if (line.startsWith("+++ /dev/null")) cur = undefined;
    else if (cur !== undefined && line.startsWith("@@ ")) {
      const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m !== null) pushMap(byFile, cur, [Number(m[1]), m[2] === undefined ? 1 : Number(m[2])]);
    }
  }
  return byFile;
}

const overlapsDiff = (start: number, end: number, hunks: readonly DiffHunk[]): boolean =>
  hunks.some(([s, c]) => (c === 0 ? s >= start && s < end : s <= end && s + c - 1 >= start));

export function checkTestTime(options?: CheckTestTimeOptions): readonly TestTimeFinding[] {
  const rootDir = path.resolve(options?.rootDir ?? ROOT);
  const findings: TestTimeFinding[] = [];
  const git = (...args: string[]): string => tryOr(() => gitOut(rootDir, ...args), "");
  const addErr = (
    file: string,
    message: string,
    m?: Omit<TestTimeFinding, "file" | "message">,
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
    git("merge-base", "origin/main", "HEAD").trim();
  const base = rawBase.length > 0 ? rawBase : undefined;
  let baseBaseline: readonly TestTimeBaselineEntry[] | undefined;
  let diffByFile: ReadonlyMap<string, readonly DiffHunk[]> = new Map();
  if (base !== undefined) {
    const commit = git("rev-parse", "--verify", `${base}^{commit}`).trim();
    if (commit.length === 0) {
      addErr(relBase, `Invalid TEST_TIME_BASE "${base}".`);
      return findings;
    }
    const spec = `${commit}:${relBase}`;
    if (git("cat-file", "-t", spec).trim() === "blob") {
      const raw = tryOr<unknown>(() => JSON.parse(gitOut(rootDir, "show", spec)), undefined);
      baseBaseline = parseBaseline(raw, `${base}:${relBase}`, addErr);
    }
    diffByFile = parseDiffHunks(
      git("diff", "-U0", "--no-renames", "--no-ext-diff", "--relative", commit),
    );
  }

  if (base !== undefined && baseBaseline !== undefined) {
    const baseCounts = new Map(baseBaseline.map((e) => [keyOf(e), e.count]));
    const pfx = `${relBase} may only shrink against ${base}`;
    for (const e of baseline) {
      const prev = baseCounts.get(keyOf(e));
      const tag = `${e.file} (${e.scope}, ${e.rule})`;
      if (prev === undefined) addErr(relBase, `${pfx}: cannot add entry for ${tag}.`, e);
      else if (e.count > prev) {
        const msg = `${pfx}: count increased from ${String(prev)} to ${String(e.count)} for ${tag}.`;
        addErr(relBase, msg, e);
      }
    }
  }

  const hitsByKey = new Map<string, TestTimeScanHit[]>();
  for (const rel of collectTestFiles(rootDir))
    for (const hit of scanTestFile(rel, fs.readFileSync(path.join(rootDir, rel), "utf8")))
      pushMap(hitsByKey, keyOf(hit), hit);
  const baseMap = new Map(baseline.map((e) => [keyOf(e), e]));

  for (const [k, keyHits] of hitsByKey) {
    const allowed = baseMap.get(k)?.count ?? 0;
    for (const [idx, h] of keyHits.entries()) {
      if (idx >= allowed)
        addErr(h.file, `${h.kind} (${h.rule}) in ${h.scope}: "${h.snippet}". ${h.helper}`, h);
      else {
        const hunks = base === undefined ? undefined : diffByFile.get(h.file);
        if (hunks !== undefined && overlapsDiff(h.scopeStartLine, h.scopeEndLine, hunks)) {
          const span = `${String(h.scopeStartLine)}-${String(h.scopeEndLine)}`;
          const msg = `Baselined ${h.kind} (${h.rule}) in touched scope ${h.scope} (lines ${span}) against ${base}: "${h.snippet}". ${h.helper} Remove the entry from ${relBase} once migrated.`;
          addErr(h.file, msg, h);
        }
      }
    }
  }

  for (const e of baseline) {
    const actual = hitsByKey.get(keyOf(e))?.length ?? 0;
    const tag = `${e.file} (${e.scope}, ${e.rule})`;
    if (actual === 0) {
      const msg = `Stale baseline entry in ${relBase} for ${tag}: "${e.snippet}"; remove it.`;
      addErr(relBase, msg, e);
    } else if (actual < e.count) {
      const msg = `Stale baseline count in ${relBase} for ${tag}: found ${String(actual)}, baseline lists ${String(e.count)}; lower it.`;
      addErr(relBase, msg, e);
    }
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
    for (const f of findings) {
      const loc = f.line !== undefined ? `${f.file}:${String(f.line)}` : f.file;
      process.stderr.write(`test-time[${loc}]: ${f.message}\n`);
    }
    if (findings.length > 0) process.exitCode = 1;
    else process.stdout.write("check-test-time: ok\n");
  }
}
