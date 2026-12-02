import * as Schema from "effect/Schema";
import { EffortSchema, type Effort } from "../../config/index.ts";
import { BB_DEFAULT_BIN } from "./bb-cli.ts";

export const BB_RUNNER_ID = "guild/runner/bb/1" as const;
export const DEFAULT_FAILOVER_COOLDOWN_MS: number = 15 * 60 * 1000;

export const BbEffortSchema: Schema.Literals<readonly ["low", "medium", "high", "xhigh", "max"]> =
  EffortSchema;

export type BbEffort = Effort;

export interface BbOptions {
  readonly bin?: string | undefined;
  readonly project?: string | undefined;
  readonly parentThread?: string | undefined;
  readonly section?: string | undefined;
  readonly provider?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: BbEffort | undefined;
  readonly providerOptions?: Readonly<Record<string, string>> | undefined;
  readonly rotateAfterTurns?: number | undefined;
  readonly rotateAfterUsd?: number | undefined;
  readonly rotateAfterCacheRead?: number | undefined;
  readonly failoverCooldownMs?: number | undefined;
  readonly parkIdleAfterMs?: number | undefined;
}

export const bbBin = (options: BbOptions): string => options.bin ?? BB_DEFAULT_BIN;
export const failoverCooldownMs = (options: BbOptions): number =>
  options.failoverCooldownMs ?? DEFAULT_FAILOVER_COOLDOWN_MS;

const PositiveInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(1)));
const PositiveFinite = Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)));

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
  rotateAfterTurns: Schema.optionalKey(
    PositiveInt.pipe(
      Schema.annotate({
        description:
          "Optional positive integer threshold. On wake of an existing thread whose cumulative completed turns reach or exceed this count, rotates to a fresh `bb` thread in the same seat worktree before delivering the prompt (for example `1` on `builder` so every reopen round starts with clean context).",
      }),
    ),
  ),
  rotateAfterUsd: Schema.optionalKey(
    PositiveFinite.pipe(
      Schema.annotate({
        description:
          "Optional positive USD threshold. On wake of an existing thread whose cumulative recorded spend reaches or exceeds this amount, rotates to a fresh `bb` thread in the same seat worktree before delivering the prompt.",
      }),
    ),
  ),
  rotateAfterCacheRead: Schema.optionalKey(
    PositiveInt.pipe(
      Schema.annotate({
        description:
          "Optional positive integer token threshold. On wake of an existing thread whose cumulative recorded `tokens.cacheRead` reaches or exceeds this count, rotates to a fresh `bb` thread in the same seat worktree before delivering the prompt.",
      }),
    ),
  ),
  failoverCooldownMs: Schema.optionalKey(
    PositiveInt.pipe(
      Schema.annotate({
        description:
          "Optional positive integer milliseconds to keep a failed account in cooldown after a provider-level error before retrying it during routing failover.",
        default: DEFAULT_FAILOVER_COOLDOWN_MS,
      }),
    ),
  ),
  parkIdleAfterMs: Schema.optionalKey(
    PositiveInt.pipe(
      Schema.annotate({
        description:
          "Optional positive integer milliseconds after which an idle `bb` thread is best-effort parked via `bb thread stop` once per idle period to release agent memory while preserving thread history (resumed transparently on the next `bb thread tell`).",
      }),
    ),
  ),
});
