import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { API } from "typescript/unstable/sync";

export type DocsCheckName =
  | "examples"
  | "coverage"
  | "cross-links"
  | "links"
  | "redirects"
  | "release-format";
export interface DocsFinding {
  readonly check: DocsCheckName;
  readonly file: string;
  readonly line?: number;
  readonly message: string;
}
export interface DocsUrlsManifest {
  readonly pages: readonly string[];
  readonly anchors: readonly string[];
}
export interface DocsRedirectsManifest {
  readonly pages: Readonly<Record<string, string>>;
  readonly anchors: Readonly<Record<string, string>>;
}
export interface CheckDocsOptions {
  readonly rootDir?: string;
  readonly docsBase?: string;
  readonly tsrsBin?: string;
}
type StrMap = Readonly<Record<string, string>>;
type Link = [string, number, boolean];
interface ParsedMd {
  fences: [string, string, number, boolean][];
  headings: [number, string, number][];
  aliases: Set<string>;
  anchors: Set<string>;
  links: Link[];
  codes: [string, number, string | undefined][];
  pins: [string, number, boolean][];
  unclosedMarker: number | undefined;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const DTS = "installation/installation.d.mts";
const EXPORTS_DOC = "docs/reference/exports.md";
const URLS_FILE = "docs/urls.json";
const REDIRECTS_FILE = "docs/redirects.json";
const KINDS = ["pages", "anchors"] as const;
const RELEASE_CONFIG = "release-please-config.json";
const RELEASE_PROBES = ["0.0.0", "999.999.999"] as const;
const RELEASE_VERSION_RE = /\d+\.\d+\.\d+(?:-[\w.]+)?(?:\+[-\w.]+)?/;
const RELEASE_MARKER_RE = /x-release-please-([\w-]+)/g;
const RELEASE_MARKERS = new Set(["start-version", "end", "version"]);
const JSONPATH_RE = /^\$(?:\.[A-Za-z_$][\w$-]*)+$/;
const TS_LANGS = new Set(["ts", "typescript"]);
const NON_CODE = new Set(
  "sh bash text json sql yaml toml console output pseudo mermaid".split(" "),
);
const PIN_RE = /github:aitoroses\/telar-guild@v([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/g;
const EXPORT_RE = /^([A-Za-z_$][A-Za-z0-9_$]*)(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\([^)]*\))?$/;
const PUNCT_RE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const TITLE_RE = /^(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\((?:\\[\s\S]|[^()\\])*\))/;
const REF_HEAD_RE = /^ {0,3}\[((?:\\[[\\\]]|[^[\]])+)\]:[ \t]*(?:\n[ \t]*)?/;
const CODE_RE = /^(`+)(?!`)([\s\S]+?)(?<!`)\1(?!`)/;
const TOK_SRC =
  String.raw`\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_` +
  "`{|}~])|(`+)(?!`)([\\s\\S]+?)(?<!`)\\2(?!`)|(`+)|<!--[\\s\\S]*?-->|<a\\s+[^>]*\\bid=[\"']([^\"']+)[\"'][^>]*>|<\\/?[A-Za-z][A-Za-z0-9-]*(?:\\s[^>]*)?\\/?>|!?\\[";
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const posix = (p: string): string => p.split(path.sep).join("/");
const isRec = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const tool = (r: string, p: string): string =>
  fs.existsSync(path.join(r, p)) ? path.join(r, p) : path.join(ROOT, p);
const gitOut = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: "pipe" });
const tryOr = <T>(fn: () => T, fb: T): T => {
  try {
    return fn();
  } catch {
    return fb;
  }
};
const dec = (s: string): string => tryOr(() => decodeURIComponent(s), s);
const readJson = (p: string): unknown =>
  tryOr(() => JSON.parse(fs.readFileSync(p, "utf8")) as unknown, undefined);
const isEsc = (s: string, i: number): boolean => s[i] === "\\" && PUNCT_RE.test(s[i + 1] ?? "");
const unesc = (s: string): string => s.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
const normRef = (s: string): string => s.trim().replace(/\s+/g, " ").toLowerCase();
const ws = (s: string, i: number, re: RegExp): number =>
  i + (s.slice(i).match(re)?.[0].length ?? 0);
