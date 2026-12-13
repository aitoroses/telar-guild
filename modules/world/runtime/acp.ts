import { RuntimeError, defineRuntime, type RuntimePlugin } from "telar/spec";
import { acpRuntime, type AcpRuntimeCfg } from "telar/std";
import { isInvestigator, isolationRequired } from "../investigation.ts";
import {
  existingSeatEnvironment,
  prepareSeatEnvironment,
  removeSeatEnvironment,
} from "../workspace/index.ts";

export const GUILD_ACP_RUNTIME_ID = "guild/runtime/acp/1";

/**
 * telar/std's ACP runtime run in the guild seat's environment: a project seat's turn runs in its
 * git worktree on `seat/<installation>/<seat>` with the worktree preface, and the seat's end
 * removes that worktree. `telar attach` resumes the held session in that same directory, found
 * from the seat without preparing anything. Transport, outcome, transcripts and pricing stay
 * acpRuntime's.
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
      const spec = acpRuntime.start({ ...input, workspace: dir }, powers);
      return { ...spec, ...(preface.length > 0 ? { promptPrefix: preface } : {}) };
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
