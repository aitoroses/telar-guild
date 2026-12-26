import * as Schema from "effect/Schema";
import {
  defineRunner,
  RunnerError,
  type ProcessGrantDecl,
  type Runner,
  type RunnerReport,
  type RunnerSeatRef,
  type WorldPowers,
} from "telar/spec";
import { parseIsoMs } from "./iso-time.ts";

/** Ordinary ACP and shell seats inherit authority an investigator must never get. */
export const investigationSeats = {
  retro: { manual: true },
  gardener: { manual: true },
} as const;

export const isInvestigator = (role: string): boolean => Object.hasOwn(investigationSeats, role);

export const isolationRequired =
  "Investigation requires isolation from credentials, network and host workspaces.";

export const investigationId = "guild/runner/investigation/1";
const executable = "guild-investigate";
export const investigationGrants: readonly ProcessGrantDecl[] = ["start", "poll", "end"].map(
  (op) => ({
    executable,
    args: [op],
  }),
);

function invalid(reason: string): never {
  throw new RunnerError("INVESTIGATION_FAILED", reason);
}

function key(seat: RunnerSeatRef): string {
  const { installation, role, binding } = seat;
  if (!isInvestigator(role) || binding.kind !== "case")
    invalid("Expected a case-bound investigator");
  return [installation, seat.seat, binding.case_id, role].join(":");
}

function call(powers: WorldPowers, op: string, input: object) {
  const result = powers.process({
    executable,
    args: [op],
    stdin: JSON.stringify(input),
    timeoutMs: 5000,
  });
  if (result.exitCode !== 0) invalid("Investigation worker failed to " + op);
  return result.stdout;
}

const fields = Schema.Record(Schema.String, Schema.Unknown);
const cost = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0));
const isSubtotal = Schema.is(
  Schema.Struct({
    startedAt: Schema.NonEmptyString,
    endedAt: Schema.NonEmptyString,
    analystUsd: cost,
  }),
);
function ordered(startedAt: string, endedAt: string) {
  const start = parseIsoMs(startedAt);
  const end = parseIsoMs(endedAt);
  return start !== undefined && end !== undefined && start <= end;
}

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ state: Schema.Literal("working") }),
      Schema.Struct({
        state: Schema.Literal("failed"),
        reason: Schema.optional(Schema.String),
        location: Schema.optional(Schema.Unknown),
        usage: Schema.optional(Schema.Unknown),
      }),
      Schema.Struct({
        state: Schema.Literal("done"),
        startedAt: Schema.NonEmptyString,
        endedAt: Schema.NonEmptyString,
        usd: Schema.optional(cost),
        analystUsd: Schema.optional(cost),
        summary: Schema.NonEmptyString,
        proposal: Schema.optional(fields),
        interview: Schema.optional(fields),
        observation: Schema.optional(fields),
        report: Schema.optional(fields),
      }),
    ]),
  ),
);

function failureSummary(reason: string | undefined, source: unknown, location: unknown) {
  switch (reason) {
    case "unavailable":
      return "No eligible visible outcome. Check the target before opening a replacement.";
    case "revision":
      return "Revision unavailable. Verify a named repository ref contains the exact measured commit.";
    case "catalog":
      return "No usable source catalog. Check the entries and size limits before selection.";
    case "no-match":
      return "No excerpts selected. Check coverage or supply measured locations.";
    case "invalid-picks":
      return "Invalid excerpt selection. Check for one to five distinct catalog numbers.";
    case "source": {
      const files = source && typeof source === "object" && "files" in source && source.files;
      const label =
        Array.isArray(files) &&
        typeof location === "number" &&
        Number.isSafeInteger(location) &&
        location >= 1 &&
        location <= files.length
          ? "Source location " + location
          : "Source";
      return label + " unavailable. Check the worker's file policy, repository and line number.";
    }
    case "analysis":
      return "Analyst did not return a valid report. Check the scope and worker diagnostics.";
    default:
      return "Investigation worker failed. Inspect the worker before retrying.";
  }
}

