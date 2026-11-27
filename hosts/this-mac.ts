// This Mac: the runtimes the specs may name, and how each runs here.
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { claude } from "telar-proto/op/claude.ts";
import type { Runtime } from "telar-proto/op/turns.ts";

const op = fileURLToPath(import.meta.resolve("telar-proto/bin/telar"));

export const runtimes: Readonly<Record<string, Runtime>> = {
  "claude.personal2.sonnet": claude({
    model: "sonnet",
    configDir: join(homedir(), ".cc-subscription-switch/accounts/personal2"),
    allow: [`Bash(${op}:*)`, "Read", "Write"],
  }),
};
