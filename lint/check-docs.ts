import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { API } from "typescript/unstable/sync";

export type DocsCheckName = "examples" | "coverage" | "cross-links" | "links" | "redirects";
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

interface ParsedMd {
  fences: { lang: string; content: string; startLine: number }[];
  headings: { level: number; raw: string; line: number }[];
  explicitAliases: Set<string>;
  anchors: Set<string>;
  links: { target: string; line: number; labelStart: number; labelEnd: number }[];
  inlineCodes: { code: string; line: number; linkTarget: string | undefined }[];
  releasePins: { version: string; line: number; inMarker: boolean }[];
  unclosedMarkerLine: number | undefined;
}

const DEFAULT_ROOT = path.resolve(import.meta.dirname, "..");
const EXPORTS_DTS = "installation/installation.d.mts";
const EXPORTS_DOC = "docs/reference/exports.md";
const URLS_FILE = "docs/urls.json";
const REDIRECTS_FILE = "docs/redirects.json";
const TS_LANGS = new Set(["ts", "typescript"]);
const NON_CODE_LANGS = new Set(
  "sh bash text json sql yaml toml console output pseudo mermaid".split(" "),
);
const RELEASE_RE = /github:aitoroses\/telar-guild@v([0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?)/g;
const EXPORT_RE = /^([A-Za-z_$][A-Za-z0-9_$]*)(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*(?:\([^)]*\))?$/;

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const toPosix = (p: string): string => p.split(path.sep).join("/");
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const resolveToolPath = (rootDir: string, rel: string): string =>
  fs.existsSync(path.join(rootDir, rel)) ? path.join(rootDir, rel) : path.join(DEFAULT_ROOT, rel);
const gitOut = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], { cwd, encoding: "utf8", stdio: "pipe" });
const tryOr = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};
const decodeSafe = (s: string): string => tryOr(() => decodeURIComponent(s), s);
const readJsonSafe = (p: string): unknown =>
  tryOr(() => JSON.parse(fs.readFileSync(p, "utf8")) as unknown, undefined);

