import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  type Runner,
  type RunnerLabels,
  type RunnerPowers,
  type RunnerReport,
  type RunnerSeatRef,
} from "telar/spec";
import {
  BB_DEFAULT_BIN,
  bbArchiveArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbTellArgs,
  bbThreadTitle,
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

const optStr = (description: string, def?: string) =>
  Schema.optionalKey(
    Schema.NonEmptyString.pipe(
      Schema.annotate({ description, ...(def !== undefined ? { default: def } : {}) }),
    ),
  );

export const BbOptionsSchema: Schema.Top & Schema.Decoder<BbOptions> = Schema.Struct({
  bin: optStr("Executable name or path on `PATH` for the `bb` CLI.", BB_DEFAULT_BIN),
  project: optStr("Passed as `--project <id>` on `bb thread spawn`."),
  environment: optStr("Passed as `--environment <id>` on `bb thread spawn`."),
  parentThread: optStr("Passed as `--parent-thread <id>` on `bb thread spawn`."),
  provider: optStr("Passed as `--provider <id>` on `bb thread spawn` and reported as `provider`."),
  model: optStr("Passed as `--model <id>` on `bb thread spawn` and reported as `model`."),
  effort: Schema.optionalKey(
    BbEffortSchema.pipe(
      Schema.annotate({
        description:
          "Passed as `--reasoning-level <effort>` on `bb thread spawn` and reported as `effort`.",
      }),
    ),
  ),
});

/** Single seam for choosing a bb parent thread; fed from static options until seat context settles. */
export function resolveParentThread(_seat: RunnerSeatRef, options: BbOptions): string | undefined {
  return options.parentThread;
}

const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;

function buildLabels(thread: string, options: BbOptions, providerId?: string): RunnerLabels {
  const provider = providerId ?? options.provider;
  return {
    runner: "bb",
    thread,
    ...(provider !== undefined ? { provider } : {}),
    ...(options.model !== undefined ? { model: options.model } : {}),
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
  const shown = parseBbShow(runBb(options, bbShowArgs(ref), powers), ref);
  if (shown.state === "ended") return { ref: shown.id, state: "ended" };
  return {
    ref: shown.id,
    state: shown.state,
    labels: buildLabels(shown.id, options, shown.providerId),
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
