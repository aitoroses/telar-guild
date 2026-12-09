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
  /(?:^|\/)(?:tests|test|__tests__)\//,
  /(?:\.test\.|\.spec\.|_test\.|-test\.)[^/]+$/,
  /(?:^|\/)scenarios\//,
  /\.scenario\.json$/,
  /^docs\//,
  /\.md$/,
  /\.lock$/,
  /-lock\.ya?ml$/,
  /-lock\.json$/,
  /(?:^|\/)npm-shrinkwrap\.json$/,
  /(?:^|\/)go\.sum$/,
];

function escapeRegexChar(ch: string): string {
  return /[.+^${}()|\\]/.test(ch) ? `\\${ch}` : ch;
}

function globToRegExp(pattern: string): RegExp {
  let out = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i] ?? "";
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        if (pattern[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "[") {
      const close = pattern.indexOf("]", i + 1);
      if (close === -1) {
        out += "\\[";
      } else {
        const inner = pattern.slice(i + 1, close);
        const negated = inner.startsWith("!") || inner.startsWith("^");
        const body = negated ? inner.slice(1) : inner;
        out += `[${negated ? "^" : ""}${body.replace(/\\/g, "\\\\")}]`;
        i = close;
      }
    } else {
      out += escapeRegexChar(ch);
    }
  }
  out += "$";
  return new RegExp(out);
}

function normalizeRepoPath(raw: string): string {
  let out = raw.replace(/\\/g, "/");
  while (out.startsWith("./")) out = out.slice(2);
  while (out.startsWith("/")) out = out.slice(1);
  return out;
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
  let pattern: string;
  let rest: string;
  if (trimmed.startsWith('"')) {
    let end = -1;
    let buf = "";
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i] ?? "";
      if (ch === "\\" && i + 1 < trimmed.length) {
        buf += trimmed[i + 1] ?? "";
        i += 1;
      } else if (ch === '"') {
        end = i;
        break;
      } else {
        buf += ch;
      }
    }
    if (end === -1) return undefined;
    pattern = buf;
    rest = trimmed.slice(end + 1).trim();
  } else {
    const match = /^(\S+)\s+(.+)$/.exec(trimmed);
    if (match === null) return undefined;
    pattern = match[1] ?? "";
    rest = match[2] ?? "";
  }
  if (pattern.length === 0 || rest.length === 0) return undefined;
  return [pattern, rest.split(/\s+/)];
}

/**
 * Extracts `linguist-generated` patterns from a `.gitattributes` file.
 * Patterns turning the attribute off after an earlier positive rule are emitted prefixed with `!`
 * so `isProductionPath` preserves gitattributes last-match-wins order.
 */
export function parseGitattributesGenerated(text: string): readonly string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const parsed = parseGitattributesLine(line);
    if (parsed === undefined) continue;
    const [pattern, attrs] = parsed;
    let state: boolean | undefined;
    for (const attr of attrs) {
      if (attr === "linguist-generated" || attr === "linguist-generated=true") {
        state = true;
      } else if (
        attr === "-linguist-generated" ||
        attr === "!linguist-generated" ||
        attr === "linguist-generated=false"
      ) {
        state = false;
      }
    }
    if (state === true) {
      out.push(pattern);
    } else if (state === false && out.length > 0) {
      out.push(`!${pattern}`);
    }
  }
  return out;
}

/** Whether a repository-relative path counts as production code for PR sizing. */
export function isProductionPath(filePath: string, generatedPatterns?: readonly string[]): boolean {
  const normalized = normalizeRepoPath(filePath);
  if (normalized.length === 0) return false;
  for (const pattern of NON_PROD_PATH_PATTERNS) {
    if (pattern.test(normalized)) return false;
  }
  if (generatedPatterns !== undefined && generatedPatterns.length > 0) {
    let generated = false;
    for (const raw of generatedPatterns) {
      if (raw.startsWith("!")) {
        if (matchesGitattributesPattern(normalized, raw.slice(1))) generated = false;
      } else if (matchesGitattributesPattern(normalized, raw)) {
        generated = true;
      }
    }
    if (generated) return false;
  }
  return true;
}

function fileChangedLines(file: PrDiffFile): number {
  if (
    typeof file.additions === "number" &&
    Number.isFinite(file.additions) &&
    typeof file.deletions === "number" &&
    Number.isFinite(file.deletions)
  ) {
    return Math.max(0, file.additions) + Math.max(0, file.deletions);
  }
  if (typeof file.changes === "number" && Number.isFinite(file.changes)) {
    return Math.max(0, file.changes);
  }
  return 0;
}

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
    if (isProductionPath(file.filename, options.generatedPatterns)) {
      prodLines += changed;
      prodFiles += 1;
    }
  }
  const ok = prodLines <= limit;
  if (ok) {
    return { ok: true, prodLines, prodFiles, totalLines, limit, approvedSize, hardCap };
  }
  const label = options.prNumber !== undefined ? `PR #${String(options.prNumber)}` : "Pull request";
  const error =
    `${label} has ${String(prodLines)} production lines across ${String(prodFiles)} production file(s), ` +
    `exceeding the limit of ${String(limit)} (approved ${String(approvedSize)}, hard cap ${String(hardCap)}). ` +
    `Split into stacked parts of <= 1,000 production lines each (target 600-800) before reading.`;
  return { ok: false, prodLines, prodFiles, totalLines, limit, approvedSize, hardCap, error };
}