function withTempDir<T>(prefix: string, run: (dir: string) => T): T {
  const dir = fs.mkdtempSync(path.join(tmpdir(), prefix));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function makeCollector(check: DocsCheckName): {
  out: DocsFinding[];
  fail: (file: string, message: string, line?: number) => void;
} {
  const out: DocsFinding[] = [];
  return {
    out,
    fail: (file, message, line) => {
      out.push(line === undefined ? { check, file, message } : { check, file, line, message });
    },
  };
}

function listMd(
  rootDir: string,
  relDir: string,
  exclude: readonly string[] = [],
): readonly string[] {
  const absDir = path.join(rootDir, relDir);
  if (!fs.existsSync(absDir)) return [];
  return fs
    .readdirSync(absDir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md"))
    .map((e) => toPosix(path.relative(rootDir, path.join(e.parentPath, e.name))))
    .filter((rel) => !exclude.some((p) => rel === p || rel.startsWith(`${p}/`)))
    .toSorted(cmp);
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .replace(
      /`([^`]*)`|\[([^\]]+)\]\([^)]+\)|<[^>]+>/g,
      (_, a?: string, b?: string) => a ?? b ?? "",
    )
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/ /g, "-");
}

function parseMarkdown(content: string): ParsedMd {
  const md: ParsedMd = {
    fences: [],
    headings: [],
    explicitAliases: new Set(),
    anchors: new Set(),
    links: [],
    inlineCodes: [],
    releasePins: [],
    unclosedMarkerLine: undefined,
  };
  const slugCounts = new Map<string, number>();
  let fence: { char: string; len: number; lang: string; startLine: number; body: string[] } | null =
    null;
  let markerLine: number | undefined;

  for (const [idx, line] of content.split(/\r?\n/).entries()) {
    const ln = idx + 1;
    if (line.includes("x-release-please-start-version")) markerLine = ln;
    else if (line.includes("x-release-please-end")) markerLine = undefined;
    for (const m of line.matchAll(RELEASE_RE)) {
      if (m[1] !== undefined)
        md.releasePins.push({ version: m[1], line: ln, inMarker: markerLine !== undefined });
    }
    if (fence !== null) {
      const close = line.match(/^\s*(`{3,}|~{3,})\s*$/)?.[1];
      if (close !== undefined && close[0] === fence.char && close.length >= fence.len) {
        md.fences.push({
          lang: fence.lang,
          content: fence.body.join("\n"),
          startLine: fence.startLine,
        });
        fence = null;
      } else fence.body.push(line);
      continue;
    }
    const open = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (open?.[1]?.[0] !== undefined) {
      const lang = (open[2] ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
      fence = { char: open[1][0], len: open[1].length, lang, startLine: ln, body: [] };
      continue;
    }
    for (const m of line.matchAll(/<a\s+id=["']([^"']+)["']\s*>/g)) {
      if (m[1] !== undefined) {
        md.explicitAliases.add(m[1]);
        md.anchors.add(m[1]);
      }
    }
    const h = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (h?.[1] !== undefined && h[2] !== undefined) {
      const base = slugifyHeading(h[2]);
      const n = slugCounts.get(base) ?? 0;
      slugCounts.set(base, n + 1);
      md.headings.push({ level: h[1].length, raw: h[2], line: ln });
      md.anchors.add(n === 0 ? base : `${base}-${String(n)}`);
    }

    const spans: { start: number; end: number; code: string }[] = [];
    const masked = line.replace(
      /(?<!\\)(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g,
      (full, _t, code: string, offset: number) => {
        spans.push({ start: offset, end: offset + full.length, code });
        return " ".repeat(full.length);
      },
    );
    const lineLinks: { target: string; line: number; labelStart: number; labelEnd: number }[] = [];
    for (const m of masked.matchAll(/!?\[([^\]]*)\]\((?:<([^>]+)>|([^)\s]+))(?:\s+[^)]*)?\)/g)) {
      const target = m[2] ?? m[3];
      if (target === undefined) continue;
      const labelStart = m.index + (m[0].startsWith("!") ? 2 : 1);
      lineLinks.push({ target, line: ln, labelStart, labelEnd: labelStart + (m[1]?.length ?? 0) });
    }
    const refMatch = masked.match(/^\s*\[[^\]]+\]:\s*(?:<([^>]+)>|([^\s]+))/);
    const refTarget = refMatch?.[1] ?? refMatch?.[2];
    if (refTarget !== undefined)
      lineLinks.push({ target: refTarget, line: ln, labelStart: -1, labelEnd: -1 });
    md.links.push(...lineLinks);
    for (const s of spans) {
      const hit = lineLinks.find(
        (l) => l.labelStart >= 0 && s.start >= l.labelStart && s.end <= l.labelEnd,
      );
      md.inlineCodes.push({ code: s.code, line: ln, linkTarget: hit?.target });
    }
  }
  md.unclosedMarkerLine = markerLine;
  return md;
}

const missingFile = (check: DocsCheckName, file: string): readonly DocsFinding[] => [
  { check, file, message: `Missing ${file}.` },
];
const parseFile = (rootDir: string, rel: string): ParsedMd =>
  parseMarkdown(fs.readFileSync(path.join(rootDir, rel), "utf8"));
const checkList = (rootDir: string): readonly string[] => [
  ...["README.md", "docs/README.md"].filter((f) => fs.existsSync(path.join(rootDir, f))),
  ...["docs/learn", "docs/how-to", "docs/reference"].flatMap((d) => listMd(rootDir, d)),
];

export function extractExportNames(dtsPath: string): readonly string[] {
  const abs = path.resolve(dtsPath);
  return withTempDir("guild-docs-exports-", (dir) => {
    const cfg = path.join(dir, "tsconfig.json");
    fs.writeFileSync(
      cfg,
      `{"compilerOptions":{"noEmit":true,"module":"NodeNext","moduleResolution":"NodeNext","skipLibCheck":true},"files":[${JSON.stringify(abs)}]}`,
    );
    const api = new API({ cwd: dir });
    let snap: ReturnType<API["updateSnapshot"]> | undefined;
    try {
      snap = api.updateSnapshot({ openProject: cfg });
      const proj = snap.getProject(cfg);
      const sf = proj?.program.getSourceFile(abs);
      if (proj === undefined || sf === undefined) throw new Error(`TS API failed to load ${abs}`);
      const mod = proj.checker.getSymbolAtLocation(sf);
      return mod === undefined
        ? []
        : proj.checker
            .getExportsOfModule(mod)
            .map((s) => s.name)
            .toSorted(cmp);
    } finally {
      snap?.dispose();
      api.close();
    }
  });
}

