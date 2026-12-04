import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfig } from "../../config/index.ts";
import { PROD_LINES_COMMAND, guildInstallation } from "../index.ts";

// Proof from the order: PR size counts production lines with one named command, sizeLimit and
// changedLines are gone, and the guides tell the architect and builder how to size and check.

const ROOT = path.resolve(import.meta.dirname, "../../..");

const ORDER_COMMAND =
  "git diff --shortstat <base>...HEAD -- . ':(exclude,attr:linguist-generated)' ':(exclude,glob)**/tests/**' ':(exclude,glob)**/test/**' ':(exclude,glob)**/__tests__/**' ':(exclude,glob)**/*.test.*' ':(exclude,glob)**/*.spec.*' ':(exclude,glob)**/*_test.*' ':(exclude,glob)**/scenarios/**' ':(exclude,glob)**/*.scenario.json' ':(exclude,glob)docs/**' ':(exclude,glob)**/*.md' ':(exclude,glob)**/*.lock' ':(exclude,glob)**/*-lock.yaml' ':(exclude,glob)**/*-lock.json'";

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
