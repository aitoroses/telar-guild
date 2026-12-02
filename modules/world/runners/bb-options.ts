import * as Schema from "effect/Schema";

export const BB_RUNNER_ID = "guild/runner/bb/1" as const;

export const BB_DEFAULT_BIN = "bb";

export const BbEffortSchema: Schema.Literals<readonly ["low", "medium", "high", "xhigh", "max"]> =
  Schema.Literals(["low", "medium", "high", "xhigh", "max"]);

export type BbEffort = Schema.Schema.Type<typeof BbEffortSchema>;

export interface BbOptions {
  readonly bin?: string | undefined;
  readonly project?: string | undefined;
  readonly parentThread?: string | undefined;
  readonly section?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
  readonly usageCommand?: readonly [string, ...string[]] | undefined;
}

export interface BbHolderOverlay {
  readonly model?: string | undefined;
  readonly account?: string | undefined;
  readonly runtime?: string | undefined;
}

const PROVIDER_OPTION_KEY_RE = /^[^\s=]+$/;

const ProviderOptionValueSchema = Schema.NonEmptyString.pipe(
  Schema.check(
    Schema.makeFilter((value) =>
      value.includes("\0") ? "providerOptions value must not contain NUL" : undefined,
    ),
  ),
);

const optStr = (description: string, def?: string) =>
  Schema.optionalKey(
    Schema.NonEmptyString.pipe(
      Schema.annotate({ description, ...(def !== undefined ? { default: def } : {}) }),
    ),
  );

export const BbOptionsSchema: Schema.Top & Schema.Decoder<BbOptions> = Schema.Struct({
  bin: optStr("Executable name or path on `PATH` for the `bb` CLI.", BB_DEFAULT_BIN),
  project: optStr(
    "Passed as `--project <id>` on `bb thread spawn`. When unset, `bb project create --name <installation> --root <roots/config> --json` ensures a project automatically.",
  ),
  parentThread: optStr(
    "Passed as `--parent-thread <id>` on `bb thread spawn`. When unset, derived from active parent seat holders (`lead`, `area`, or `chief-of-staff`).",
  ),
  section: optStr(
    "Human section name override for top-level threads (`bb thread section list` and `create`, passed as `--section <id>` on `bb thread spawn`). Ignored for child threads with a parent thread.",
  ),
  provider: optStr("Passed as `--provider <id>` on `bb thread spawn` and reported as `provider`."),
  model: optStr("Passed as `--model <id>` on `bb thread spawn` and reported as `model`."),
  effort: Schema.optionalKey(
    BbEffortSchema.pipe(
      Schema.annotate({
        description:
          "Passed as `--reasoning-level <effort>` on `bb thread spawn` and reported as `effort`.",
      }),
    ),
  ),
  providerOptions: Schema.optionalKey(
    Schema.Record(Schema.String, ProviderOptionValueSchema).pipe(
      Schema.annotate({
        description:
          'Optional provider-specific options passed as repeatable `--option <key>=<value>` flags on `bb thread spawn` (for example `{ mode: "bypassPermissions" }` on Claude/Sol ACP providers so `telar answer` is not blocked by auto-mode classifiers).',
      }),
      Schema.check(
        Schema.makeFilter((record) => {
          const invalidKey = Object.keys(record).find(
            (k) => k.includes("\0") || !PROVIDER_OPTION_KEY_RE.test(k),
          );
          return invalidKey === undefined
            ? undefined
            : `providerOptions key ${JSON.stringify(invalidKey)} must be non-empty and contain no whitespace, "=", or NUL`;
        }),
      ),
    ),
  ),
  usageCommand: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.NonEmptyString).pipe(
      Schema.annotate({
        description:
          "Optional command `[executable, ...args]` invoked on idle/ended polls with `{ thread, providerId?, providerThreadId?, turns }` JSON on stdin for turns lacking complete native `bb` readings, enriching per-turn `usd` and `tokens.*` readings and `holder.{model,account,runtime}`.",
      }),
    ),
  ),
});