export function checkExamples(
  rootDir: string,
  options?: { readonly tsrsBin?: string },
): readonly DocsFinding[] {
  const { out, fail } = makeCollector("examples");
  const manifest = readJsonSafe(path.join(rootDir, ".release-please-manifest.json"));
  const version =
    isRecord(manifest) && typeof manifest["."] === "string" && manifest["."].length > 0
      ? manifest["."]
      : undefined;
  if (version === undefined) fail(".release-please-manifest.json", 'Missing version at ".".');

  const rp = readJsonSafe(path.join(rootDir, "release-please-config.json"));
  const pkgs = isRecord(rp) ? rp["packages"] : undefined;
  const extraFiles = isRecord(pkgs) && isRecord(pkgs["."]) ? pkgs["."]["extra-files"] : undefined;
  const tracked = new Set<string>();
  if (Array.isArray(extraFiles)) {
    for (const e of extraFiles) {
      if (typeof e === "string") tracked.add(e);
      else if (isRecord(e) && e["type"] === "generic" && typeof e["path"] === "string")
        tracked.add(e["path"]);
    }
  } else fail("release-please-config.json", "Missing extra-files.");

  const files = checkList(rootDir);
  const blocks: { name: string; file: string; startLine: number; content: string }[] = [];

  for (const rel of files) {
    const parsed = parseFile(rootDir, rel);
    if (parsed.unclosedMarkerLine !== undefined)
      fail(rel, "Unclosed release-please marker.", parsed.unclosedMarkerLine);
    let warned = false;
    for (const pin of parsed.releasePins) {
      if (version !== undefined && pin.version !== version)
        fail(rel, `Pin @v${pin.version} != manifest @v${version}.`, pin.line);
      if (!pin.inMarker) fail(rel, "Release pin outside x-release-please markers.", pin.line);
      if (!tracked.has(rel) && !warned) {
        warned = true;
        fail(rel, `Add ${rel} to release-please-config.json extra-files.`, pin.line);
      }
    }
    for (const f of parsed.fences) {
      if (f.lang.length === 0) fail(rel, "Unlabeled code fence.", f.startLine);
      else if (TS_LANGS.has(f.lang)) {
        const name = `ex-${String(blocks.length + 1).padStart(3, "0")}.ts`;
        blocks.push({ name, file: rel, startLine: f.startLine, content: f.content });
      } else if (!NON_CODE_LANGS.has(f.lang))
        fail(rel, `Unchecked fence language "${f.lang}".`, f.startLine);
    }
  }

  if (blocks.length === 0) return out;
  const dtsPath = path.join(rootDir, EXPORTS_DTS);
  if (!fs.existsSync(dtsPath)) return [...out, ...missingFile("examples", EXPORTS_DTS)];

  withTempDir("guild-docs-examples-", (dir) => {
    fs.symlinkSync(resolveToolPath(rootDir, "node_modules"), path.join(dir, "node_modules"), "dir");
    fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
    const paths =
      version === undefined
        ? {}
        : { [`github:aitoroses/telar-guild@v${version}`]: [path.resolve(dtsPath)] };
    const cfg = path.join(dir, "tsconfig.json");
    const co =
      '{"target":"ES2024","module":"NodeNext","moduleResolution":"NodeNext","strict":true,"noUncheckedIndexedAccess":true,"exactOptionalPropertyTypes":true,"moduleDetection":"force","noEmit":true,"skipLibCheck":true';
    fs.writeFileSync(
      cfg,
      `{"compilerOptions":${co},"paths":${JSON.stringify(paths)}},"include":["./*.ts"]}`,
    );
    const byName = new Map(blocks.map((b) => [b.name, b]));
    for (const b of blocks) fs.writeFileSync(path.join(dir, b.name), `${b.content}\n`);
    const tsrs = options?.tsrsBin ?? resolveToolPath(rootDir, "node_modules/.bin/tsrs");
    try {
      execFileSync(tsrs, ["--noEmit", "-p", cfg], { cwd: dir, encoding: "utf8", stdio: "pipe" });
    } catch (err: unknown) {
      const text = isRecord(err)
        ? `${typeof err["stdout"] === "string" ? err["stdout"] : ""}\n${typeof err["stderr"] === "string" ? err["stderr"] : ""}`.trim()
        : "";
      let matched = false;
      for (const diag of text.split(/\r?\n/)) {
        const m = diag.match(/^([^(\s]+)\((\d+),(\d+)\):\s*(.*)$/);
        const b = m?.[1] === undefined ? undefined : byName.get(path.basename(m[1]));
        if (b !== undefined && m?.[2] !== undefined && m[4] !== undefined) {
          matched = true;
          fail(b.file, m[4], b.startLine + Number(m[2]));
        }
      }
      if (!matched) fail(EXPORTS_DTS, text || "tsrs typecheck failed.");
    }
  });
  return out;
}

export function checkCoverage(rootDir: string): readonly DocsFinding[] {
  const { out, fail } = makeCollector("coverage");
  const dtsPath = path.join(rootDir, EXPORTS_DTS);
  if (!fs.existsSync(dtsPath)) return missingFile("coverage", EXPORTS_DTS);
  if (!fs.existsSync(path.join(rootDir, EXPORTS_DOC))) return missingFile("coverage", EXPORTS_DOC);
  const exports = new Set(extractExportNames(dtsPath));
  const seen = new Set<string>();
  for (const h of parseFile(rootDir, EXPORTS_DOC).headings) {
    if (h.level !== 2) continue;
    const name = h.raw.trim();
    if (seen.has(name)) fail(EXPORTS_DOC, `Duplicate entry "## ${name}".`, h.line);
    else if (seen.add(name) && !exports.has(name))
      fail(EXPORTS_DOC, `"${name}" not in ${EXPORTS_DTS}.`, h.line);
  }
  for (const name of exports) if (!seen.has(name)) fail(EXPORTS_DOC, `Missing "## ${name}" entry.`);
  return out;
}

function resolveDocLink(
  rootDir: string,
  fromRel: string,
  rawTarget: string,
): { relPath: string; anchor: string | undefined } | undefined {
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawTarget)) return undefined;
  const hash = rawTarget.indexOf("#");
  const filePart = decodeSafe(hash === -1 ? rawTarget : rawTarget.slice(0, hash));
  const anchor = hash === -1 ? undefined : decodeSafe(rawTarget.slice(hash + 1));
  const absFrom = path.join(rootDir, fromRel);
  const absTarget = filePart.length === 0 ? absFrom : path.resolve(path.dirname(absFrom), filePart);
  return { relPath: toPosix(path.relative(rootDir, absTarget)), anchor };
}

