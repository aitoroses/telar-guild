import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  MeasureId,
  ProjectId,
  RepoId,
  admitGuildConfig,
  admitGuildConfigFile,
  decodeSendHookArgsWire,
  decodeSendVerdict,
  evaluateMeasure,
  getAdmittedProject,
  getAdmittedRepo,
  resolveSettings,
  toTeam,
  toWire,
  type AdmittedGuildConfig,
  type SendHook,
  type SendHookInput,
  type SendHookRef,
  type SendVerdict,
} from "../modules/config/index.ts";
import type { ResolveTelarOptions } from "../modules/primitives/index.ts";
import {
  MajorityCheckArgsSchema,
  ScoreCheckArgsSchema,
  composeGuildSendPolicy,
  majorityDecision,
  sameDecision,
  scoreDecision,
} from "../modules/protocols/index.ts";

const POINT_CONFIG_CHECK = "input:guild.config-check";
const POINT_MAJORITY = "check:guild.majority";
const POINT_SCORE = "check:guild.score";
const POINT_SEND_HOOK = "hook:guild.send";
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
  fills: [POINT_CONFIG_CHECK, POINT_MAJORITY, POINT_SCORE, POINT_SEND_HOOK],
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
  _options?: ResolveTelarOptions,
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
  if (!Predicate.isObject(parsed) || Array.isArray(parsed)) {
    throw new Error("Stdio frame must be a JSON object");
  }
  const type = parsed["type"];
  if (type !== "declare" && type !== "call" && type !== "answer" && type !== "error") {
    throw new Error(`Invalid stdio frame type: ${String(type)}`);
  }
  if (type === "declare") {
    const vSource = versionSources.get(parsed);
    if (vSource === undefined || !isExactDecimalOne(vSource)) {
      throw new Error(`Invalid declare.v literal: ${String(vSource)}`);
    }
    if (typeof parsed["name"] !== "string" || parsed["name"].length === 0) {
      throw new Error("Declare frame requires non-empty name");
    }
  } else if (typeof parsed["id"] !== "string" || parsed["id"].length === 0) {
    throw new Error(`Frame ${type} requires non-empty id`);
  }
  if (type === "call" && (typeof parsed["point"] !== "string" || parsed["point"].length === 0)) {
    throw new Error("Call frame requires non-empty point");
  }
  return parsed;
}

function encodeValidatedFrame(
  frame: Readonly<Record<string, unknown>>,
  _options?: ResolveTelarOptions,
): string {
  return JSON.stringify(frame);
}

const STDERR_LOGGER_LAYER = Logger.layer(
  [
    Logger.make((options) => {
      process.stderr.write(`${Logger.formatSimple.log(options)}\n`);
    }),
  ],
  { mergeWithExisting: false },
);

function errorFrame(
  id: string,
  code: string,
  message: string,
  options?: ResolveTelarOptions,
): string {
  const safeMessage = message.trim().length > 0 ? message : code;
  return encodeValidatedFrame({ type: "error", id, code, message: safeMessage }, options);
}

export interface PluginRuntimeState {
  admittedConfig?: AdmittedGuildConfig;
  loadedHookKey?: string;
  loadedHook?: SendHook;
}

function isSendHookFn(value: unknown): value is SendHook {
  return typeof value === "function";
}

async function resolveSendHook(
  ref: SendHookRef,
  state: PluginRuntimeState,
  repoRoot: string,
): Promise<SendHook> {
  const key = `${ref.module}#${ref.export}`;
  if (state.loadedHookKey === key && state.loadedHook !== undefined) {
    return state.loadedHook;
  }
  const absRoot = path.resolve(repoRoot);
  const absMod = path.resolve(absRoot, ref.module);
  if (absMod !== absRoot && !absMod.startsWith(`${absRoot}${path.sep}`)) {
    throw new Error(`Send hook module ${ref.module} escapes repository root`);
  }
  const modUrl = pathToFileURL(absMod).href;
  // Team hook path comes from admitted config.sendHook.module (T6 §4, ADR 0020).
  // oxlint-disable-next-line module-seams/no-deep-import
  const mod: unknown = await import(modUrl);
  const exported: unknown = Predicate.isObject(mod) ? Reflect.get(mod, ref.export) : undefined;
  if (!isSendHookFn(exported)) {
    throw new Error(`Send hook export "${ref.export}" not found as a function in ${ref.module}`);
  }
  state.loadedHookKey = key;
  state.loadedHook = exported;
  return exported;
}

