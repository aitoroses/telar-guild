// A host whose one runtime ends each turn at once, as a turn that read its messages and did nothing.
// For tests that drive the real op command with real processes and no model.
import type { Runtime } from "telar-proto/op/turns.ts";

const instant: Runtime = {
  turn: (t) => ({
    argv: [
      "sh",
      "-c",
      `echo '{"type":"result","session_id":"s","total_cost_usd":0.001,"usage":{"iterations":[{"input_tokens":100}]}}'`,
    ],
    session: t.session ?? "s",
  }),
  read: (out) => {
    const j = JSON.parse(out.trim().split("\n").at(-1)!) as {
      session_id: string;
      total_cost_usd: number;
    };
    return { session: j.session_id, context: 100, usd: j.total_cost_usd };
  },
};
export const runtimes = { "claude.personal2.sonnet": instant };