const hasLearnLink = (
  rootDir: string,
  rel: string,
  links: readonly { target: string }[],
): boolean =>
  links.some(
    (l) => resolveDocLink(rootDir, rel, l.target)?.relPath.startsWith("docs/learn/") === true,
  );

export function checkCrossLinks(rootDir: string): readonly DocsFinding[] {
  const { out, fail } = makeCollector("cross-links");
  const dtsPath = path.join(rootDir, EXPORTS_DTS);
  if (!fs.existsSync(dtsPath)) return missingFile("cross-links", EXPORTS_DTS);
  const exportSet = new Set(extractExportNames(dtsPath));

  for (const rel of [...listMd(rootDir, "docs/learn"), ...listMd(rootDir, "docs/how-to")]) {
    const parsed = parseFile(rootDir, rel);
    for (const s of parsed.inlineCodes) {
      const name = s.code.match(EXPORT_RE)?.[1];
      if (name === undefined || !exportSet.has(name)) continue;
      const expected = name.toLowerCase();
      const res =
        s.linkTarget === undefined ? undefined : resolveDocLink(rootDir, rel, s.linkTarget);
      if (res?.relPath !== EXPORTS_DOC || res.anchor !== expected) {
        fail(rel, `\`${s.code}\` must link to ${EXPORTS_DOC}#${expected}.`, s.line);
      }
    }
    if (rel.startsWith("docs/how-to/") && !hasLearnLink(rootDir, rel, parsed.links))
      fail(rel, "Guide must link to docs/learn/.");
  }

  for (const rel of listMd(rootDir, "docs/reference")) {
    const parsed = parseFile(rootDir, rel);
    if (rel === EXPORTS_DOC) {
      const h2s = parsed.headings.filter((h) => h.level === 2);
      for (const [i, cur] of h2s.entries()) {
        const nextLine = h2s[i + 1]?.line ?? Number.POSITIVE_INFINITY;
        const secLinks = parsed.links.filter((l) => l.line >= cur.line && l.line < nextLine);
        if (!hasLearnLink(rootDir, rel, secLinks))
          fail(rel, `Entry "## ${cur.raw}" must link to docs/learn/.`, cur.line);
      }
    } else if (!hasLearnLink(rootDir, rel, parsed.links))
      fail(rel, "Reference page must link to docs/learn/.");
  }
  return out;
}

