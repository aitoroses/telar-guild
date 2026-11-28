import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { testConfigInput } from "../../config/index.ts";
import {
  resolvePinnedTelarDesignDir,
  validateAgainstPublishedSchema,
} from "../../protocols/index.ts";
import {
  DECLARE_FRAME,
  handleStdioCallLine,
  validateStdioFrameText,
} from "../../../scripts/guild-config-plugin.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");

function extractFixtureFrameLines(rawJson: string): {
  readonly valid: readonly { readonly name: string; readonly line: string }[];
  readonly invalid: readonly { readonly name: string; readonly line: string }[];
} {
  const valid: { name: string; line: string }[] = [];
  const invalid: { name: string; line: string }[] = [];
  let section: "valid" | "invalid" | undefined;
  for (const rawLine of rawJson.split("\n")) {
    if (rawLine.includes('"validFrames"')) {
      section = "valid";
      continue;
    }
    if (rawLine.includes('"invalidFrames"')) {
      section = "invalid";
      continue;
    }
    if (section === undefined) continue;
    const nameMatch = /"name":\s*"([^"]+)"/.exec(rawLine);
    const frameIdx = rawLine.indexOf('"frame":');
    if (nameMatch === null || frameIdx < 0) continue;
    const name = nameMatch[1];
    if (name === undefined) continue;
    const start = rawLine.indexOf("{", frameIdx);
    const end = rawLine.lastIndexOf("}");
    const line = rawLine
      .slice(start, end)
      .trim()
      .replace(/\}\s*,?$/, "}");
    if (section === "valid") valid.push({ name, line });
    else invalid.push({ name, line });
  }
  return { valid, invalid };
}

describe("guild-config stdio v1 plugin conformance against telar.stdio.v1.schema.json", () => {
  it("validates every fixture in pinned t4a-stdio-frames.json and DECLARE_FRAME", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const raw = readFileSync(path.join(designDir, "examples", "t4a-stdio-frames.json"), "utf8");
    const fixtures = extractFixtureFrameLines(raw);
    expect(fixtures.valid.length).toBeGreaterThanOrEqual(15);
    expect(fixtures.invalid.length).toBeGreaterThanOrEqual(14);

    validateAgainstPublishedSchema("telar.stdio.v1.schema.json", DECLARE_FRAME, {
      repoRoot: REPO_ROOT,
    });
    for (const item of fixtures.valid) {
      expect(
        () => validateStdioFrameText(item.line, { repoRoot: REPO_ROOT }),
        item.name,
      ).not.toThrow();
    }
    for (const item of fixtures.invalid) {
      expect(() => validateStdioFrameText(item.line, { repoRoot: REPO_ROOT }), item.name).toThrow();
    }
  });

  it("handles declare, wrap refusal, unknown point, invalid input, and valid config-check over real stdio pipes", () => {
    const validConfig = testConfigInput();
    const calls = [
      {
        type: "call",
        id: "c-wrap",
        point: "input:guild.config-check",
        args: { stepIndex: 0, input: { kind: "guild.config-check" }, scenarioConfig: validConfig },
        wrap: true,
      },
      {
        type: "call",
        id: "c-point",
        point: "input:guild.unknown",
        args: { stepIndex: 1, input: { kind: "guild.config-check" }, scenarioConfig: validConfig },
      },
      {
        type: "call",
        id: "c-bad-input",
        point: "input:guild.config-check",
        args: {
          stepIndex: 2,
          input: { kind: "guild.config-check", unexpectedField: true },
          scenarioConfig: validConfig,
        },
      },
      {
        type: "call",
        id: "c-ok",
        point: "input:guild.config-check",
        args: {
          stepIndex: 3,
          input: {
            kind: "guild.config-check",
            resolveFor: { projectId: "demo-app", repoId: "api-service" },
          },
          scenarioConfig: validConfig,
        },
      },
    ];

    const res = spawnSync(process.execPath, ["scripts/guild-config-plugin.ts"], {
      cwd: REPO_ROOT,
      input: `${calls.map((c) => JSON.stringify(c)).join("\n")}\n`,
      encoding: "utf8",
    });
    expect(res.status, res.stderr).toBe(0);
    const lines = res.stdout.trim().split("\n");
    expect(lines).toHaveLength(1 + calls.length);
    for (const line of lines) {
      expect(() => validateStdioFrameText(line, { repoRoot: REPO_ROOT })).not.toThrow();
    }

    const parsed: unknown[] = lines.map((l): unknown => JSON.parse(l));
    expect(parsed[0]).toEqual(DECLARE_FRAME);
    expect(parsed[1]).toMatchObject({ type: "error", id: "c-wrap", code: "UNSUPPORTED_WRAP" });
    expect(parsed[2]).toMatchObject({ type: "error", id: "c-point", code: "UNKNOWN_POINT" });
    expect(parsed[3]).toMatchObject({ type: "error", id: "c-bad-input", code: "INVALID_INPUT" });
    expect(parsed[4]).toMatchObject({
      type: "answer",
      id: "c-ok",
      value: {
        extensions: {
          "guild.config-errors": [],
          "guild.resolved-project": { id: "demo-app" },
          "guild.resolved-repo": { repoId: "api-service", idealPath: "docs/api-ideal.md" },
        },
      },
    });

    const badJsonReply: unknown = JSON.parse(
      handleStdioCallLine("{not json", { repoRoot: REPO_ROOT }),
    );
    expect(badJsonReply).toMatchObject({ type: "error", code: "INVALID_FRAME" });
  });
});
