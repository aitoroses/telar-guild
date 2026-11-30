import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  type Runner,
  type RunnerLabels,
  type RunnerPowers,
  type RunnerReport,
  type RunnerSeatRef,
  type RunnerWork,
} from "telar/spec";
import {
  BB_DEFAULT_BIN,
  bbArchiveArgs,
  bbLogArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbTellArgs,
  bbThreadTitle,
  parseBbLogWork,
  parseBbShow,
  parseBbSpawn,
} from "./bb-cli.ts";

export const BB_RUNNER_ID = "guild/runner/bb/1" as const;

export const BbEffortSchema: Schema.Literals<readonly ["low", "medium", "high", "xhigh", "max"]> =
  Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

export type BbEffort = Schema.Schema.Type<typeof BbEffortSchema>;

export interface BbOptions {
  readonly bin?: string | undefined;
  readonly project?: string | undefined;
  readonly environment?: string | undefined;
  readonly parentThread?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
}

export const BbOptionsSchema: Schema.Top & Schema.Decoder<BbOptions> = Schema.Struct({
  bin: Schema.optionalKey(Schema.NonEmptyString),
  project: Schema.optionalKey(Schema.NonEmptyString),
  environment: Schema.optionalKey(Schema.NonEmptyString),
  parentThread: Schema.optionalKey(Schema.NonEmptyString),
  provider: Schema.optionalKey(Schema.NonEmptyString),
  model: Schema.optionalKey(Schema.NonEmptyString),
  effort: Schema.optionalKey(BbEffortSchema),
});

/** Single seam for choosing a bb parent thread; fed from static options until seat context settles. */
export function resolveParentThread(_seat: RunnerSeatRef, options: BbOptions): string | undefined {
  return options.parentThread;
}

const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;

function buildLabels(
  thread: string,
  options: BbOptions,
  extra?: { providerId?: string | undefined; model?: string | undefined },
): RunnerLabels {
  const account = extra?.providerId ?? options.provider;
  const model = extra?.model ?? options.model;
  return {
    runner: "bb",
    thread,
    ...(account !== undefined ? { account } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(options.effort !== undefined ? { effort: options.effort } : {}),
  };
}

function runBb(
  options: BbOptions,
  args: readonly string[],
  powers: RunnerPowers,
  extra?: { stdin?: string; seat?: RunnerSeatRef },
): string {
  const out = powers.process({
    executable: bbBin(options),
    args,
    ...(extra?.stdin !== undefined ? { stdin: extra.stdin } : {}),
    ...(extra?.seat !== undefined
      ? { env: { TELAR_SEAT: `${extra.seat.installation}/${extra.seat.seat}` } }
      : {}),
  });
  if (out.exitCode !== 0) {
    throw new RunnerError(
      "RUNNER_ERROR",
      `bb ${args.slice(0, 2).join(" ")} failed: ${out.stderr.trim()}`,
    );
  }
  return out.stdout;
}

function wakeBb(
  seat: RunnerSeatRef,
  prompt: string,
  ref: string | undefined,
  options: BbOptions,
  powers: RunnerPowers,
): RunnerReport {
  if (ref !== undefined) {
    runBb(options, bbTellArgs(ref), powers, { stdin: prompt, seat });
    return { ref, state: "working" };
  }
  const title = bbThreadTitle(seat.installation, seat.seat, seat.role);
  const parentThread = resolveParentThread(seat, options);
  const args = bbSpawnArgs({ ...options, title, parentThread });
  const { id } = parseBbSpawn(runBb(options, args, powers, { stdin: prompt, seat }));
  return { ref: id, state: "working", labels: buildLabels(id, options) };
}

function pollBb(ref: string, options: BbOptions, powers: RunnerPowers): RunnerReport {
  const out = powers.process({ executable: bbBin(options), args: bbShowArgs(ref) });
  if (out.exitCode !== 0) return { ref, state: "ended" };
  const shown = parseBbShow(out.stdout, ref);
  if (shown.state === "ended") return { ref: shown.id, state: "ended" };
  let work: readonly RunnerWork[] = [];
  if (shown.state === "idle") {
    const logOut = powers.process({ executable: bbBin(options), args: bbLogArgs(shown.id) });
    if (logOut.exitCode === 0) work = parseBbLogWork(logOut.stdout, shown.id);
    if (work.length === 0 && shown.completedTurns !== undefined && shown.completedTurns > 0) {
      const epoch = "1970-01-01T00:00:00Z";
      work = [
        {
          id: `${shown.id}:turn:${String(shown.completedTurns)}`,
          startedAt: epoch,
          endedAt: epoch,
          readings: {},
        },
      ];
    }
  }
  return {
    ref: shown.id,
    state: shown.state,
    labels: buildLabels(shown.id, options, { providerId: shown.providerId, model: shown.model }),
    ...(work.length > 0 ? { work } : {}),
  };
}

export const bbRunner: Runner<typeof BB_RUNNER_ID, BbOptions> = defineRunner({
  id: BB_RUNNER_ID,
  options: Schema.toStandardSchemaV1(BbOptionsSchema, {
    parseOptions: { onExcessProperty: "error" },
  }),
  wake: ({ seat, prompt, ref, options }, powers) => wakeBb(seat, prompt, ref, options, powers),
  poll: ({ ref, options }, powers) => pollBb(ref, options, powers),
  end: ({ ref, options }, powers) => {
    runBb(options, bbArchiveArgs(ref), powers);
  },
});
