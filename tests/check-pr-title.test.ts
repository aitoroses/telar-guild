import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CHECK_PR_TITLE = path.join(REPO_ROOT, "scripts", "check-pr-title.sh");

function runCheckPrTitle(
  args: readonly string[],
  envTitle?: string,
): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (envTitle === undefined) {
    delete env["PR_TITLE"];
  } else {
    env["PR_TITLE"] = envTitle;
  }
  const result = spawnSync("bash", [CHECK_PR_TITLE, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
  });
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  };
}

describe("scripts/check-pr-title.sh", () => {
  const validTitles = [
    "feat: add pr title check",
    "fix: handle empty scope",
    "docs: document conventional commits",
    "style: format workflow file",
    "refactor: simplify title check",
    "perf: avoid redundant checks",
    "test: cover invalid titles",
    "build: update bundler config",
    "ci: require conventional commit PR titles",
    "chore: clean up stale config",
    "revert: revert previous workflow change",
    "feat(protocols): add standing step support",
    "feat(protocols,world): observe real production diff size",
    "fix(ci.yml/pr-title): quote PR_TITLE env",
    "refactor(my_scope-1): simplify helper",
    "feat!: drop legacy api",
    "fix(protocols)!: remove deprecated field",
    "chore(main): release 0.40.0",
    "chore(deps): pin telar 6.1.0",
    "fix(deps): pin telar 6.3.0",
    "docs: explain trail — overview",
  ];

  it.each(validTitles)("accepts valid title %j via argument", (title) => {
    const result = runCheckPrTitle([title]);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain(title);
  });

  it("reads PR_TITLE from env when no positional argument is passed", () => {
    const result = runCheckPrTitle([], "ci: require conventional commit PR titles");
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("prefers positional argument over PR_TITLE env even when empty", () => {
    const result = runCheckPrTitle([""], "feat: valid env title");
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("<empty>");
  });

  const invalidTitles = [
    "Observe real PR production diff size before reading and require merged PR sizeReference",
    "Feat: uppercase type",
    "FIX(ci): uppercase type with scope",
    "feat(Protocols): uppercase scope",
    "feat(): empty scope",
    "feat(-scope): scope starting with punctuation",
    "feat(.scope): scope starting with dot",
    "feat add missing colon",
    "feat:missing space after colon",
    "feat!:missing space after breaking colon",
    "wip: unknown type",
    "merge: unsupported type",
    "feat: ",
    "feat:    ",
    "fix(ci):   ",
    "feat: first line\nsecond line",
    "feat: tab\tcharacter",
    "",
  ];

  it.each(invalidTitles)("rejects invalid title %j with fix guidance", (title) => {
    const result = runCheckPrTitle([], title);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("rejected PR title:");
    expect(result.stderr).toContain(title === "" ? "<empty>" : title);
    expect(result.stderr).toContain("Allowed types:");
    expect(result.stderr).toContain("chore(main): release");
  });

  it("rejects when neither argument nor PR_TITLE is set", () => {
    const result = runCheckPrTitle([]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("<empty>");
  });
});

describe("PR title workflow configuration", () => {
  it("configures pr-title.yml with pull_request trigger, env PR_TITLE, base.sha validator checkout, PR-scoped concurrency, and read-only permissions", () => {
    const workflow = readFileSync(path.join(REPO_ROOT, ".github/workflows/pr-title.yml"), "utf8");
    expect(workflow).toMatch(/^\s*pull_request:\s*$/m);
    expect(workflow).toContain("types: [opened, edited, synchronize, reopened]");
    expect(workflow).not.toMatch(/pull_request_target/);
    expect(workflow).not.toContain("zizmor: ignore");
    expect(workflow).toContain("contents: read");
    expect(workflow).not.toMatch(/:\s*write\b/);
    expect(workflow).toContain(
      "ci-${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.sha || github.event.pull_request.number }}",
    );
    expect(workflow).not.toContain("github.head_ref");
    expect(workflow).toMatch(
      /^\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}\s*$/m,
    );
    expect(workflow).toContain("sparse-checkout: scripts/check-pr-title.sh");
    expect(workflow).toContain("sparse-checkout-cone-mode: false");
    expect(workflow).toContain("PR_TITLE: ${{ github.event.pull_request.title }}");
    expect(workflow).toContain("run: bash scripts/check-pr-title.sh");
  });

  it("validates pin PR title before push and posts pr-title status before gh pr create in telar-pin.yml", () => {
    const workflow = readFileSync(path.join(REPO_ROOT, ".github/workflows/telar-pin.yml"), "utf8");
    const checkIdx = workflow.indexOf('bash scripts/check-pr-title.sh "$title"');
    const pushIdx = workflow.indexOf("git push -f");
    const statusIdx = workflow.indexOf('gh api -X POST "repos/$GITHUB_REPOSITORY/statuses/$head"');
    const createIdx = workflow.indexOf("gh pr create");
    expect(checkIdx).toBeGreaterThan(-1);
    expect(pushIdx).toBeGreaterThan(checkIdx);
    expect(statusIdx).toBeGreaterThan(pushIdx);
    expect(createIdx).toBeGreaterThan(statusIdx);
  });
});
