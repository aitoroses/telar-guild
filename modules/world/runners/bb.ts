import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  RunnerError,
  defineRunner,
  type Runner,
  type RunnerHolder,
  type RunnerReport,
  type RunnerSeatRef,
  type WorldPowers,
} from "telar/spec";
import { gitWorkspace, type GitRepo, type GitWorkspaceRoots } from "telar/std";
import {
  BB_DEFAULT_BIN,
  bbArchiveArgs,
  bbProjectCreateArgs,
  bbShowArgs,
  bbSpawnArgs,
  bbStopArgs,
  bbTellArgs,
  bbThreadTitle,
  parseBbProjectCreate,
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
  project: optStr(
    "Passed as `--project <id>` on `bb thread spawn`. When unset, `bb project create --name <installation> --root <roots/config> --json` ensures a project automatically.",
  ),
  parentThread: optStr(
    "Passed as `--parent-thread <id>` on `bb thread spawn`. When unset, derived from active parent seat holders (`lead`, `area`, or `chief-of-staff`).",
  ),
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

const ProjectRepoRuleSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  remote: Schema.NonEmptyString,
  defaultBranch: Schema.NonEmptyString,
});

const GuildRulesSchema = Schema.Struct({
  projects: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Struct({ repos: Schema.Array(ProjectRepoRuleSchema) })),
  ),
});

const decodeGuildRules = Schema.decodeUnknownResult(GuildRulesSchema);

export function resolveParentThread(
  seat: RunnerSeatRef,
  options: BbOptions,
  powers: Pick<WorldPowers, "read">,
): string | undefined {
  if (options.parentThread !== undefined) return options.parentThread;
  const seatThread = (role: string, eligibleFor?: string): string | undefined => {
    const seats = powers.read.seats({
      role,
      ...(eligibleFor !== undefined ? { eligibleFor } : {}),
    });
    for (const s of seats) {
      if (s.id === seat.seat) continue;
      const thread = s.holder?.["thread"];
      if (typeof thread === "string" && thread.length > 0) return thread;
    }
    return undefined;
  };
  const caseId =
    seat.binding.kind === "case" || seat.binding.kind === "ancestor"
      ? seat.binding.case_id
      : undefined;
  switch (seat.role) {
    case "chief-of-staff":
    case "maintainer":
    case "user":
      return undefined;
    case "area":
    case "area-architect":
    case "lead":
    case "architect":
      return seatThread("chief-of-staff");
    case "topic":
      return seatThread("area", caseId) ?? seatThread("chief-of-staff");
    case "builder":
    case "verifier":
    case "reviewer":
      return seatThread("lead", caseId) ?? seatThread("chief-of-staff");
    default:
      return undefined;
  }
}

const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;

function requireRoot(
  powers: WorldPowers,
  name: "config" | "home" | "repos" | "workspaces",
): string {
  const dir = powers.roots[name];
  if (typeof dir !== "string" || dir.length === 0) {
    throw new RunnerError(
      "RUNNER_ERROR",
      name === "config"
        ? 'missing root "config" on WorldPowers'
        : `missing granted root ${JSON.stringify(name)}; grant roots: [{ root: ${JSON.stringify(name)} }] to guild`,
    );
  }
  return dir;
}

function workspaceRoots(powers: WorldPowers): GitWorkspaceRoots {
  return {
    repos: requireRoot(powers, "repos"),
    workspaces: requireRoot(powers, "workspaces"),
  };
}

function seatProject(seat: RunnerSeatRef, powers: WorldPowers): string | undefined {
  const { binding } = seat;
  if (binding.kind === "field") {
    return binding.field === "project" && binding.value.length > 0 ? binding.value : undefined;
  }
  if (binding.kind === "case") {
    const value = powers.read.case(binding.case_id)?.data["project"];
    return typeof value === "string" && value.length > 0 ? value : undefined;
  }
  return undefined;
}

