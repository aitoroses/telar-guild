import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  cancelChildren,
  compile,
  fields,
  installation,
  openChild,
  protocol,
  role,
  step,
  t,
} from "telar/spec";
import { objectives } from "../../queries/index.ts";
import { describe, expect, inject, it } from "vitest";

const SCRATCH = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();

const run = (bin: string, args: readonly string[], cwd: string, env: NodeJS.ProcessEnv) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(bin, [...args], { cwd, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString("utf8")));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
    child.stdin.end();
  });

function buildSpec() {
  const lead = role("lead", { view: "all" });
  const data = fields({
    title: t.string({ nonEmpty: true }),
    project: t.string({ nonEmpty: true }),
    doneWhen: t.string({ nonEmpty: true }),
  });
  const outcome = protocol("outcome", {
    states: ["shaped", "done"],
    start: "shaped",
    final: ["done"],
    data,
    steps: [step("finish", { from: "shaped", to: "done", needs: [] })],
  });
  const improvement = protocol("improvement", {
    states: ["open", "running", "undelivered"],
    start: "open",
    final: ["undelivered"],
    data,
    children: [outcome],
    steps: [
      step("start", {
        from: "open",
        to: "running",
        then: [
          openChild(outcome, {
            for: lead,
            data: { title: data.title, project: data.project, doneWhen: data.doneWhen },
          }),
        ],
      }),
      step("stop", {
        from: "running",
        to: "undelivered",
        then: [cancelChildren({ reason: "stop" })],
      }),
    ],
  });
  const { brief: _brief, ...leadRole } = lead;
  return compile(
    installation({
      name: "guild-stop",
      roles: [leadRole],
      classes: [],
      root: improvement,
      protocols: [improvement, outcome],
      roster: { seating: {}, caps: {}, grants: {} },
    }),
  );
}

describe("objectives stopCase through the pinned CLI", () => {
  it("names the undelivered improvement behind a final stop, leaving the default columns", async () => {
    const bin = inject("telarBin");
    const dir = mkdtempSync(path.join(SCRATCH, "guild-stopcase-"));
    try {
      const installDir = path.join(dir, "install");
      mkdirSync(installDir, { recursive: true });
      writeFileSync(
        path.join(installDir, "installation.ts"),
        `import { defineInstallation, defineView, type TelarSpecV1 } from "telar/spec";
export const spec = ${JSON.stringify(buildSpec())} as TelarSpecV1;
const view = ${JSON.stringify(objectives({ outcome: { shaped: ["lead"] } }))};
const installation = defineInstallation({ name: "guild-stop", spec: () => spec, views: [defineView({ name: "objectives", summary: view.summary, sql: view.sql, row: { "~standard": { version: 1, vendor: "guild-test", validate: (value) => ({ value }) } }, columns: view.columns as never, show: view.show as never, match: view.match as never, empty: view.empty }) ] });
export const declare = installation.declare;
export const call = installation.call;
export { installation as "guild-stop" };
`,
      );
      writeFileSync(
        path.join(installDir, "telar.config.ts"),
        `import { spec } from "./installation.ts";\nexport default { name: "guild-stop", spec, initialCases: [{kind:"open",protocol:"improvement",scope:"m",data:{title:"t",project:"p",doneWhen:"d"}}] };\n`,
      );
      const env = {
        ...process.env,
        XDG_CONFIG_HOME: path.join(dir, "c"),
        XDG_DATA_HOME: path.join(dir, "d"),
        XDG_STATE_HOME: path.join(dir, "s"),
      };
      for (const args of [["update"], ["check"], ["host", "--once"]]) {
        const done = await run(bin, args, installDir, env);
        expect(done.status, done.stderr).toBe(0);
      }
      const shown = await run(bin, ["query", "objectives"], installDir, env);
      expect(shown.status, shown.stderr).toBe(0);
      expect(shown.stdout).toMatch(/ROOT\s+OBJECTIVE\s+NEXT\s+RISK\n/);
      expect(shown.stdout).toContain("final stop (undelivered)");
      const fielded = await run(
        bin,
        ["query", "--json", "--fields", "root,next,stopCase", "objectives"],
        installDir,
        env,
      );
      expect(fielded.status, fielded.stderr).toBe(0);
      const parsed: unknown = JSON.parse(fielded.stdout);
      expect(parsed).toMatchObject({
        rows: [{ root: "c-000002", next: "final stop (undelivered)", stopCase: "c-000001" }],
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60000);
});
