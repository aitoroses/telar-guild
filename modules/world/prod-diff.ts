/** Hard cap on production diff lines (additions + deletions) per built PR. */
export const MAX_PROD_LINES = 1000 as const;

export interface PrDiffFile {
  readonly filename: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly changes?: number;
}

export interface PrProdSizeOptions {
  readonly approvedSize: number;
  readonly hardCap?: number;
  readonly prNumber?: number | string;
  readonly generatedPatterns?: readonly string[];
  readonly nestedGitattributes?: Readonly<Record<string, string>>;
}

export interface PrProdSizeResult {
  readonly ok: boolean;
  readonly prodLines: number;
  readonly prodFiles: number;
  readonly totalLines: number;
  readonly limit: number;
  readonly approvedSize: number;
  readonly hardCap: number;
  readonly error?: string;
}

// Non-production path exclusions, kept in lockstep with PROD_LINES_COMMAND (ADR 0080).
const NON_PROD_PATH_PATTERNS: readonly RegExp[] = [
  /(?:^|\/)(?:tests|test|__tests__|scenarios)\//,
  /(?:\.test\.|\.spec\.|_test\.|-test\.)[^/]+$/,
  /(?:\.scenario\.json|\.md|\.lock|-lock\.ya?ml|-lock\.json)$/,
  /^docs\//,
  /(?:^|\/)(?:npm-shrinkwrap\.json|go\.sum)$/,
];

const normalizeRepoPath = (raw: string): string =>
  raw.replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "");

/** Ancestor directories of a repo-relative path, shallowest first (excluding repo root). */
export function ancestorDirs(filePath: string): readonly string[] {
  const parts = normalizeRepoPath(filePath).split("/");
  return Array.from({ length: Math.max(0, parts.length - 1) }, (_, i) =>
    parts.slice(0, i + 1).join("/"),
  );
}

const NON_ASCII_RE = /[^\x20-\x7e]/;
const hasWildcard = (pattern: string): boolean => pattern.includes("*") || pattern.includes("?");

/** Accept only ASCII patterns without quotes/escapes/classes/leading `!`/trailing `/` and standalone `**`. */
function isUnambiguousPattern(rawPattern: string): boolean {
  if (
    rawPattern.length === 0 ||
    rawPattern.startsWith("!") ||
    rawPattern.endsWith("/") ||
    /[[\]\\"]/.test(rawPattern) ||
    NON_ASCII_RE.test(rawPattern)
  ) {
    return false;
  }
  const trimmed = rawPattern.startsWith("/") ? rawPattern.slice(1) : rawPattern;
  return trimmed.length > 0 && trimmed.split("/").every((s) => !s.includes("**") || s === "**");
}

function globToRegExp(pattern: string): RegExp {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] ?? "";
    if (ch === "*" && pattern[i + 1] === "*") {
      out += pattern[i + 2] === "/" ? ((i += 2), "(?:.*/)?") : ((i += 1), ".*");
    } else if (ch === "*") {
      out += "[^/]*";
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += /[.+^${}()|\\]/.test(ch) ? `\\${ch}` : ch;
    }
  }
  return new RegExp(`${out}$`);
}

function matchesGitattributesPattern(filePath: string, rawPattern: string): boolean {
  const anchored = rawPattern.includes("/");
  const pattern = rawPattern.startsWith("/") ? rawPattern.slice(1) : rawPattern;
  if (pattern.length === 0) return false;
  const target = anchored ? filePath : filePath.slice(filePath.lastIndexOf("/") + 1);
  return globToRegExp(pattern).test(target);
}

function parseGitattributesLine(line: string): readonly [string, readonly string[]] | undefined {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith("#")) return undefined;
  const match = trimmed.startsWith('"')
    ? /^("(?:[^"\\]|\\.)*")\s+(.+)$/.exec(trimmed)
    : /^(\S+)\s+(.+)$/.exec(trimmed);
  if (match === null) return undefined;
  const pattern = match[1] ?? "";
  const rest = match[2] ?? "";
  return pattern.length > 0 && rest.length > 0 ? [pattern, rest.split(/\s+/)] : undefined;
}

function linguistGeneratedState(attrs: readonly string[]): boolean | undefined {
  let state: boolean | undefined;
  for (const attr of attrs) {
    if (attr === "linguist-generated" || attr === "linguist-generated=true") state = true;
    else if (
      attr === "-linguist-generated" ||
      attr === "!linguist-generated" ||
      attr.startsWith("linguist-generated=")
    ) {
      state = false;
    }
  }
  return state;
}

