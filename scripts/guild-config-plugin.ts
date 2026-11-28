import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  MeasureId,
  ProjectId,
  RepoId,
  admitGuildConfig,
  evaluateMeasure,
  getAdmittedProject,
  getAdmittedRepo,
  resolveSettings,
} from "../modules/config/index.ts";
import type { ResolveTelarOptions } from "../modules/primitives/index.ts";
import {
  MajorityCheckArgsSchema,
  ScoreCheckArgsSchema,
  majorityDecision,
  sameDecision,
  scoreDecision,
  validateAgainstPublishedSchema,
} from "../modules/protocols/index.ts";

const POINT_CONFIG_CHECK = "input:guild.config-check";
const POINT_MAJORITY = "check:guild.majority";
const POINT_SCORE = "check:guild.score";
const DECODE_OPTS = { errors: "all", onExcessProperty: "error" } as const;

export const DECLARE_FRAME: Readonly<{
  readonly type: "declare";
  readonly v: 1;
  readonly name: "guild-config";
  readonly capabilities: readonly string[];
  readonly opens: readonly string[];
  readonly fills: readonly string[];
  readonly wraps: readonly string[];
}> = Object.freeze({
  type: "declare",
  v: 1,
  name: "guild-config",
  capabilities: [],
  opens: [],
  fills: [POINT_CONFIG_CHECK, POINT_MAJORITY, POINT_SCORE],
  wraps: [],
});

const GuildConfigCheckInputSchema = Schema.Struct({
  kind: Schema.Literal("guild.config-check"),
  rawConfig: Schema.optionalKey(Schema.Unknown),
  resolveFor: Schema.optionalKey(Schema.Struct({ projectId: ProjectId, repoId: RepoId })),
  measureCheck: Schema.optionalKey(
    Schema.Struct({
      projectId: ProjectId,
      repoId: RepoId,
      measureId: MeasureId,
      rawAmount: Schema.Union([Schema.Finite, Schema.Null]),
      unit: Schema.String,
    }),
  ),
});

const CallArgsSchema = Schema.Struct({
  stepIndex: Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  input: GuildConfigCheckInputSchema,
  scenarioConfig: Schema.Unknown,
});

const decodeCallArgs = Schema.decodeUnknownResult(CallArgsSchema);

const CheckAnswerWireSchema = Schema.Struct({
  holds: Schema.Boolean,
  evidence: Schema.optionalKey(Schema.NonEmptyString),
});
const encodeCheckAnswer = Schema.encodeSync(CheckAnswerWireSchema);

const CHECK_FILLS: Readonly<Record<string, (args: unknown) => Result.Result<boolean, string>>> = {
  [POINT_MAJORITY]: (args) =>
    Result.map(
      Result.mapError(
        Schema.decodeUnknownResult(MajorityCheckArgsSchema)(args, DECODE_OPTS),
        (e) => e.message,
      ),
      (a) => sameDecision(majorityDecision(a), a.expect),
    ),
  [POINT_SCORE]: (args) =>
    Result.map(
      Result.mapError(
        Schema.decodeUnknownResult(ScoreCheckArgsSchema)(args, DECODE_OPTS),
        (e) => e.message,
      ),
      (a) => sameDecision(scoreDecision(a), a.expect),
    ),
};

interface JsonParseContext {
  readonly source?: string;
}

function isExactDecimalOne(source: string): boolean {
  if (source.startsWith("-")) return false;
  const lower = source.toLowerCase();
  const eIdx = lower.indexOf("e");
  const mantissa = eIdx === -1 ? lower : lower.slice(0, eIdx);
  const exp = eIdx === -1 ? 0n : BigInt(lower.slice(eIdx + 1));
  const dotIdx = mantissa.indexOf(".");
  const intPart = dotIdx === -1 ? mantissa : mantissa.slice(0, dotIdx);
  const fracPart = dotIdx === -1 ? "" : mantissa.slice(dotIdx + 1);
  let digits = `${intPart}${fracPart}`;
  let start = 0;
  while (start < digits.length && digits[start] === "0") start += 1;
  digits = digits.slice(start);
  if (digits.length === 0) return false;
  let end = digits.length;
  while (end > 0 && digits[end - 1] === "0") end -= 1;
  const trailingZeros = BigInt(digits.length - end);
  digits = digits.slice(0, end);
  return digits === "1" && exp - BigInt(fracPart.length) + trailingZeros === 0n;
}

export function validateStdioFrameText(
  rawLine: string,
  options?: ResolveTelarOptions,
): Readonly<Record<string, unknown>> {
  const versionSources = new WeakMap<object, string>();
  const parsed: unknown = JSON.parse(
    rawLine,
    function (this: unknown, key: string, value: unknown, context?: JsonParseContext): unknown {
      if (
        key === "v" &&
        typeof value === "number" &&
        Predicate.isObject(this) &&
        context !== undefined &&
        typeof context.source === "string"
      ) {
        versionSources.set(this, context.source);
      }
      return value;
    },
  );
  validateAgainstPublishedSchema("telar.stdio.v1.schema.json", parsed, options);
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    throw new Error("Stdio frame must be a JSON object");
  }
  if (parsed["type"] === "declare") {
    const vSource = versionSources.get(parsed);
    if (vSource === undefined || !isExactDecimalOne(vSource)) {
      throw new Error(`Invalid declare.v literal: ${String(vSource)}`);
    }
  }
  return parsed;
}

