import {
  RunnerError,
  RuntimeError,
  defineRuntime,
  type Read,
  type RunnerDebt,
  type RuntimePlugin,
} from "telar/spec";
import { acpRuntime, type AcpRuntimeCfg } from "telar/std";
import { cargoTargetRule } from "../../primitives/index.ts";
import { pendingFindingsBlock } from "../findings/index.ts";
import { isInvestigator, isolationRequired } from "../investigation.ts";
import {
  existingSeatEnvironment,
  prepareSeatEnvironment,
  removeSeatEnvironment,
} from "../workspace/index.ts";

export const GUILD_ACP_RUNTIME_ID = "guild/runtime/acp/1";

/**
 * telar/std's ACP runtime run in the guild seat's environment: a project seat's turn runs in its
 * git worktree on `seat/<installation>/<seat>` with the worktree preface, a new session's first
 * prompt then lists the seat's pending findings, every worker turn ends its prefix with the Cargo
 * target rule, and the seat's end removes that worktree.
 * `telar attach` resumes the held session in that same directory, found from the seat without
 * preparing anything. Transport, outcome, transcripts and pricing stay acpRuntime's.
 */
export const guildAcpRuntime: RuntimePlugin<typeof GUILD_ACP_RUNTIME_ID, AcpRuntimeCfg> =
  defineRuntime({
    id: GUILD_ACP_RUNTIME_ID,
    modes: acpRuntime.modes,
    cfg: acpRuntime.cfg,
    start: (input, powers) => {
      if (isInvestigator(input.seat.role))
        throw new RuntimeError("ISOLATION_REQUIRED", isolationRequired);
      const { dir, preface } = prepareSeatEnvironment(input.seat, powers);
      const promptPrefix = [
        preface,
        newSessionFindings(input.session, input.debts, powers.read),
        cargoTargetRule(input.seat.role),
      ]
        .filter((part) => part.length > 0)
        .join("\n\n");
      const spec = acpRuntime.start({ ...input, workspace: dir }, powers);
      return { ...spec, ...(promptPrefix.length > 0 ? { promptPrefix } : {}) };
    },
    outcome: acpRuntime.outcome,
    end: ({ seat }, powers) => removeSeatEnvironment(seat, powers),
    resumeCmd: (profile, session, _workspace, context) => {
      if (context === undefined)
        throw new RuntimeError(
          "INVALID_INPUT",
          "runtime:resume-cmd needs the held seat; run telar attach with telar 6.35.0 or later",
        );
      const { dir } = existingSeatEnvironment(context.seat, context.powers);
      return acpRuntime.resumeCmd?.(profile, session, dir);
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
