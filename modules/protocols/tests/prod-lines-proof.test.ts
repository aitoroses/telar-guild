import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { PROD_LINES_COMMAND, guildInstallation } from "../index.ts";

// Proof from the order: PR size counts production lines with one named command, sizeLimit and
// changedLines are gone, and the guides tell the architect and builder how to size and check.

const ROOT = path.resolve(import.meta.dirname, "../../..");

const ORDER_COMMAND =
  "git diff --shortstat <base>...HEAD -- ':(top)' ':(top,exclude,attr:linguist-generated)' ':(top,exclude,attr:linguist-generated=true)' ':(top,exclude,glob)**/tests/**' ':(top,exclude,glob)**/test/**' ':(top,exclude,glob)**/__tests__/**' ':(top,exclude,glob)**/*.test.*' ':(top,exclude,glob)**/*.spec.*' ':(top,exclude,glob)**/*_test.*' ':(top,exclude,glob)**/*-test.*' ':(top,exclude,glob)**/scenarios/**' ':(top,exclude,glob)**/*.scenario.json' ':(top,exclude,glob)docs/**' ':(top,exclude,glob)**/*.md' ':(top,exclude,glob)**/*.lock' ':(top,exclude,glob)**/*-lock.yaml' ':(top,exclude,glob)**/*-lock.yml' ':(top,exclude,glob)**/*-lock.json' ':(top,exclude,glob)**/npm-shrinkwrap.json' ':(top,exclude,glob)**/go.sum'";

const MERGE_PRECHECK = "git merge-tree --write-tree origin/<defaultBranch> HEAD";

describe("production-line PR sizing proof", () => {
  const spec = guildInstallation(testConfig());

  it("exports the production-line command verbatim", () => {
    expect(PROD_LINES_COMMAND).toBe(ORDER_COMMAND);
  });

  it("retires sizeLimit and changedLines from outcome data", () => {
    const data = JSON.stringify(spec.schemas["outcome-data"]);
    expect(data).not.toContain('"sizeLimit"');
    expect(data).not.toContain('"changedLines"');
    expect(data).toContain('"prodChangedLines"');
    expect(data).toContain('"totalChangedLines"');
    expect(data).toContain('"realStartCheck"');
    expect(data).toContain('"invariants"');
    expect(data).toContain('"outOfScope"');
    expect(data).toContain('"approvedDesignSize"');
  });

  it("guides the architect and builder with the command and the checks", () => {
    const architect = spec.roles["architect"]?.guide ?? "";
    const builder = spec.roles["builder"]?.guide ?? "";
    expect(architect).toContain(ORDER_COMMAND);
    expect(builder).toContain(ORDER_COMMAND);
    expect(architect).toContain("600");
    expect(architect).toContain("800");
    expect(architect).toMatch(/1,?000/);
    expect(architect).toContain("invariants");
    expect(architect).toContain("outOfScope");
    expect(builder).toContain("realStartCheck");
    expect(builder).toContain(MERGE_PRECHECK);
    expect(builder).toMatch(/padding/i);
  });

  it("repeats the command and the checks in the guild skill", () => {
    const skill = readFileSync(path.join(ROOT, "skills/guild/SKILL.md"), "utf8");
    expect(skill).toContain(ORDER_COMMAND);
    expect(skill).toContain("realStartCheck");
    expect(skill).toContain(MERGE_PRECHECK);
    expect(skill).toMatch(/padding/i);
  });

  it("counts only production files in a real git diff from any directory", () => {
    const repo = mkdtempSync(path.join(tmpdir(), "prod-lines-"));
    const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: repo,
        env,
        encoding: "utf8",
      });
    const write = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), text);
    };
    try {
      git("init", "-q");
      write(
        ".gitattributes",
        "gen-set.ts linguist-generated\ngen-true.ts linguist-generated=true\ngen-false.ts linguist-generated=false\n",
      );
      git("add", "-A");
      git("commit", "-q", "-m", "base");
      const counted = ["src/app.ts", "gen-false.ts"];
      const excluded = [
        "gen-set.ts",
        "gen-true.ts",
        "tests/a.ts",
        "src/test/b.ts",
        "src/__tests__/c.ts",
        "src/d.test.ts",
        "src/e.spec.ts",
        "pkg/f_test.go",
        "pkg/g-test.ts",
        "modules/scenarios/g.ts",
        "h.scenario.json",
        "docs/i.html",
        "README.md",
        "Cargo.lock",
        "pnpm-lock.yaml",
        "custom-lock.yml",
        "package-lock.json",
        "npm-shrinkwrap.json",
        "go.sum",
      ];
      for (const file of [...counted, ...excluded]) write(file, "a\nb\nc\n");
      git("add", "-A");
      git("commit", "-q", "-m", "change");
      for (const dir of [".", "src", "docs", "modules/scenarios"]) {
        const out = execFileSync("sh", ["-c", PROD_LINES_COMMAND.replace("<base>", "HEAD~1")], {
          cwd: path.join(repo, dir),
          env,
          encoding: "utf8",
        });
        expect(out.trim(), `run from ${dir}`).toBe(
          `${counted.length} files changed, ${counted.length * 3} insertions(+)`,
        );
      }
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("marks the generated installation files linguist-generated", () => {
    const out = execFileSync(
      "git",
      [
        "check-attr",
        "linguist-generated",
        "--",
        "installation/installation.mjs",
        "installation/installation.d.mts",
        "installation/entry.ts",
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    expect(out).toContain("installation/installation.mjs: linguist-generated: set");
    expect(out).toContain("installation/installation.d.mts: linguist-generated: set");
    expect(out).toContain("installation/entry.ts: linguist-generated: unspecified");
  });
});
