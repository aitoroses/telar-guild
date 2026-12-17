import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface FileSizeBaseline {
  readonly maxLines: number;
  readonly ceilings: Readonly<Record<string, number>>;
}

export interface FileSizeFinding {
  readonly file: string;
  readonly message: string;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const BASELINE_REL = "lint/file-size-baseline.json";
const GENERATED_FILES: ReadonlySet<string> = new Set([
  "installation/installation.mjs",
  "installation/installation.d.mts",
]);

function countLines(content: string): number {
  if (content.length === 0) return 0;
  let lines = 1;
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) lines += 1;
  }
  return content.endsWith("\n") ? lines - 1 : lines;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseBaseline(raw: unknown): FileSizeBaseline {
  if (!isRecord(raw) || typeof raw["maxLines"] !== "number" || !isRecord(raw["ceilings"])) {
    throw new Error(`${BASELINE_REL} must contain numeric maxLines and object ceilings`);
  }
  const ceilings: Record<string, number> = {};
  for (const [file, limit] of Object.entries(raw["ceilings"])) {
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= raw["maxLines"]) {
      throw new Error(`${BASELINE_REL}: ceiling for ${file} must be an integer > maxLines`);
    }
    ceilings[file] = limit;
  }
  return { maxLines: raw["maxLines"], ceilings };
}

export function checkFileSizes(input: {
  readonly files: Readonly<Record<string, number>>;
  readonly baseline: FileSizeBaseline;
  readonly previousBaseline?: FileSizeBaseline;
}): readonly FileSizeFinding[] {
  const findings: FileSizeFinding[] = [];
  const { maxLines, ceilings } = input.baseline;

  for (const [file, actual] of Object.entries(input.files).toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    const ceiling = ceilings[file];
    if (ceiling === undefined) {
      if (actual > maxLines) {
        findings.push({
          file,
          message: `${file}: ${String(actual)} lines exceeds limit ${String(maxLines)}. Split the file into focused modules/tests instead of growing a monolith.`,
        });
      }
      continue;
    }
    if (actual > ceiling) {
      findings.push({
        file,
        message: `${file}: grew to ${String(actual)} lines (ceiling ${String(ceiling)}). Split it instead of raising the ceiling.`,
      });
    } else if (actual <= maxLines) {
      findings.push({
        file,
        message: `${file}: dropped to ${String(actual)} lines (<= ${String(maxLines)}). Remove it from ${BASELINE_REL} in this PR.`,
      });
    } else if (actual < ceiling) {
      findings.push({
        file,
        message: `${file}: dropped to ${String(actual)} lines (ceiling ${String(ceiling)}). Lower its ceiling in ${BASELINE_REL} in this PR.`,
      });
    }
  }

  for (const file of Object.keys(ceilings).toSorted()) {
    if (!(file in input.files)) {
      findings.push({
        file,
        message: `${file}: listed in ${BASELINE_REL} but no longer exists. Remove it in this PR.`,
      });
    }
  }

  if (input.previousBaseline !== undefined) {
    if (maxLines > input.previousBaseline.maxLines) {
      findings.push({
        file: BASELINE_REL,
        message: `${BASELINE_REL}: maxLines grew from ${String(input.previousBaseline.maxLines)} to ${String(maxLines)}; it may only shrink.`,
      });
    }
    for (const [file, limit] of Object.entries(ceilings).toSorted(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    )) {
      const prev = input.previousBaseline.ceilings[file];
      if (prev === undefined) {
        findings.push({
          file,
          message: `${BASELINE_REL}: added ${file} (${String(limit)} lines); baseline may only shrink compared with base.`,
        });
      } else if (limit > prev) {
        findings.push({
          file,
          message: `${BASELINE_REL}: ceiling for ${file} grew from ${String(prev)} to ${String(limit)}; baseline may only shrink compared with base.`,
        });
      }
    }
  }

  return findings;
}

function readPreviousBaseline(rootDir: string, baseRef: string): FileSizeBaseline | undefined {
  try {
    const commit = execFileSync("git", ["rev-parse", "--verify", `${baseRef}^{commit}`], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
    const raw = execFileSync("git", ["show", `${commit}:${BASELINE_REL}`], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: "pipe",
    });
    return parseBaseline(JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

export function runFileSizeCheck(
  rootDir: string = ROOT,
  baseRef: string | undefined = process.env["FILE_SIZE_BASE"],
): number {
  const baseline = parseBaseline(
    JSON.parse(fs.readFileSync(path.join(rootDir, BASELINE_REL), "utf8")) as unknown,
  );
  const tracked = execFileSync(
    "git",
    [
      "-c",
      "core.fsmonitor=false",
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      "*.ts",
      "*.mts",
      "*.mjs",
      "*.js",
      "*.sh",
    ],
    { cwd: rootDir, encoding: "utf8", stdio: "pipe" },
  )
    .split("\n")
    .filter((file) => file.length > 0 && !GENERATED_FILES.has(file));

  const files: Record<string, number> = {};
  for (const rel of tracked) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    files[rel] = countLines(fs.readFileSync(abs, "utf8"));
  }

  const previousBaseline =
    baseRef !== undefined && baseRef.length > 0
      ? readPreviousBaseline(rootDir, baseRef)
      : undefined;
  const findings = checkFileSizes({
    files,
    baseline,
    ...(previousBaseline !== undefined ? { previousBaseline } : {}),
  });

  if (findings.length > 0) {
    for (const f of findings) {
      process.stderr.write(`file-size: ${f.message}\n`);
    }
    return 1;
  }
  process.stdout.write(
    `file-size: ${String(Object.keys(files).length)} files checked (limit ${String(baseline.maxLines)} lines, ${String(Object.keys(baseline.ceilings).length)} grandfathered)\n`,
  );
  return 0;
}

if (
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = runFileSizeCheck();
}