// Workers return findings only. The runner owns the target and the answer tags.
// The host checks each answer against the live case and acting seat.
function poll(ref: string, powers: WorldPowers): RunnerReport {
  const [, , id, role] = ref.split(":");
  if (!id || !role || !isInvestigator(role)) invalid("Invalid investigation reference");
  const current = powers.read.case(id);
  if (
    !current ||
    current.phase !== "open" ||
    current.protocol !== (role === "retro" ? "retro" : "garden") ||
    !["analyzing", "gardening", "collecting-1"].includes(current.state)
  )
    return { ref, state: "idle" };
  const result = decode(call(powers, "poll", { ref }));
  if (result.state === "working") return { ref, state: "working" };
  if (result.state === "failed") {
    const summary = failureSummary(
      result.reason,
      role === "gardener" ? current.data["source"] : undefined,
      result.location,
    );
    return {
      ref,
      state: "idle",
      answers: [{ case: id, payload: { _tag: "Blocked", summary } }],
      ...(isSubtotal(result.usage) &&
      Number.isFinite(result.usage.analystUsd) &&
      ordered(result.usage.startedAt, result.usage.endedAt)
        ? { work: work(ref, id, result.usage) }
        : {}),
    };
  }
  const { summary, interview, proposal, report } = result;
  const answers = [];
  if (current.state !== "collecting-1") {
    if (result.observation) {
      if (role !== "retro") invalid("Observation requires Retro");
      answers.push({ case: id, payload: { ...result.observation, _tag: "Observe" } });
    }
    if (interview) {
      if (role !== "retro" || current.data["interviews"] !== true)
        invalid("Interview not permitted");
      answers.push({ case: id, payload: { ...interview, _tag: "InterviewNote" } });
    }
    if (proposal) answers.push({ case: id, payload: { ...proposal, _tag: "Propose" } });
  }
  answers.push({
    case: id,
    payload: {
      _tag: proposal ? "Submit" : "Clean",
      summary,
      ...(report && role === "retro" ? { report } : {}),
    },
  });
  return {
    ref,
    state: "idle",
    answers,
    work: work(ref, id, result, result.usd),
  };
}

function work(
  ref: string,
  id: string,
  {
    startedAt,
    endedAt,
    analystUsd,
  }: { startedAt: string; endedAt: string; analystUsd?: number | undefined },
  usd?: number,
): NonNullable<RunnerReport["work"]> {
  return [
    {
      id: ref,
      startedAt,
      endedAt,
      cases: [id],
      ...(usd === undefined && analystUsd === undefined
        ? {}
        : {
            evidence: {
              readings: usd === undefined ? { "analyst.usd": analystUsd } : { usd },
              readingsScope: "turn",
            },
          }),
    },
  ];
}

export const investigationRunner: Runner<
  typeof investigationId,
  Record<string, never>
> = defineRunner({
  id: investigationId,
  options: Schema.toStandardSchemaV1(Schema.Record(Schema.String, Schema.Never)),
  wake({ seat, debts, ref }, powers) {
    const identity = key(seat);
    if (ref !== undefined && ref !== identity) invalid("Mismatched investigation");
    const id = seat.binding.kind === "case" ? seat.binding.case_id : "";
    const current = powers.read.case(id);
    if (
      !current ||
      current.phase !== "open" ||
      current.protocol !== (seat.role === "retro" ? "retro" : "garden") ||
      !debts.some((d) => d.case === id && d.role === seat.role)
    )
      invalid("No matching investigation debt");
    if (ref === undefined) {
      const { project, repo, mode, prompt, targetOutcome, targetWork, interviews } = current.data;
      call(powers, "start", {
        ref: identity,
        project,
        repo,
        mode,
        prompt,
        source: current.data["source"],
        targetOutcome,
        targetWork,
        interviews,
      });
    }
    return { ref: identity, state: "working" };
  },
  poll: ({ ref }, powers) => poll(ref, powers),
  end({ seat, ref }, powers) {
    if (ref !== key(seat)) invalid("Mismatched investigation");
    call(powers, "end", { ref });
  },
});