function projectGitRepos(
  project: string,
  powers: WorldPowers,
): Result.Result<readonly GitRepo[], string> {
  const decoded = decodeGuildRules(powers.read.rules());
  if (Result.isFailure(decoded)) {
    return Result.fail(`adopted rules are invalid: ${String(decoded.failure)}`);
  }
  const entry = decoded.success.projects?.[project];
  if (entry === undefined || entry.repos.length === 0) {
    return Result.fail(`project ${JSON.stringify(project)} has no repos in adopted rules`);
  }
  return Result.succeed(
    entry.repos.map((repo) => ({
      id: repo.id,
      url: repo.remote,
      base: repo.defaultBranch,
    })),
  );
}

function prepareSeatEnvironment(seat: RunnerSeatRef, powers: WorldPowers): string {
  const project = seatProject(seat, powers);
  if (project === undefined) {
    return requireRoot(powers, "home");
  }
  const repos = projectGitRepos(project, powers);
  if (Result.isFailure(repos)) {
    throw new RunnerError("RUNNER_ERROR", repos.failure);
  }
  const workspace = gitWorkspace(powers, workspaceRoots(powers)).prepare({
    seat: seat.seat,
    branch: `seat/${seat.installation}/${seat.seat}`,
    repos: repos.success,
  });
  return workspace.repos.length === 1 && workspace.repos[0] !== undefined
    ? workspace.repos[0].dir
    : workspace.dir;
}

function buildHolder(thread: string, options: BbOptions, providerId?: string): RunnerHolder {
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
  powers: WorldPowers,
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
  powers: WorldPowers,
): RunnerReport {
  if (ref !== undefined) {
    runBb(options, bbTellArgs(ref), powers, { stdin: prompt, seat });
    return { ref, state: "working" };
  }
  const environment = prepareSeatEnvironment(seat, powers);
  const project =
    options.project ??
    parseBbProjectCreate(
      runBb(options, bbProjectCreateArgs(seat.installation, requireRoot(powers, "config")), powers),
    ).id;
  const title = bbThreadTitle(seat, powers.read);
  const parentThread = resolveParentThread(seat, options, powers);
  const args = bbSpawnArgs({ ...options, project, environment, title, parentThread });
  const { id } = parseBbSpawn(runBb(options, args, powers, { stdin: prompt, seat }));
  return { ref: id, state: "working", holder: buildHolder(id, options) };
}

function pollBb(ref: string, options: BbOptions, powers: WorldPowers): RunnerReport {
  const shown = parseBbShow(runBb(options, bbShowArgs(ref), powers), ref);
  if (shown.state === "ended") return { ref: shown.id, state: "ended" };
  return {
    ref: shown.id,
    state: shown.state,
    holder: buildHolder(shown.id, options, shown.providerId),
  };
}

function endBb(seat: RunnerSeatRef, ref: string, options: BbOptions, powers: WorldPowers): void {
  runBb(options, bbArchiveArgs(ref), powers);
  runBb(options, bbStopArgs(ref), powers);
  const project = seatProject(seat, powers);
  if (project === undefined) return;
  const repos = projectGitRepos(project, powers);
  if (Result.isFailure(repos)) return;
  gitWorkspace(powers, workspaceRoots(powers)).remove({
    seat: seat.seat,
    repos: repos.success.map((repo) => repo.id),
  });
}

export const bbRunner: Runner<typeof BB_RUNNER_ID, BbOptions> = defineRunner({
  id: BB_RUNNER_ID,
  options: Schema.toStandardSchemaV1(BbOptionsSchema, {
    parseOptions: { onExcessProperty: "error" },
  }),
  wake: ({ seat, prompt, ref, options }, powers) => wakeBb(seat, prompt, ref, options, powers),
  poll: ({ ref, options }, powers) => pollBb(ref, options, powers),
  end: ({ seat, ref, options }, powers) => endBb(seat, ref, options, powers),
});
