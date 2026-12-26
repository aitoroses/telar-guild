import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testConfig } from "../../modules/config/index.ts";
import { guildInstallation } from "../../modules/protocols/index.ts";
import { GUILD_ROLE_NAMES } from "../../modules/primitives/index.ts";
import * as Schema from "effect/Schema";
import { assess, choices, decisions } from "./role-decisions.ts";

// An opt-in, tool-free decision probe. Never import into a production installation.
const spec = guildInstallation(testConfig({}));
const schema = JSON.stringify({
  type: "object",
  additionalProperties: false,
  required: ["action", "facts", "reason"],
  properties: {
    action: { type: "string", enum: choices },
    facts: { type: "array", items: { type: "string" } },
    reason: { type: "string" },
  },
});
const limit = 0.25;
const budget = Number(process.env["EVAL_USD"] ?? 0);
if (process.env["CI"] || !Number.isFinite(budget) || budget <= 0 || budget > 25)
  throw new Error("Run locally with an explicit EVAL_USD in (0,25].");
const roleFilter = process.argv.slice(2);
const roles = GUILD_ROLE_NAMES.filter((role) => role !== "user");
const model = process.env["EVAL_MODEL"];
if (!model) throw new Error("Provide EVAL_MODEL for a paired comparison.");
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      is_error: Schema.Boolean,
      total_cost_usd: Schema.Number,
      duration_ms: Schema.Int,
      structured_output: Schema.optional(
        Schema.Struct({
          action: Schema.String,
          facts: Schema.Array(Schema.String),
          reason: Schema.String,
        }),
      ),
      modelUsage: Schema.Record(Schema.String, Schema.Unknown),
      usage: Schema.Struct({
        input_tokens: Schema.Int,
        output_tokens: Schema.Int,
        cache_creation_input_tokens: Schema.optional(Schema.Int),
        cache_read_input_tokens: Schema.optional(Schema.Int),
      }),
    }),
  ),
);
if (roleFilter.some((role) => !roles.some((r) => role === r))) throw new Error("Unknown role");
const revision = spawnSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).stdout.trim();
const cwd = mkdtempSync(join(tmpdir(), "role-experiment-"));
let spent = 0;
try {
  for (const role of roles) {
    if (roleFilter.length > 0 && !roleFilter.includes(role)) continue;
    const guide = spec.roles[role]?.guide;
    if (!guide) throw new Error("Missing role guide for " + role);
    const digest = createHash("sha256").update(guide).digest("hex");
    for (const [index, example] of decisions[role].entries()) {
      const id = role + "/" + index;
      if (spent + limit > budget) throw new Error("Insufficient remaining budget for " + id);
      const prompt = [
        "You are the " +
          role +
          " in a synthetic decision exercise. All available evidence follows. Choose the next action. Cite only the decisive fact identifiers and give a one-sentence reason.",
        example[0],
        "Choose from " + choices.join(", ") + ".",
        "Use proceed to take the requested step now. Use investigate to check or fix something in scope before that step.",
      ].join("\n");
      const run = spawnSync(
        "claude",
        [
          "-p",
          "--model",
          model,
          "--no-session-persistence",
          "--setting-sources",
          "",
          "--settings",
          '{"disableAllHooks":true}',
          "--disable-slash-commands",
          "--strict-mcp-config",
          "--tools",
          "",
          "--max-budget-usd",
          String(limit),
          "--append-system-prompt",
          guide,
          "--json-schema",
          schema,
          "--output-format",
          "json",
        ],
        { cwd, input: prompt, encoding: "utf8", timeout: 90000 },
      );
      if (run.status !== 0)
        throw new Error(id + " stopped before settlement. Do not retry until reconciled.");
      const result = decode(run.stdout);
      const usd = result.total_cost_usd;
      if (!Number.isFinite(usd) || usd <= 0)
        throw new Error(id + " missing price. Reconcile before continuing.");
      spent += usd;
      const decision = result.structured_output;
      const failures = !decision || result.is_error ? ["inconclusive"] : assess(example, decision);
      console.log(
        JSON.stringify({
          id,
          revision,
          digest,
          models: Object.keys(result.modelUsage),
          usage: result.usage,
          scenario: createHash("sha256").update(prompt).digest("hex"),
          usd,
          spent,
          elapsedMs: result.duration_ms,
          decision,
          failures,
        }),
      );
      if (!Object.hasOwn(result.modelUsage, model)) throw new Error(id + " unexpected model");
      if (result.is_error || usd > limit)
        throw new Error(id + " interrupted or exceeded reservation");
    }
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
