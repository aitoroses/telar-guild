import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { testConfigInput } from "../../config/index.ts";
import { resolvePinnedTelarDesignDir } from "../../primitives/index.ts";
import { validateAgainstPublishedSchema } from "../../protocols/index.ts";
import {
  DECLARE_FRAME,
  handleStdioCallLine,
  validateStdioFrameText,
} from "../../../scripts/guild-config-plugin.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const NestedVAnswerSchema = Schema.Struct({
  type: Schema.Literal("answer"),
  id: Schema.Literal("c-nested-v"),
  value: Schema.Struct({
    extensions: Schema.Struct({
      "guild.config-errors": Schema.NonEmptyArray(
        Schema.Struct({
          stage: Schema.String,
          path: Schema.Array(Schema.Union([Schema.String, Schema.Int])),
          code: Schema.String,
        }),
      ),
    }),
  }),
});
const FixtureListSchema = Schema.Struct({
  validFrames: Schema.Array(Schema.Struct({ name: Schema.String, frame: Schema.Unknown })),
  invalidFrames: Schema.Array(Schema.Struct({ name: Schema.String, frame: Schema.Unknown })),
});

function loadFixtureFrameLines(rawJson: string): {
  readonly valid: readonly { readonly name: string; readonly line: string }[];
  readonly invalid: readonly { readonly name: string; readonly line: string }[];
} {
  const rawJsonFn: unknown = Reflect.get(JSON, "rawJSON");
  const parsed: unknown = JSON.parse(
    rawJson,
    (_key: string, value: unknown, context?: { readonly source?: string }): unknown => {
      if (
        typeof value === "number" &&
        context !== undefined &&
        typeof context.source === "string" &&
        typeof rawJsonFn === "function"
      ) {
        const rawVal: unknown = Reflect.apply(rawJsonFn, JSON, [context.source]);
        return rawVal;
      }
      return value;
    },
  );
  const decoded = Schema.decodeUnknownSync(FixtureListSchema)(parsed);
  return {
    valid: decoded.validFrames.map((f) => ({ name: f.name, line: JSON.stringify(f.frame) })),
    invalid: decoded.invalidFrames.map((f) => ({ name: f.name, line: JSON.stringify(f.frame) })),
  };
}

describe("guild-config stdio v1 plugin conformance against telar.stdio.v1.schema.json", () => {
  it("validates every fixture in pinned t4a-stdio-frames.json and DECLARE_FRAME", () => {
    const designDir = resolvePinnedTelarDesignDir({ repoRoot: REPO_ROOT });
    const raw = readFileSync(path.join(designDir, "examples", "t4a-stdio-frames.json"), "utf8");
    const fixtures = loadFixtureFrameLines(raw);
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
    expect(() =>
      validateStdioFrameText('{"type":"declare","v":100000000000000001e-17,"name":"x"}', {
        repoRoot: REPO_ROOT,
      }),
    ).toThrow();
    expect(() =>
      validateStdioFrameText('{"type":"declare","v":0.99999999999999999,"name":"x"}', {
        repoRoot: REPO_ROOT,
      }),
    ).toThrow();
    expect(() =>
      validateStdioFrameText('{"type":"declare","v":0.1e1,"name":"x"}', { repoRoot: REPO_ROOT }),
    ).not.toThrow();
    expect(() =>
      validateStdioFrameText('{"type":"declare","v":10e-1,"name":"x"}', { repoRoot: REPO_ROOT }),
    ).not.toThrow();
  });

  it("handles declare, wrap refusal, unknown point, invalid input, valid call with fractional nested v, and valid config-check over real stdio pipes", () => {
    const validConfig = testConfigInput();
    const nestedVersionCall = {
      type: "call",
      id: "c-nested-v",
      point: "input:guild.config-check",
      args: {
        stepIndex: 4,
        scenarioConfig: {},
        input: { kind: "guild.config-check", rawConfig: { v: 1.5 } },
      },
    };
    validateAgainstPublishedSchema("telar.stdio.v1.schema.json", nestedVersionCall, {
      repoRoot: REPO_ROOT,
    });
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
      nestedVersionCall,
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
    for (const candidate of [
      parsed[5],
      JSON.parse(handleStdioCallLine(JSON.stringify(nestedVersionCall), { repoRoot: REPO_ROOT })),
    ]) {
      const reply = Schema.decodeUnknownSync(NestedVAnswerSchema)(candidate);
      const errs = reply.value.extensions["guild.config-errors"];
      expect(
        errs.some((e) => e.stage === "schema" && e.code === "UnexpectedField" && e.path[0] === "v"),
      ).toBe(true);
    }

    const badJsonReply: unknown = JSON.parse(
      handleStdioCallLine("{not json", { repoRoot: REPO_ROOT }),
    );
    expect(badJsonReply).toMatchObject({ type: "error", code: "INVALID_FRAME" });
  });
});
