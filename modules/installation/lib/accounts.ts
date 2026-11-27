// The only place caps live. A change here applies to every lane at the next seat opened or woken.
import { runtime } from "telar-proto/core/protocol";

export const primary = runtime("bb.acp-claude.primary", { account: "primary", cap: 0.95 });
export const gemini = runtime("bb.gemini.default", { account: "gemini", cap: 0.95 });
export const codex = runtime("bb.codex.default", { account: "codex", cap: 0.95 });
