import { defineSurface, type StandardSchema, type SurfacePlugin } from "telar/spec";
import { terminalSurface, type TerminalSurfaceCfg } from "telar/std";

export const GUILD_BB_SURFACE_ID = "guild/surface/bb/1";

const terminalCfg = terminalSurface.cfg["~standard"];

/** Only `{}` is valid. telar's terminal check misses an own `""` key, so it is refused first. */
const bbSurfaceCfg: StandardSchema<TerminalSurfaceCfg> = {
  "~standard": {
    ...terminalCfg,
    vendor: "guild",
    validate: (raw) =>
      typeof raw === "object" && raw !== null && !Array.isArray(raw) && Object.hasOwn(raw, "")
        ? { issues: [{ path: [""], message: 'unknown ""' }] }
        : terminalCfg.validate(raw),
  },
};

/**
 * telar's terminal surface run in a bb environment terminal: the inbox is the terminal's, and
 * `telar attach` runs the runtime's resume command unchanged on the inherited tty. bb still
 * wakes roles through guild/runner/bb/1; choosing this surface changes no wake.
 */
export const guildBbSurface: SurfacePlugin<typeof GUILD_BB_SURFACE_ID, TerminalSurfaceCfg> =
  defineSurface({
    id: GUILD_BB_SURFACE_ID,
    cfg: bbSurfaceCfg,
    inbox: terminalSurface.inbox,
    attach: terminalSurface.attach,
  });
