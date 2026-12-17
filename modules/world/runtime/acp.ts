import {
  RunnerError,
  RuntimeError,
  defineRuntime,
  type Read,
  type RunnerDebt,
  type RuntimePlugin,
} from "telar/spec";
import { acpRuntime, type AcpRuntimeCfg } from "telar/std";
import { repositoryRule } from "../../primitives/index.ts";
import { pendingFindingsBlock } from "../findings/index.ts";
import { isInvestigator, isolationRequired } from "../investigation.ts";
import {
  cargoAllocationReceipt,
  deriveCargoProofCachePlan,
  provisionCargoProofCache,
} from "../workspace/cargo-proof-cache.ts";
import {
  existingSeatEnvironment,
  prepareSeatEnvironment,
  removeSeatEnvironment,
} from "../workspace/index.ts";

export const GUILD_ACP_RUNTIME_ID = "guild/runtime/acp/1";

/**
 * telar/std's ACP runtime run in the guild seat's environment: a project seat's turn runs in its
 * git worktree on `seat/<installation>/<seat>` with the worktree preface, a new session's first
 * prompt then lists the seat's pending findings, every worker turn ends its prefix with the
 * repository rule (plus an assigned Cargo cache receipt when opted in), and the seat's end removes
 * that worktree. `telar attach` resumes the held session in that same directory, found from the
 * seat without preparing anything. Transport, outcome, transcripts and pricing stay acpRuntime's.
 */
export const guildAcpRuntime: RuntimePlugin<typeof GUILD_ACP_RUNTIME_ID, AcpRuntimeCfg> =
  defineRuntime({
    id: GUILD_ACP_RUNTIME_ID,
    modes: acpRuntime.modes,
    cfg: acpRuntime.cfg,
    start: (input, powers) => {
      if (isInvestigator(input.seat.role))
        throw new RuntimeError("ISOLATION_REQUIRED", isolationRequired);
      const cargoPlan = deriveCargoProofCachePlan(input.seat, input.profile.cfg.env, powers);
      if (cargoPlan !== undefined) provisionCargoProofCache(cargoPlan, input.seat, powers);
      const { dir, preface } = prepareSeatEnvironment(input.seat, powers);
      const promptPrefix = [
        preface,
        newSessionFindings(input.session, input.debts, powers.read),
        repositoryRule(input.seat.role),
        cargoPlan !== undefined ? cargoAllocationReceipt(cargoPlan) : "",
      ]
        .filter((part) => part.length > 0)
        .join("\n\n");
      const spec = acpRuntime.start({ ...input, workspace: dir }, powers);
      const env =
        cargoPlan === undefined
          ? spec.env
          : {
              ...spec.env,
              CARGO_TARGET_DIR: cargoPlan.targetDir,
              CARGO_BUILD_BUILD_DIR: cargoPlan.buildDir,
            };
      return {
        ...spec,
        ...(env !== undefined ? { env } : {}),
        ...(promptPrefix.length > 0 ? { promptPrefix } : {}),
      };
    },
    outcome: acpRuntime.outcome,
    end: ({ seat }, powers) => removeSeatEnvironment(seat, powers),
    resumeCmd: (profile, session, _workspace, context) => {
      if (context === undefined)
        throw new RuntimeError(
          "INVALID_INPUT",
          "runtime:resume-cmd needs the held seat; run telar attach with telar 6.35.0 or later",
        );
      const cargoPlan = deriveCargoProofCachePlan(context.seat, profile.cfg.env, context.powers);
      const { dir } = existingSeatEnvironment(context.seat, context.powers);
      const resume = acpRuntime.resumeCmd?.(profile, session, dir);
      if (resume === undefined) return undefined;
      const args = resume.args ?? [];
      const append = context.roleGuide;
      const cmd =
        append &&
        /(?:^|[/\\])claude(?:\.exe)?$/u.test(resume.executable) &&
        !args.some(
          (arg) => /^--(?:append-)?system-prompt(?:-file)?(?:=|$)/u.test(arg) || arg === "--",
        )
          ? { ...resume, args: [...args, "--append-system-prompt", append] }
          : resume;
      if (cargoPlan === undefined) return cmd;
      return {
        ...cmd,
        env: {
          ...cmd.env,
          CARGO_TARGET_DIR: cargoPlan.targetDir,
          CARGO_BUILD_BUILD_DIR: cargoPlan.buildDir,
        },
      };
    },
    ...(acpRuntime.transcriptPath !== undefined
      ? { transcriptPath: acpRuntime.transcriptPath }
      : {}),
    ...(acpRuntime.since !== undefined ? { since: acpRuntime.since } : {}),
  });

/**
 * The findings block for a new session, whose thread starts without them; a stored session ref
 * already holds them. A failed query fails the turn, so telar retries it.
 */
function newSessionFindings(session: string, debts: readonly RunnerDebt[], read: Read): string {
  if (session !== "new") return "";
  try {
    return pendingFindingsBlock(debts, read);
  } catch (err) {
    if (err instanceof RunnerError) throw new RuntimeError("RUNTIME_ERROR", err.message);
    throw err;
  }
}
