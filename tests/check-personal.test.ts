import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CHECK_PERSONAL = path.join(REPO_ROOT, "scripts", "check-personal.sh");

function email(local: string, domain: string): string {
  return [local, domain].join("@");
}

function runCheckPersonal(line: string): {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
} {
  const dir = mkdtempSync(path.join(tmpdir(), "guild-check-personal-"));
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir, env, stdio: "pipe" });
    writeFileSync(path.join(dir, "sample.txt"), `${line}\n`);
    execFileSync("git", ["add", "sample.txt"], { cwd: dir, env, stdio: "pipe" });
    const result = spawnSync("bash", [CHECK_PERSONAL], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("scripts/check-personal.sh email detection", () => {
  it("flags a multi-label personal email followed by a colon and space", () => {
    const address = email("alice", "mail.corp.co.uk");
    const result = runCheckPersonal(`Contact ${address}: ok`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`sample.txt:1: an email address (${address}):`);
  });

  it("allows URL userinfo under rule 1", () => {
    const result = runCheckPersonal(`https://${email("bob", "gmail.com")}/x`);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("allows scp remotes with a slash path", () => {
    const result = runCheckPersonal(`${email("git", "ssh.corp.example.com")}:org/repo.git`);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("allows non-reserved scp remotes with a slash path under rule 2", () => {
    const result = runCheckPersonal(`${email("git", "github.com")}:acme/app.git`);
    expect(result.status).toBe(0);
    expect(result.stderr).toBe("");
  });

  it("flags a two-label personal email followed by a colon and space", () => {
    const address = email("alice", "gmail.com");
    const result = runCheckPersonal(`Contact ${address}: ok`);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`sample.txt:1: an email address (${address}):`);
  });
});
