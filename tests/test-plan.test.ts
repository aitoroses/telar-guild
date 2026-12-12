import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function planFor(changed: string): string {
  return execFileSync("bash", ["scripts/test.sh", "--plan"], {
    cwd: REPO_ROOT,
    env: { ...process.env, GUILD_TEST_CHANGED: changed },
    encoding: "utf8",
  }).trim();
}

describe("scripts/test.sh diff-scoping", () => {
  it("plans none when nothing changed", () => {
    expect(planFor("")).toBe("none");
  });

  it("scopes docs-only changes to tests/docs-check.test.ts", () => {
    expect(planFor("docs/how-to/configure-your-team.md\nREADME.md")).toBe(
      "scoped repo:tests/docs-check.test.ts",
    );
  });

  it("scopes single test file edits to that project and file", () => {
    expect(planFor("tests/host-ci-retry.test.ts")).toBe("scoped repo:tests/host-ci-retry.test.ts");
    expect(planFor("modules/config/tests/admit.test.ts")).toBe(
      "scoped modules:modules/config/tests/admit.test.ts",
    );
  });

  it("scopes lint/ edits to lint-related repo tests", () => {
    expect(planFor("lint/check-file-size.ts")).toBe(
      "scoped repo:tests/arch-check.test.ts tests/docs-check.test.ts tests/file-size-check.test.ts tests/rules.test.ts tests/test-time-check.test.ts tests/upcasters-check.test.ts tests/vitest-half-timeout.test.ts",
    );
  });

  it("falls back to all when module implementation, scripts, or config change", () => {
    expect(planFor("modules/protocols/lib/outcome.ts")).toBe("all");
    expect(planFor("scripts/verify-guide.sh")).toBe("all");
    expect(planFor("justfile")).toBe("all");
  });
});