export function checkLinks(rootDir: string): readonly DocsFinding[] {
  const { out, fail } = makeCollector("links");
  const files = [
    ...["README.md", "GLOSSARY.md"].filter((f) => fs.existsSync(path.join(rootDir, f))),
    ...listMd(rootDir, "docs"),
  ];
  const cache = new Map<string, ParsedMd>();
  const get = (rel: string): ParsedMd => {
    const p = cache.get(rel) ?? parseFile(rootDir, rel);
    cache.set(rel, p);
    return p;
  };
  for (const rel of files) {
    for (const { target, line } of get(rel).links) {
      const res = resolveDocLink(rootDir, rel, target);
      if (res === undefined) continue;
      const abs = path.join(rootDir, res.relPath);
      if (res.relPath.startsWith("..") || path.isAbsolute(res.relPath))
        fail(rel, `Link "${target}" escapes repo.`, line);
      else if (!fs.existsSync(abs)) fail(rel, `Broken link "${target}".`, line);
      else if (res.anchor !== undefined && res.anchor.length > 0) {
        if (fs.statSync(abs).isDirectory()) fail(rel, `Anchor on directory "${target}".`, line);
        else if (res.relPath.endsWith(".md") && !get(res.relPath).anchors.has(res.anchor))
          fail(rel, `Broken anchor "${target}".`, line);
      }
    }
  }
  return out;
}

export function generateUrlManifest(rootDir: string): DocsUrlsManifest {
  const pages = listMd(rootDir, "docs", ["docs/adr"]);
  const anchors = pages.flatMap((page) =>
    [...parseFile(rootDir, page).anchors].map((a) => `${page}#${a}`),
  );
  return { pages, anchors: anchors.toSorted(cmp) };
}

export function writeUrlManifest(rootDir: string): void {
  fs.writeFileSync(
    path.join(rootDir, URLS_FILE),
    `${JSON.stringify(generateUrlManifest(rootDir), null, 2)}\n`,
  );
}

const isStringList = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");
const isStringMap = (v: unknown): v is Readonly<Record<string, string>> =>
  isRecord(v) && Object.values(v).every((x) => typeof x === "string");
const asUrls = (v: unknown): DocsUrlsManifest | undefined =>
  isRecord(v) && isStringList(v["pages"]) && isStringList(v["anchors"])
    ? { pages: v["pages"], anchors: v["anchors"] }
    : undefined;
const asRedirects = (v: unknown): DocsRedirectsManifest | undefined =>
  isRecord(v) && isStringMap(v["pages"]) && isStringMap(v["anchors"])
    ? { pages: v["pages"], anchors: v["anchors"] }
    : undefined;
function followChain(
  start: string,
  map: Readonly<Record<string, string>>,
): { target: string; loop: boolean } {
  const seen = new Set<string>([start]);
  let cur = start;
  while (Object.hasOwn(map, cur)) {
    const next = map[cur];
    if (next === undefined) break;
    if (seen.has(next)) return { target: next, loop: true };
    seen.add(next);
    cur = next;
  }
  return { target: cur, loop: false };
}
const readGitJson = (rootDir: string, commit: string, relPath: string): unknown =>
  tryOr(() => JSON.parse(gitOut(rootDir, ["show", `${commit}:${relPath}`])) as unknown, undefined);