/** Conservative `linguist-generated` patterns from root `.gitattributes`; ambiguous unsets emit `!*`. */
export function parseGitattributesGenerated(text: string): readonly string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parsed = parseGitattributesLine(line);
    if (parsed === undefined) continue;
    const [pattern, attrs] = parsed;
    const state = linguistGeneratedState(attrs);
    if (state === true) {
      if (isUnambiguousPattern(pattern)) out.push(pattern);
    } else if (state === false && out.length > 0) {
      out.push(isUnambiguousPattern(pattern) ? `!${pattern}` : "!*");
    }
  }
  return out;
}

function nestedTouchesPath(nestedText: string, relPath: string): boolean {
  const nonAscii = NON_ASCII_RE.test(relPath);
  for (const line of nestedText.split(/\r?\n/)) {
    const parsed = parseGitattributesLine(line);
    if (parsed === undefined) continue;
    const [pattern, attrs] = parsed;
    if (linguistGeneratedState(attrs) === undefined) continue;
    if (
      !isUnambiguousPattern(pattern) ||
      (nonAscii && hasWildcard(pattern)) ||
      matchesGitattributesPattern(relPath, pattern)
    )
      return true;
  }
  return false;
}

/** Whether a repository-relative path counts as production code for PR sizing. */
export function isProductionPath(
  filePath: string,
  generatedPatterns?: readonly string[],
  nestedGitattributes?: Readonly<Record<string, string>>,
): boolean {
  const normalized = normalizeRepoPath(filePath);
  if (normalized.length === 0 || NON_PROD_PATH_PATTERNS.some((p) => p.test(normalized))) {
    return false;
  }
  if (generatedPatterns === undefined || generatedPatterns.length === 0) return true;
  const nonAsciiPath = NON_ASCII_RE.test(normalized);
  let generated = false;
  for (const raw of generatedPatterns) {
    if (raw === "!*") {
      generated = false;
    } else if (raw.startsWith("!")) {
      const pat = raw.slice(1);
      if ((nonAsciiPath && hasWildcard(pat)) || matchesGitattributesPattern(normalized, pat)) {
        generated = false;
      }
    } else if (
      !(nonAsciiPath && hasWildcard(raw)) &&
      matchesGitattributesPattern(normalized, raw)
    ) {
      generated = true;
    }
  }
  if (!generated) return true;
  if (nestedGitattributes !== undefined) {
    for (const dir of ancestorDirs(normalized)) {
      const nested = nestedGitattributes[dir];
      if (nested !== undefined && nestedTouchesPath(nested, normalized.slice(dir.length + 1))) {
        return true;
      }
    }
  }
  return false;
}

const fileChangedLines = (file: PrDiffFile): number =>
  typeof file.additions === "number" &&
  Number.isFinite(file.additions) &&
  typeof file.deletions === "number" &&
  Number.isFinite(file.deletions)
    ? Math.max(0, file.additions) + Math.max(0, file.deletions)
    : typeof file.changes === "number" && Number.isFinite(file.changes)
      ? Math.max(0, file.changes)
      : 0;

/**
 * Evaluates a PR's changed file list against `min(approvedSize, hardCap)` using `isProductionPath`.
 * When `prodLines > limit`, returns `ok: false` with an error naming the split into stacked parts.
 */
export function evaluatePrProdSize(
  files: readonly PrDiffFile[],
  options: PrProdSizeOptions,
): PrProdSizeResult {
  const hardCap = options.hardCap ?? MAX_PROD_LINES;
  const approvedSize = options.approvedSize;
  const limit = Math.min(approvedSize, hardCap);
  let prodLines = 0;
  let prodFiles = 0;
  let totalLines = 0;
  for (const file of files) {
    const changed = fileChangedLines(file);
    totalLines += changed;
    if (isProductionPath(file.filename, options.generatedPatterns, options.nestedGitattributes)) {
      prodLines += changed;
      prodFiles += 1;
    }
  }
  if (prodLines <= limit) {
    return { ok: true, prodLines, prodFiles, totalLines, limit, approvedSize, hardCap };
  }
  const label = options.prNumber !== undefined ? `PR #${String(options.prNumber)}` : "Pull request";
  const error =
    `${label} has ${String(prodLines)} production lines across ${String(prodFiles)} production file(s), ` +
    `exceeding the limit of ${String(limit)} (approved ${String(approvedSize)}, hard cap ${String(hardCap)}). ` +
    `Split into stacked parts of <= 1,000 production lines each (target 600-800) before reading.`;
  return { ok: false, prodLines, prodFiles, totalLines, limit, approvedSize, hardCap, error };
}