export function handleStdioCallLine(
  rawLine: string,
  options?: ResolveTelarOptions,
  state?: PluginRuntimeState,
): string {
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

  if (state !== undefined && input.rawConfig === undefined) {
    state.admittedConfig = admitted.success;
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

export async function handleStdioCallLineAsync(
  rawLine: string,
  state: PluginRuntimeState,
  options?: ResolveTelarOptions,
): Promise<string> {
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
  if (frame["type"] !== "call" || frame["point"] !== POINT_SEND_HOOK) {
    return handleStdioCallLine(rawLine, options, state);
  }
  const callId = typeof frame["id"] === "string" ? frame["id"] : "unknown";
  const fail = (code: string, msg: string) => errorFrame(callId, code, msg, options);
  if (frame["wrap"] === true) return fail("UNSUPPORTED_WRAP", "wrap calls are not supported");
  const wireArgs = decodeSendHookArgsWire(frame["args"]);
  if (Result.isFailure(wireArgs)) return fail("INVALID_INPUT", wireArgs.failure.message);
  const teamInput = toTeam(wireArgs.success);
  if (Result.isFailure(teamInput)) return fail("INVALID_INPUT", teamInput.failure.message);
  const hookRef = state.admittedConfig?.data.sendHook;
  const repoRoot = options?.repoRoot ?? process.cwd();
  const teamHook =
    hookRef === undefined
      ? undefined
      : (
          input: SendHookInput,
        ): Effect.Effect<
          SendVerdict,
          { readonly code: "MISSING_HOOK_EXPORT" | "HOOK_ERROR"; readonly message: string }
        > =>
          Effect.gen(function* () {
            const hookFn = yield* Effect.tryPromise({
              try: () => resolveSendHook(hookRef, state, repoRoot),
              catch: (err) => ({
                code: "MISSING_HOOK_EXPORT" as const,
                message: err instanceof Error ? err.message : String(err),
              }),
            });
            const rawVerdict: unknown = yield* Effect.tryPromise({
              try: () => Effect.runPromise(hookFn(input).pipe(Effect.provide(STDERR_LOGGER_LAYER))),
              catch: (err) => ({
                code: "HOOK_ERROR" as const,
                message: err instanceof Error ? err.message : String(err),
              }),
            });
            const decoded = decodeSendVerdict(rawVerdict);
            if (Result.isFailure(decoded)) {
              return yield* Effect.fail({
                code: "HOOK_ERROR" as const,
                message: decoded.failure.message,
              });
            }
            return decoded.success;
          });
  const outcome = await Effect.runPromise(
    Effect.result(composeGuildSendPolicy(teamInput.success, teamHook)),
  );
  if (Result.isFailure(outcome)) {
    return fail(outcome.failure.code, outcome.failure.message);
  }
  const wireVerdict = toWire(outcome.success);
  if (Result.isFailure(wireVerdict)) return fail("HOOK_ERROR", wireVerdict.failure.message);
  return encodeValidatedFrame({ type: "answer", id: callId, value: wireVerdict.success }, options);
}

function loadStartupConfig(argv: readonly string[]): AdmittedGuildConfig | undefined {
  const at = argv.indexOf("--config");
  if (at === -1) return undefined;
  const cfgPath = argv[at + 1];
  if (cfgPath === undefined || cfgPath.length === 0) throw new Error("--config requires a path");
  return admitGuildConfigFile(cfgPath);
}

function runStdioServer(): void {
  const startupConfig = loadStartupConfig(process.argv.slice(2));
  const state: PluginRuntimeState =
    startupConfig !== undefined ? { admittedConfig: startupConfig } : {};
  process.stdout.write(`${encodeValidatedFrame(DECLARE_FRAME)}\n`);
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let chain = Promise.resolve();
  rl.on("line", (line) => {
    if (line.trim().length === 0) return;
    chain = chain.then(async () => {
      const reply = await handleStdioCallLineAsync(line, state);
      process.stdout.write(`${reply}\n`);
    });
  });
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  runStdioServer();
}