export function checkRedirects(rootDir: string, docsBase?: string): readonly DocsFinding[] {
  const { out, fail } = makeCollector("redirects");
  const generated = generateUrlManifest(rootDir);
  const pages = new Set(generated.pages);
  const anchors = new Set(generated.anchors);
  const exists = (t: string): boolean => (t.includes("#") ? anchors.has(t) : pages.has(t));

  const committed = asUrls(readJsonSafe(path.join(rootDir, URLS_FILE)));
  if (committed === undefined || JSON.stringify(committed) !== JSON.stringify(generated)) {
    fail(URLS_FILE, `${URLS_FILE} out of date; run --write-urls.`);
  }
  const redirects = asRedirects(readJsonSafe(path.join(rootDir, REDIRECTS_FILE)));
  if (redirects === undefined) {
    fail(REDIRECTS_FILE, `${REDIRECTS_FILE} missing or invalid.`);
    return out;
  }

  for (const kind of ["pages", "anchors"] as const) {
    for (const [from, to] of Object.entries(redirects[kind])) {
      const hash = from.indexOf("#");
      if (kind === "anchors" && (hash === -1 || hash === from.length - 1)) {
        fail(REDIRECTS_FILE, `Anchor key "${from}" needs #anchor.`);
        continue;
      }
      const { target, loop } = followChain(from, redirects[kind]);
      if (loop) fail(REDIRECTS_FILE, `${kind} redirect loop: "${from}" -> "${to}".`);
      else if (!exists(target))
        fail(REDIRECTS_FILE, `Dangling ${kind} redirect: "${from}" -> "${to}".`);
      else if (kind === "anchors") {
        const [fromPage = "", fromAnchor = ""] = from.split("#");
        const [tPage = "", tAnchor] = target.split("#");
        if (
          tAnchor !== undefined &&
          fromPage === tPage &&
          pages.has(fromPage) &&
          !parseFile(rootDir, fromPage).explicitAliases.has(fromAnchor)
        ) {
          fail(fromPage, `Same-page redirect "${from}" needs <a id="${fromAnchor}"></a>.`);
        }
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
    fail(REDIRECTS_FILE, `Invalid DOCS_BASE "${base}".`);
    return out;
  }

  const baseUrls = asUrls(readGitJson(rootDir, commit, URLS_FILE));
  if (baseUrls !== undefined) {
    for (const p of baseUrls.pages)
      if (!pages.has(p) && !Object.hasOwn(redirects.pages, p))
        fail(REDIRECTS_FILE, `Removed page "${p}" needs a redirect.`);
    for (const entry of baseUrls.anchors) {
      if (anchors.has(entry) || Object.hasOwn(redirects.anchors, entry)) continue;
      const [page = "", frag = ""] = entry.split("#");
      const r = Object.hasOwn(redirects.pages, page)
        ? followChain(page, redirects.pages)
        : undefined;
      if (
        r === undefined ||
        r.loop ||
        r.target.includes("#") ||
        !anchors.has(`${r.target}#${frag}`)
      ) {
        fail(REDIRECTS_FILE, `Removed anchor "${entry}" needs a redirect or <a id="${frag}"></a>.`);
      }
    }
  }
  const baseRedir = asRedirects(readGitJson(rootDir, commit, REDIRECTS_FILE));
  if (baseRedir !== undefined) {
    for (const k of ["pages", "anchors"] as const) {
      for (const key of Object.keys(baseRedir[k]))
        if (!Object.hasOwn(redirects[k], key))
          fail(REDIRECTS_FILE, `Deleted prior ${k} redirect "${key}".`);
    }
  }
  return out;
}

export function checkDocs(options?: CheckDocsOptions): readonly DocsFinding[] {
  const dir = path.resolve(options?.rootDir ?? DEFAULT_ROOT);
  const ex = options?.tsrsBin === undefined ? undefined : { tsrsBin: options.tsrsBin };
  return [
    ...checkExamples(dir, ex),
    ...checkCoverage(dir),
    ...checkCrossLinks(dir),
    ...checkLinks(dir),
    ...checkRedirects(dir, options?.docsBase),
  ];
}

function runCli(argv: readonly string[]): number {
  const mode = argv.length === 1 ? argv[0] : undefined;
  if (mode !== "--write-urls" && mode !== "--check") {
    process.stderr.write("Usage: node lint/check-docs.ts (--check | --write-urls)\n");
    return 2;
  }
  if (mode === "--write-urls") writeUrlManifest(DEFAULT_ROOT);
  else {
    const findings = checkDocs({ rootDir: DEFAULT_ROOT });
    if (findings.length > 0) {
      for (const f of findings)
        process.stderr.write(
          `docs[${f.check}] ${f.file}${f.line === undefined ? "" : `:${String(f.line)}`}: ${f.message}\n`,
        );
      return 1;
    }
  }
  const m = generateUrlManifest(DEFAULT_ROOT);
  process.stdout.write(
    `check-docs: ${mode === "--write-urls" ? `wrote ${URLS_FILE}` : "ok"} (${String(m.pages.length)} pages, ${String(m.anchors.length)} anchors)\n`,
  );
  return 0;
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exitCode = runCli(process.argv.slice(2));
