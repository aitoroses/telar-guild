import type { ProcessGrantDecl, RunnerSeatRef, WorldPowers } from "telar/spec";

export const TELAR_SHOW_TIMEOUT_MS = 2_000;

export const TELAR_SHOW_GRANT: ProcessGrantDecl = Object.freeze({
  executable: "telar",
  args: Object.freeze(["show", "--color", "never", "--no-pager"] as const),
});

/** Runs `telar show --color never --no-pager` for the seat with a short timeout and returns compact text, failing soft to `undefined`. */
export function readSeatShowText(seat: RunnerSeatRef, powers: WorldPowers): string | undefined {
  try {
    const out = powers.process({
      executable: TELAR_SHOW_GRANT.executable,
      args: TELAR_SHOW_GRANT.args ?? [],
      env: { TELAR_SEAT: `${seat.installation}/${seat.seat}` },
      timeoutMs: TELAR_SHOW_TIMEOUT_MS,
    });
    if (out.exitCode !== 0) return undefined;
    const text = out.stdout.trim();
    if (text.length === 0 || text.startsWith("error:") || text.startsWith("{")) {
      return undefined;
    }
    return text;
  } catch {
    return undefined;
  }
}

/** Pastes the seat's `telar show` compact text into the wake prompt, leaving the base prompt unchanged when absent. */
export function attachSeatShow(prompt: string, showText: string | undefined): string {
  return showText === undefined || showText.length === 0 ? prompt : `${prompt}\n\n${showText}`;
}