function encodeValidatedFrame(
  frame: Readonly<Record<string, unknown>>,
  options?: ResolveTelarOptions,
): string {
  validateAgainstPublishedSchema("telar.stdio.v1.schema.json", frame, options);
  return JSON.stringify(frame);
}

function errorFrame(
  id: string,
  code: string,
  message: string,
  options?: ResolveTelarOptions,
): string {
  return encodeValidatedFrame({ type: "error", id, code, message }, options);
}

export function handleStdioCallLine(rawLine: string, options?: ResolveTelarOptions): string {
  let frame: Readonly<Record<string, unknown>>;
  try {
    frame = validateStdioFrameText(rawLine, options);
  } catch (err: unknown) {
    return errorFrame(
      "unknown",
      "INVALID_FRAME",
      err instanceof Error ? err.message : String(err),
      options,
    );
  }

  const callId = typeof frame["id"] === "string" ? frame["id"] : "unknown";
  if (frame["type"] !== "call") {
    return errorFrame(
      callId,
      "UNEXPECTED_FRAME",
      `Expected call frame, got ${String(frame["type"])}`,
      options,
    );
  }
  if (frame["wrap"] === true) {
    return errorFrame(callId, "UNSUPPORTED_WRAP", "wrap calls are not supported", options);
  }
  const fill = typeof frame["point"] === "string" ? CHECK_FILLS[frame["point"]] : undefined;
  if (fill !== undefined) {
    const holds = fill(frame["args"]);
    return Result.isFailure(holds)
      ? errorFrame(callId, "INVALID_INPUT", holds.failure, options)
      : encodeValidatedFrame(
          { type: "answer", id: callId, value: encodeCheckAnswer({ holds: holds.success }) },
          options,
        );
  }
  if (frame["point"] !== POINT_CONFIG_CHECK) {
    return errorFrame(
      callId,
      "UNKNOWN_POINT",
      `Unsupported extension point ${String(frame["point"])}`,
      options,
    );
  }

  const decoded = decodeCallArgs(frame["args"], DECODE_OPTS);
  if (Result.isFailure(decoded)) {
    return errorFrame(callId, "INVALID_INPUT", decoded.failure.message, options);
  }

  const { input, scenarioConfig } = decoded.success;
  const targetConfig = input.rawConfig !== undefined ? input.rawConfig : scenarioConfig;
  const admitted = admitGuildConfig(targetConfig);
  const extensions: Record<string, unknown> = {};

  if (Result.isFailure(admitted)) {
    extensions["guild.config-errors"] = admitted.failure;
    return encodeValidatedFrame({ type: "answer", id: callId, value: { extensions } }, options);
  }

  extensions["guild.config-errors"] = [];

  if (input.resolveFor !== undefined) {
    const project = getAdmittedProject(admitted.success, input.resolveFor.projectId);
    const repo = getAdmittedRepo(
      admitted.success,
      input.resolveFor.projectId,
      input.resolveFor.repoId,
    );
    if (project === undefined || repo === undefined) {
      return errorFrame(
        callId,
        "UNKNOWN_TARGET",
        `Unknown project/repo (${input.resolveFor.projectId}/${input.resolveFor.repoId})`,
        options,
      );
    }
    const settings = resolveSettings(admitted.success, {
      areaId: project.data.area,
      projectId: project.data.id,
      repoId: repo.data.id,
    });
    extensions["guild.resolved-project"] = {
      id: project.data.id,
      area: project.data.area,
      kinds: project.data.kinds,
      protocols: project.data.protocols,
      productionReady: project.data.productionReady,
    };
    extensions["guild.resolved-repo"] = {
      repoId: repo.data.id,
      idealPath: repo.data.idealPath,
      recipes: repo.data.recipes,
      ci: repo.data.ci,
      productionCheck: repo.data.productionCheck,
      measures: repo.data.measures,
      settings,
    };
  }

  if (input.measureCheck !== undefined) {
    const repo = getAdmittedRepo(
      admitted.success,
      input.measureCheck.projectId,
      input.measureCheck.repoId,
    );
    if (repo === undefined) {
      return errorFrame(
        callId,
        "UNKNOWN_TARGET",
        `Unknown project/repo (${input.measureCheck.projectId}/${input.measureCheck.repoId})`,
        options,
      );
    }
    const evalRes = evaluateMeasure(
      repo,
      input.measureCheck.measureId,
      input.measureCheck.rawAmount,
      input.measureCheck.unit,
    );
    extensions["guild.measure-result"] = Result.isSuccess(evalRes)
      ? { ok: true, reading: evalRes.success }
      : { ok: false, error: evalRes.failure };
  }

  return encodeValidatedFrame({ type: "answer", id: callId, value: { extensions } }, options);
}

function runStdioServer(): void {
  process.stdout.write(`${encodeValidatedFrame(DECLARE_FRAME)}\n`);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (line.trim().length === 0) return;
    process.stdout.write(`${handleStdioCallLine(line)}\n`);
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runStdioServer();
}