const nls = (s: string, end: number): number => s.slice(0, end).split("\n").length - 1;
const withTmp = <T>(prefix: string, run: (dir: string) => T): T => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const listMd = (root: string, rel: string, ex: readonly string[] = []): readonly string[] => {
  const abs = path.join(root, rel);
  if (!fs.existsSync(abs)) return [];
  return fs
    .readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => posix(path.relative(root, path.join(e.parentPath, e.name))))
    .filter((f) => !ex.some((p) => f === p || f.startsWith(`${p}/`)))
    .toSorted(cmp);
};
const titleEnd = (s: string, p: number): number => {
  const m = s.slice(p).match(TITLE_RE);
  return m !== null && !/\n[ \t]*\n/.test(m[0]) ? p + m[0].length : -1;
};
function parseDest(src: string, pos: number): [string, number] | undefined {
  if (src[pos] === "<") {
    const m = src.slice(pos).match(/^<((?:\\[^\n]|[^<>\\\n])*)>/);
    return m?.[1] === undefined ? undefined : [unesc(m[1]), pos + m[0].length];
  }
  let j = pos;
  let d = 0;
  for (; j < src.length; j++) {
    if (isEsc(src, j)) j++;
    else if (src.charCodeAt(j) <= 0x20 || src.charCodeAt(j) === 0x7f) break;
    else if (src[j] === "(") d++;
    else if (src[j] === ")" && --d < 0) return j > pos ? [unesc(src.slice(pos, j)), j] : undefined;
  }
  return d === 0 && j > pos ? [unesc(src.slice(pos, j)), j] : undefined;
}
function closeBr(src: string, open: number, nested: boolean): number {
  let d = 0;
  for (let j = open + 1; j < src.length; j++) {
    if (isEsc(src, j)) j++;
    else if (nested && src[j] === "`") {
      const m = src.slice(j).match(CODE_RE);
      if (m !== null) j += m[0].length - 1;
      else while (src[j + 1] === "`") j++;
    } else if (src[j] === "[") {
      if (!nested) return -1;
      d++;
    } else if (src[j] === "]" && --d < 0) return j;
  }
  return -1;
}
function parseRefDef(
  lines: readonly string[],
  start: number,
): [string, string, number] | undefined {
  if (!/^ {0,3}\[/.test(lines[start] ?? "")) return undefined;
  let k = start + 1;
  while (k < lines.length && k - start < 8 && /\S/.test(lines[k] ?? "")) k++;
  const chunk = lines.slice(start, k).join("\n");
  const head = chunk.match(REF_HEAD_RE);
  if (head?.[1] === undefined || head[1].length > 999 || !/\S/.test(head[1])) return undefined;
  const dest = parseDest(chunk, head[0].length);
  if (dest === undefined) return undefined;
  const after = ws(chunk, dest[1], /^[ \t]*/);
  const eol = (x: number): boolean => x === chunk.length || chunk[x] === "\n";
  const tp = after > dest[1] ? after : chunk[after] === "\n" ? ws(chunk, after + 1, /^[ \t]*/) : -1;
  const te = tp === -1 ? -1 : titleEnd(chunk, tp);
  const ta = te === -1 ? -1 : ws(chunk, te, /^[ \t]*/);
  const end = ta !== -1 && eol(ta) ? ta : eol(after) ? after : -1;
  return end === -1 ? undefined : [normRef(head[1]), dest[0], start + nls(chunk, end) + 1];
}
function parseInlines(
  src: string,
  ln0: number,
  refs: ReadonlyMap<string, string>,
  md?: ParsedMd,
  link?: string,
): string {
  const re = new RegExp(TOK_SRC, "gi");
  let pos = 0;
  let plain = "";
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    plain += src.slice(pos, m.index);
    const line = ln0 + nls(src, m.index);
    pos = re.lastIndex;
    if (m[1] !== undefined || m[4] !== undefined) plain += m[1] ?? m[4] ?? "";
    else if (m[3] !== undefined) {
      const r = m[3].replace(/\n/g, " ");
      const trim = r.length >= 2 && r[0] === " " && r.endsWith(" ") && /[^ ]/.test(r);
      const code = trim ? r.slice(1, -1) : r;
      md?.codes.push([code, line, link]);
      plain += code;
    } else if (m[5] !== undefined) {
      md?.aliases.add(m[5]);
      md?.anchors.add(m[5]);
    } else if (m[0].endsWith("[")) {
      const isImg = m[0].length === 2;
      const open = m.index + (isImg ? 1 : 0);
      const close = closeBr(src, open, true);
      const label = close !== -1 ? src.slice(open + 1, close) : "";
      let res: [string, number] | undefined;
      if (close !== -1 && src[close + 1] === "(") {
        const p0 = ws(src, close + 2, /^[ \t\n]*/);
        const dest = src[p0] === ")" ? (["", p0] as const) : parseDest(src, p0);
        if (dest !== undefined) {
          const p1 = ws(src, dest[1], /^[ \t\n]*/);
          const t = src[p1] === ")" ? p1 : p1 > dest[1] ? titleEnd(src, p1) : -1;
          const p2 = t === -1 ? -1 : ws(src, t, /^[ \t\n]*/);
          if (p2 !== -1 && src[p2] === ")") res = [dest[0], p2 + 1];
        }
      }
      if (close !== -1 && res === undefined) {
        const rc = src[close + 1] === "[" ? closeBr(src, close + 1, false) : -1;
        const key = rc === -1 || rc === close + 2 ? label : src.slice(close + 2, rc);
        const t = rc === -1 || rc - close - 2 <= 999 ? refs.get(normRef(key)) : undefined;
        if (t !== undefined) res = [t, (rc !== -1 ? rc : close) + 1];
      }
      if (res !== undefined) {
        md?.links.push([res[0], line, isImg]);
        plain += parseInlines(label, line, refs, md, isImg ? link : res[0]);
        pos = re.lastIndex = res[1];
      } else plain += m[0];
    }
  }
  return plain + src.slice(pos);
}
const slugPlain = (s: string): string => {
  const low = s.replace(/\r?\n/g, " ").trim().toLowerCase();
  return low.replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/ /g, "-");
};
export function slugifyHeading(text: string): string {
  return slugPlain(parseInlines(text, 1, new Map()));
}
function parseMarkdown(content: string): ParsedMd {
  const fences: [string, string, number, boolean][] = [];
  const headings: [number, string, number][] = [];
  const aliases = new Set<string>();
  const anchors = new Set<string>();
  const links: Link[] = [];
  const codes: [string, number, string | undefined][] = [];
  const pins: [string, number, boolean][] = [];
  const lines = content.split(/\r?\n/);
  let unclosedMarker: number | undefined;
  for (const [i, l] of lines.entries()) {
    if (l.includes("x-release-please-start-version")) unclosedMarker = i + 1;
    else if (l.includes("x-release-please-end")) unclosedMarker = undefined;
    for (const m of l.matchAll(PIN_RE))
      if (m[1] !== undefined) pins.push([m[1], i + 1, unclosedMarker !== undefined]);
  }
  const md: ParsedMd = { fences, headings, aliases, anchors, links, codes, pins, unclosedMarker };
  const refs = new Map<string, string>();
  const blocks: [string, number, number, string][] = [];
  let para: [string, number][] = [];
  let canSetext = false;
  const flush = (lvl = 0): void => {
    if (para.length > 0) {
      const raw = lvl > 0 ? para.map((p) => p[0].trim()).join(" ") : "";
      blocks.push([para.map((p) => p[0]).join("\n"), para[0]?.[1] ?? 1, lvl, raw]);
    }
    para = [];
    canSetext = false;
  };
  let fence: [string, number, string, number, string[]] | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const ln = i + 1;
    if (fence !== null) {
      const c = line.match(/^\s*(`{3,}|~{3,})\s*$/)?.[1];
      if (c !== undefined && c[0] === fence[0] && c.length >= fence[1]) {
        md.fences.push([fence[2], fence[4].join("\n"), fence[3], false]);
        fence = null;
      } else fence[4].push(line);
      continue;
    }
    const open = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    const setext = para.length > 0 && canSetext ? line.match(/^ {0,3}(=+|-+)[ \t]*$/) : null;
    const atx = line.match(/^ {0,3}(#{1,6})(?:[ \t]+(.*?))??(?:[ \t]+#+)?[ \t]*$/);
    const ref = para.length === 0 ? parseRefDef(lines, i) : undefined;
    if (open?.[1]?.[0] !== undefined && !(open[1][0] === "`" && (open[2] ?? "").includes("`"))) {
      flush();
      const lang = (open[2] ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      fence = [open[1][0], open[1].length, lang, ln, []];
    } else if (setext?.[1] !== undefined) flush(setext[1][0] === "=" ? 1 : 2);
    else if (/^\s*$|^ {0,3}(?:(\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/.test(line)) flush();
    else if (atx?.[1] !== undefined) {
      flush();
      const raw = (atx[2] ?? "").trim();
      blocks.push([raw, ln, atx[1].length, raw]);
    } else if (ref !== undefined) {
      if (!refs.has(ref[0])) refs.set(ref[0], ref[1]);
      i = ref[2] - 1;
    } else {
      if (/^ {0,3}(?:>|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)|<!--)/.test(line)) flush();
      else if (para.length === 0) canSetext = true;
      para.push([line, ln]);
    }
  }
  flush();
  if (fence !== null) md.fences.push([fence[2], fence[4].join("\n"), fence[3], true]);
  const counts = new Map<string, number>();
  for (const [text, line, level, raw] of blocks) {
    const plain = parseInlines(text, line, refs, md);
    if (level === 0) continue;
    const base = slugPlain(plain);
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    md.headings.push([level, raw, line]);
    md.anchors.add(n === 0 ? base : `${base}-${String(n)}`);
  }
  return md;
}
const parseFile = (r: string, rel: string): ParsedMd =>
  parseMarkdown(fs.readFileSync(path.join(r, rel), "utf8"));
function mkOut(check: DocsCheckName): [DocsFinding[], (f: string, m: string, l?: number) => void] {
  const out: DocsFinding[] = [];
  return [
    out,
    (file, message, line) => {
      out.push(line === undefined ? { check, file, message } : { check, file, line, message });
    },
  ];
}
export function extractExportNames(dtsPath: string): readonly string[] {
  const abs = path.resolve(dtsPath);
  return withTmp("guild-docs-exports-", (dir) => {
    const cfg = path.join(dir, "tsconfig.json");
    const json = `{"compilerOptions":{"noEmit":true,"module":"NodeNext","moduleResolution":"NodeNext","skipLibCheck":true},"files":[${JSON.stringify(abs)}]}`;
    fs.writeFileSync(cfg, json);
    const api = new API({ cwd: dir });
    let snap: ReturnType<API["updateSnapshot"]> | undefined;
    try {
      snap = api.updateSnapshot({ openProject: cfg });
      const proj = snap.getProject(cfg);
      const sf = proj?.program.getSourceFile(abs);
      if (proj === undefined || sf === undefined) throw new Error(`TS API failed to load ${abs}`);
      const mod = proj.checker.getSymbolAtLocation(sf);
      const syms = mod === undefined ? [] : proj.checker.getExportsOfModule(mod);
      return syms.map((s) => s.name).toSorted(cmp);
    } finally {
      snap?.dispose();
      api.close();
    }
  });
}
interface ReleaseExtras {
  readonly generic: readonly string[];
  readonly json: readonly { readonly path: string; readonly jsonpath: string }[];
  readonly unsupported: readonly string[];
}
function releaseExtras(rootDir: string): ReleaseExtras | undefined {
  const rp = readJson(path.join(rootDir, RELEASE_CONFIG));
  const pkgs = isRec(rp) ? rp["packages"] : undefined;
  const extras = isRec(pkgs) && isRec(pkgs["."]) ? pkgs["."]["extra-files"] : undefined;
  if (!Array.isArray(extras)) return undefined;
  const generic: string[] = [];
  const json: { path: string; jsonpath: string }[] = [];
  const unsupported: string[] = [];
  for (const e of extras) {
    if (typeof e === "string") generic.push(e);
    else if (!isRec(e) || typeof e["path"] !== "string") unsupported.push(JSON.stringify(e));
    else if (e["type"] === "generic") generic.push(e["path"]);
    else if (e["type"] === "json" && typeof e["jsonpath"] === "string")
      json.push({ path: e["path"], jsonpath: e["jsonpath"] });
    else unsupported.push(e["path"]);
  }
  return { generic, json, unsupported };
}
export function rewriteRelease(content: string, version: string): string {
  let inBlock = false;
  return content
    .split(/\r?\n/)
    .map((l) => {
      if (l.includes("x-release-please-version")) return l.replace(RELEASE_VERSION_RE, version);
      if (!inBlock) {
        inBlock = l.includes("x-release-please-start-version");
        return l;
      }
      inBlock = !l.includes("x-release-please-end");
      return l.replace(RELEASE_VERSION_RE, version);
    })
    .join("\n");
}
function rewriteJson(content: string, jsonpath: string, version: string): string {
  const keys = jsonpath.split(".").slice(1);
  const root: unknown = JSON.parse(content);
  let obj = root;
  for (const k of keys.slice(0, -1)) obj = isRec(obj) ? obj[k] : undefined;
  const last = keys.at(-1);
  if (!isRec(obj) || last === undefined) throw new Error(`No ${jsonpath}.`);
  (obj as Record<string, unknown>)[last] = version;
  const indent = content.match(/^[{[]\r?\n([ \t]+)/)?.[1] ?? "";
  return JSON.stringify(root, null, indent) + (content.endsWith("\n") ? "\n" : "");
}
export function checkReleaseFormat(rootDir: string): readonly DocsFinding[] {
  const [out, fail] = mkOut("release-format");
  const extras = releaseExtras(rootDir);
  if (extras === undefined) return out;
  for (const u of extras.unsupported) fail(RELEASE_CONFIG, `Unsupported extra-file type: ${u}.`);
  const files: [string, (c: string, v: string) => string][] = [];
  for (const rel of extras.generic) {
    if (!fs.existsSync(path.join(rootDir, rel))) continue;
    files.push([rel, rewriteRelease]);
    for (const [i, l] of fs.readFileSync(path.join(rootDir, rel), "utf8").split("\n").entries())
      for (const m of l.matchAll(RELEASE_MARKER_RE))
        if (!RELEASE_MARKERS.has(m[1] ?? ""))
          fail(rel, `Unsupported release-please marker "${m[0]}".`, i + 1);
  }
  for (const { path: rel, jsonpath } of extras.json) {
    if (!fs.existsSync(path.join(rootDir, rel))) continue;
    if (JSONPATH_RE.test(jsonpath)) files.push([rel, (c, v) => rewriteJson(c, jsonpath, v)]);
    else fail(RELEASE_CONFIG, `Unsupported jsonpath "${jsonpath}" for ${rel}.`);
  }
  if (files.length === 0) return out;
  withTmp("guild-docs-release-", (dir) => {
    const write = (rel: string, body: string): void => {
      fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, rel), body);
    };
    const rc = path.join(rootDir, ".oxfmtrc.json");
    if (fs.existsSync(rc)) fs.copyFileSync(rc, path.join(dir, ".oxfmtrc.json"));
    const rewritten = new Map<string, (c: string, v: string) => string>();
    for (const [rel, rewrite] of files) {
      const src = fs.readFileSync(path.join(rootDir, rel), "utf8");
      try {
        for (const [i, v] of RELEASE_PROBES.entries())
          write(`p${String(i)}/${rel}`, rewrite(src, v));
        write(`base/${rel}`, src);
        rewritten.set(rel, rewrite);
      } catch (err: unknown) {
        fail(rel, `Release rewrite failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const bin = tool(rootDir, "node_modules/.bin/oxfmt");
    try {
      execFileSync(bin, ["--write", "."], { cwd: dir, encoding: "utf8", stdio: "pipe" });
    } catch (err: unknown) {
      const s = (k: string): string => (isRec(err) && typeof err[k] === "string" ? err[k] : "");
      fail(RELEASE_CONFIG, `oxfmt failed: ${`${s("stdout")}\n${s("stderr")}`.trim()}`);
      return;
    }
    for (const [rel, rewrite] of rewritten) {
      const base = fs.readFileSync(path.join(dir, "base", rel), "utf8");
      for (const [i, v] of RELEASE_PROBES.entries()) {
        const want = rewrite(base, v).split("\n");
        const got = fs.readFileSync(path.join(dir, `p${String(i)}`, rel), "utf8").split("\n");
        const at = got.findIndex((l, j) => l !== want[j]);
        const line = at === -1 && got.length !== want.length ? got.length : at;
        if (line !== -1)
          fail(
            rel,
            `Release rewrite to v${v} reformats this line; keep version-bearing lines formatted the same at every version length.`,
            line + 1,
          );
      }
    }
  });
  return out;
}
export function checkExamples(
  rootDir: string,
  options?: { readonly tsrsBin?: string },
): readonly DocsFinding[] {
  const [out, fail] = mkOut("examples");
  const mf = readJson(path.join(rootDir, ".release-please-manifest.json"));
  const ver = isRec(mf) && typeof mf["."] === "string" && mf["."].length > 0 ? mf["."] : undefined;
  if (ver === undefined) fail(".release-please-manifest.json", 'Missing version at ".".');
  const extras = releaseExtras(rootDir);
  if (extras === undefined) fail(RELEASE_CONFIG, "Missing extra-files.");
  const tracked = new Set(extras?.generic);
  const roots = ["README.md", "docs/README.md"].filter((f) => fs.existsSync(path.join(rootDir, f)));
  const dirs = ["docs/learn", "docs/how-to", "docs/reference"];
  const blocks: [string, string, number, string][] = [];
  for (const rel of [...roots, ...dirs.flatMap((d) => listMd(rootDir, d))]) {
    const p = parseFile(rootDir, rel);
    if (p.unclosedMarker !== undefined)
      fail(rel, "Unclosed release-please marker.", p.unclosedMarker);
    let warned = false;
    for (const [v, ln, inM] of p.pins) {
      if (ver !== undefined && v !== ver) fail(rel, `Pin @v${v} != manifest @v${ver}.`, ln);
      if (!inM) fail(rel, "Release pin outside x-release-please markers.", ln);
      if (!tracked.has(rel) && !warned && (warned = true))
        fail(rel, `Add ${rel} to release-please-config.json extra-files.`, ln);
    }
    for (const [lang, body, ln, unclosed] of p.fences) {
      if (unclosed) fail(rel, "Unclosed code fence.", ln);
      if (lang.length === 0) fail(rel, "Unlabeled code fence.", ln);
      else if (TS_LANGS.has(lang))
        blocks.push([`ex-${String(blocks.length + 1).padStart(3, "0")}.ts`, rel, ln, body]);
      else if (!NON_CODE.has(lang)) fail(rel, `Unchecked fence language "${lang}".`, ln);
    }
  }
  if (blocks.length === 0) return out;
  const dts = path.join(rootDir, DTS);
  if (!fs.existsSync(dts)) {
    fail(DTS, `Missing ${DTS}.`);
    return out;
  }
  withTmp("guild-docs-examples-", (dir) => {
    fs.symlinkSync(tool(rootDir, "node_modules"), path.join(dir, "node_modules"), "dir");
    fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
    const paths =
      ver === undefined ? {} : { [`github:aitoroses/telar-guild@v${ver}`]: [path.resolve(dts)] };
    const cfg = path.join(dir, "tsconfig.json");
    const co =
      '{"target":"ES2024","module":"NodeNext","moduleResolution":"NodeNext","strict":true,"noUncheckedIndexedAccess":true,"exactOptionalPropertyTypes":true,"moduleDetection":"force","noEmit":true,"skipLibCheck":true';
    fs.writeFileSync(
      cfg,
      `{"compilerOptions":${co},"paths":${JSON.stringify(paths)}},"include":["./*.ts"]}`,
    );
    const byName = new Map(blocks.map((b) => [b[0], b]));
    for (const b of blocks) fs.writeFileSync(path.join(dir, b[0]), `${b[3]}\n`);
    const bin = options?.tsrsBin ?? tool(rootDir, "node_modules/.bin/tsrs");
    try {
      execFileSync(bin, ["--noEmit", "-p", cfg], { cwd: dir, encoding: "utf8", stdio: "pipe" });
    } catch (err: unknown) {
      const s = (k: string): string => (isRec(err) && typeof err[k] === "string" ? err[k] : "");
      const text = `${s("stdout")}\n${s("stderr")}`.trim();
      let matched = false;
      for (const diag of text.split(/\r?\n/)) {
        const m = diag.match(/^([^(\s]+)\((\d+),(\d+)\):\s*(.*)$/);
        const b = m?.[1] === undefined ? undefined : byName.get(path.basename(m[1]));
        if (b !== undefined && m?.[2] !== undefined && m[4] !== undefined && (matched = true))
          fail(b[1], m[4], b[2] + Number(m[2]));
      }
      if (!matched) fail(DTS, text || "tsrs typecheck failed.");
    }
  });
  return out;
}
export function checkCoverage(rootDir: string): readonly DocsFinding[] {
  const [out, fail] = mkOut("coverage");
  const dts = path.join(rootDir, DTS);
  if (!fs.existsSync(dts)) return [{ check: "coverage", file: DTS, message: `Missing ${DTS}.` }];
  if (!fs.existsSync(path.join(rootDir, EXPORTS_DOC)))
    return [{ check: "coverage", file: EXPORTS_DOC, message: `Missing ${EXPORTS_DOC}.` }];
  const exps = new Set(extractExportNames(dts));
  const seen = new Set<string>();
  for (const [lvl, raw, ln] of parseFile(rootDir, EXPORTS_DOC).headings) {
    if (lvl !== 2) continue;
    const n = raw.trim();
    if (seen.has(n)) fail(EXPORTS_DOC, `Duplicate entry "## ${n}".`, ln);
    else if (seen.add(n) && !exps.has(n)) fail(EXPORTS_DOC, `"${n}" not in ${DTS}.`, ln);
  }
  for (const n of exps) if (!seen.has(n)) fail(EXPORTS_DOC, `Missing "## ${n}" entry.`);
  return out;
}
const resLink = (
  r: string,
  from: string,
  raw: string,
): [string, string | undefined] | undefined => {
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return undefined;
  const h = raw.indexOf("#");
  const f = dec(h === -1 ? raw : raw.slice(0, h));
  const abs =
    f.length === 0 ? path.join(r, from) : path.resolve(path.dirname(path.join(r, from)), f);
  return [posix(path.relative(r, abs)), h === -1 ? undefined : dec(raw.slice(h + 1))];
};
const hasLearn = (r: string, rel: string, links: readonly Link[]): boolean =>
  links.some(([t, , img]) => !img && resLink(r, rel, t)?.[0].startsWith("docs/learn/") === true);
export function checkCrossLinks(rootDir: string): readonly DocsFinding[] {
  const [out, fail] = mkOut("cross-links");
  const dts = path.join(rootDir, DTS);
  if (!fs.existsSync(dts)) return [{ check: "cross-links", file: DTS, message: `Missing ${DTS}.` }];
  const exps = new Set(extractExportNames(dts));
  for (const rel of [...listMd(rootDir, "docs/learn"), ...listMd(rootDir, "docs/how-to")]) {
    const p = parseFile(rootDir, rel);
    for (const [code, ln, target] of p.codes) {
      const name = code.match(EXPORT_RE)?.[1];
      if (name === undefined || !exps.has(name)) continue;
      const exp = name.toLowerCase();
      const res = target === undefined ? undefined : resLink(rootDir, rel, target);
      if (res?.[0] !== EXPORTS_DOC || res[1] !== exp)
        fail(rel, `\`${code}\` must link to ${EXPORTS_DOC}#${exp}.`, ln);
    }
    if (rel.startsWith("docs/how-to/") && !hasLearn(rootDir, rel, p.links))
      fail(rel, "Guide must link to docs/learn/.");
  }
  for (const rel of listMd(rootDir, "docs/reference")) {
    const p = parseFile(rootDir, rel);
    if (rel === EXPORTS_DOC) {
      const h2s = p.headings.filter(([lvl]) => lvl === 2);
      for (const [i, [, raw, ln]] of h2s.entries()) {
        const next = h2s[i + 1]?.[2] ?? Number.POSITIVE_INFINITY;
        const sec = p.links.filter(([, l]) => l >= ln && l < next);
        if (!hasLearn(rootDir, rel, sec))
          fail(rel, `Entry "## ${raw}" must link to docs/learn/.`, ln);
      }
    } else if (!hasLearn(rootDir, rel, p.links))
      fail(rel, "Reference page must link to docs/learn/.");
  }
  return out;
}
export function checkLinks(rootDir: string): readonly DocsFinding[] {
  const [out, fail] = mkOut("links");
  const top = ["README.md", "GLOSSARY.md"].filter((f) => fs.existsSync(path.join(rootDir, f)));
  const cache = new Map<string, ParsedMd>();
  const get = (rel: string): ParsedMd => {
    const p = cache.get(rel) ?? parseFile(rootDir, rel);
    cache.set(rel, p);
    return p;
  };
  for (const rel of [...top, ...listMd(rootDir, "docs"), ...listMd(rootDir, "skills")]) {
    const skill = rel.startsWith("skills/") ? rel.split("/", 2).join("/") : undefined;
    for (const [target, ln] of get(rel).links) {
      const res = resLink(rootDir, rel, target);
      if (res === undefined) continue;
      const [relPath, anchor] = res;
      const abs = path.join(rootDir, relPath);
      if (relPath.startsWith("..") || path.isAbsolute(relPath))
        fail(rel, `Link "${target}" escapes repo.`, ln);
      else if (skill && relPath !== skill && !relPath.startsWith(`${skill}/`))
        fail(
          rel,
          `Link "${target}" points outside the installed skill. Link to a bundled guide or a public URL.`,
          ln,
        );
      else if (!fs.existsSync(abs)) fail(rel, `Broken link "${target}".`, ln);
      else if (anchor !== undefined && anchor.length > 0) {
        if (fs.statSync(abs).isDirectory()) fail(rel, `Anchor on directory "${target}".`, ln);
        else if (relPath.endsWith(".md") && !get(relPath).anchors.has(anchor))
          fail(rel, `Broken anchor "${target}".`, ln);
      }
    }
  }
  return out;
}
export function generateUrlManifest(rootDir: string): DocsUrlsManifest {
  const pages = listMd(rootDir, "docs", ["docs/adr"]);
  const anchors = pages.flatMap((p) => [...parseFile(rootDir, p).anchors].map((a) => `${p}#${a}`));
  return { pages, anchors: anchors.toSorted(cmp) };
}
export function writeUrlManifest(rootDir: string): void {
  const body = `${JSON.stringify(generateUrlManifest(rootDir), null, 2)}\n`;
  fs.writeFileSync(path.join(rootDir, URLS_FILE), body);
}
const isStrs = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const isMap = (v: unknown): v is StrMap =>
  isRec(v) && Object.values(v).every((x) => typeof x === "string");
function asPair<T>(v: unknown, g: (x: unknown) => x is T): { pages: T; anchors: T } | undefined {
  return isRec(v) && g(v["pages"]) && g(v["anchors"])
    ? { pages: v["pages"], anchors: v["anchors"] }
    : undefined;
}
function follow(start: string, map: StrMap): [string, boolean] {
  const seen = new Set<string>([start]);
  for (
    let cur = start, next = map[cur];
    Object.hasOwn(map, cur) && next !== undefined;
    cur = next, next = map[cur]
  ) {
    if (seen.has(next)) return [next, true];
    seen.add(next);
  }
  return [[...seen].at(-1) ?? start, false];
}
export function checkRedirects(rootDir: string, docsBase?: string): readonly DocsFinding[] {
  const [out, fail] = mkOut("redirects");
  const rfail = (m: string): void => fail(REDIRECTS_FILE, m);
  const gen = generateUrlManifest(rootDir);
  const pages = new Set(gen.pages);
  const anchors = new Set(gen.anchors);
  const exists = (t: string): boolean => (t.includes("#") ? anchors.has(t) : pages.has(t));
  const committed = asPair(readJson(path.join(rootDir, URLS_FILE)), isStrs);
  if (committed === undefined || JSON.stringify(committed) !== JSON.stringify(gen))
    fail(URLS_FILE, `${URLS_FILE} out of date; run --write-urls.`);
  const redir = asPair(readJson(path.join(rootDir, REDIRECTS_FILE)), isMap);
  if (redir === undefined) {
    rfail(`${REDIRECTS_FILE} missing or invalid.`);
    return out;
  }
  for (const kind of KINDS) {
    for (const [from, to] of Object.entries(redir[kind])) {
      const hash = from.indexOf("#");
      if (kind === "anchors" && (hash === -1 || hash === from.length - 1)) {
        rfail(`Anchor key "${from}" needs #anchor.`);
        continue;
      }
      const [target, loop] = follow(from, redir[kind]);
      if (loop) rfail(`${kind} redirect loop: "${from}" -> "${to}".`);
      else if (!exists(target)) rfail(`Dangling ${kind} redirect: "${from}" -> "${to}".`);
      else if (kind === "anchors") {
        const [fp = "", fa = ""] = from.split("#");
        const [tp = ""] = target.split("#");
        if (fp === tp && pages.has(fp) && !parseFile(rootDir, fp).aliases.has(fa))
          fail(fp, `Same-page redirect "${from}" needs <a id="${fa}"></a>.`);
      }
    }
  }
  const base = docsBase ?? process.env["DOCS_BASE"];
  if (base === undefined || base.length === 0) return out;
  const commit = tryOr(
    () => gitOut(rootDir, ["rev-parse", "--verify", `${base}^{commit}`]).trim(),
    "",
  );
  if (commit.length === 0) {
    rfail(`Invalid DOCS_BASE "${base}".`);
    return out;
  }
  const gitJ = (rel: string): unknown =>
    tryOr(() => JSON.parse(gitOut(rootDir, ["show", `${commit}:${rel}`])) as unknown, undefined);
  const baseUrls = asPair(gitJ(URLS_FILE), isStrs);
  if (baseUrls !== undefined) {
    for (const p of baseUrls.pages)
      if (!pages.has(p) && !Object.hasOwn(redir.pages, p))
        rfail(`Removed page "${p}" needs a redirect.`);
    for (const entry of baseUrls.anchors) {
      if (anchors.has(entry) || Object.hasOwn(redir.anchors, entry)) continue;
      const [page = "", frag = ""] = entry.split("#");
      const r = Object.hasOwn(redir.pages, page) ? follow(page, redir.pages) : undefined;
      if (r === undefined || r[1] || r[0].includes("#") || !anchors.has(`${r[0]}#${frag}`))
        rfail(`Removed anchor "${entry}" needs a redirect or <a id="${frag}"></a>.`);
    }
  }
  const baseRedir = asPair(gitJ(REDIRECTS_FILE), isMap);
  if (baseRedir !== undefined) {
    for (const k of KINDS)
      for (const key of Object.keys(baseRedir[k]))
        if (!Object.hasOwn(redir[k], key)) rfail(`Deleted prior ${k} redirect "${key}".`);
  }
  return out;
}
export function checkDocs(options?: CheckDocsOptions): readonly DocsFinding[] {
  const d = path.resolve(options?.rootDir ?? ROOT);
  return [
    ...checkExamples(d, options),
    ...checkCoverage(d),
    ...checkCrossLinks(d),
    ...checkLinks(d),
    ...checkRedirects(d, options?.docsBase),
    ...checkReleaseFormat(d),
  ];
}
const mainArg = process.argv[1];
if (mainArg !== undefined && path.resolve(mainArg) === fileURLToPath(import.meta.url)) {
  const mode = process.argv.length === 3 ? process.argv[2] : undefined;
  if (mode !== "--write-urls" && mode !== "--check") {
    process.stderr.write("Usage: node lint/check-docs.ts (--check | --write-urls)\n");
    process.exitCode = 2;
  } else {
    const out =
      mode === "--write-urls" ? (writeUrlManifest(ROOT), []) : checkDocs({ rootDir: ROOT });
    for (const f of out)
      process.stderr.write(
        `docs[${f.check}] ${f.file}${f.line === undefined ? "" : `:${String(f.line)}`}: ${f.message}\n`,
      );
    if (out.length > 0) process.exitCode = 1;
    else {
      const m = generateUrlManifest(ROOT);
      const lbl = mode === "--write-urls" ? `wrote ${URLS_FILE}` : "ok";
      process.stdout.write(
        `check-docs: ${lbl} (${String(m.pages.length)} pages, ${String(m.anchors.length)} anchors)\n`,
      );
    }
  }
}
