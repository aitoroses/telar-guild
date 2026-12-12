import { RuntimeError, defineRuntime, type RuntimePlugin } from "telar/spec";
import { acpRuntime, type AcpRuntimeCfg } from "telar/std";
import { isInvestigator, isolationRequired } from "../investigation.ts";
import {
  WORKTREE_PREFACE,
  prepareSeatEnvironment,
  removeSeatEnvironment,
} from "../workspace/index.ts";

export const GUILD_ACP_RUNTIME_ID = "guild/runtime/acp/1";

/**
 * telar/std's ACP runtime run in the guild seat's environment: a project seat's turn runs in its
 * git worktree on `seat/<installation>/<seat>` with the worktree preface, and the seat's end
 * removes that worktree. Transport, outcome and pricing stay acpRuntime's.
 */
export const guildAcpRuntime: RuntimePlugin<typeof GUILD_ACP_RUNTIME_ID, AcpRuntimeCfg> =
  defineRuntime({
    id: GUILD_ACP_RUNTIME_ID,
    modes: acpRuntime.modes,
    cfg: acpRuntime.cfg,
    start: (input, powers) => {
      if (isInvestigator(input.seat.role))
        throw new RuntimeError("ISOLATION_REQUIRED", isolationRequired);
      const { dir, hasWorktree } = prepareSeatEnvironment(input.seat, powers);
      const spec = acpRuntime.start({ ...input, workspace: dir }, powers);
      return { ...spec, ...(hasWorktree ? { promptPrefix: WORKTREE_PREFACE } : {}) };
    },
    outcome: acpRuntime.outcome,
    end: ({ seat }, powers) => removeSeatEnvironment(seat, powers),
    ...(acpRuntime.transcriptPath !== undefined
      ? { transcriptPath: acpRuntime.transcriptPath }
      : {}),
  });
