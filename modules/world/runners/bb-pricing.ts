/**
 * Published USD-per-1M-token pricing table and model identifier normalizer for
 * bb-hosted seat transcripts (Claude, Codex, and Antigravity).
 *
 * Pure module: no filesystem, process, or network access. Rates verified
 * 2026-12-02 against primary provider pricing pages; unknown models or nonzero
 * usage categories lacking a published rate return `undefined` (never guessed).
 */

export interface ModelRateTier {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheReadPerMillion: number;
  readonly cacheWrite5mPerMillion?: number | undefined;
  readonly cacheWrite1hPerMillion?: number | undefined;
}

export interface LongContextTier {
  readonly promptTokenThreshold: number;
  readonly tier: ModelRateTier;
}

export interface ModelPricingEntry {
  readonly source: string;
  readonly standard: ModelRateTier;
  readonly longContext?: LongContextTier | undefined;
  readonly fast?: ModelRateTier | undefined;
}

export interface UsageTokens {
  readonly input: number;
  readonly output: number;
  readonly cacheRead?: number | undefined;
  readonly cacheWrite5m?: number | undefined;
  readonly cacheWrite1h?: number | undefined;
}

export interface UsagePricingOptions {
  readonly speed?: string | undefined;
}

const ANTHROPIC_SOURCE =
  "https://platform.claude.com/docs/en/about-claude/pricing ; https://platform.claude.com/docs/en/build-with-claude/prompt-caching ; https://code.claude.com/docs/en/fast-mode (verified 2026-12-02)";
const OPENAI_GPT_62_SOURCE =
  "https://developers.openai.com/api/docs/pricing ; https://developers.openai.com/api/docs/models/gpt-6.2-sol (verified 2026-12-02)";
const OPENAI_GPT_61_SOURCE =
  "https://developers.openai.com/api/docs/pricing ; https://developers.openai.com/api/docs/models/gpt-6.1-sol (verified 2026-12-02)";
const GEMINI_NEON_SOURCE =
  "https://aistudio.google.com/docs/pricing#gemini-4-neon (verified 2026-12-02; implicit caching only, explicit cache writes unsupported)";

const tier = (
  inputPerMillion: number,
  outputPerMillion: number,
  cacheReadPerMillion: number,
  cacheWrite5mPerMillion?: number,
  cacheWrite1hPerMillion?: number,
): ModelRateTier =>
  Object.freeze({
    inputPerMillion,
    outputPerMillion,
    cacheReadPerMillion,
    ...(cacheWrite5mPerMillion !== undefined ? { cacheWrite5mPerMillion } : {}),
    ...(cacheWrite1hPerMillion !== undefined ? { cacheWrite1hPerMillion } : {}),
  });

export const MODEL_PRICING: Readonly<Record<string, ModelPricingEntry>> = Object.freeze({
  "claude-opus-5-5": Object.freeze({
    source: ANTHROPIC_SOURCE,
    standard: tier(4, 20, 0.2, 5, 8),
    fast: tier(8, 40, 0.4, 10, 16),
  }),
  "claude-sonnet-5-5": Object.freeze({
    source: ANTHROPIC_SOURCE,
    standard: tier(2, 10, 0.1, 2.5, 4),
  }),
  "claude-haiku-5-5": Object.freeze({
    source: ANTHROPIC_SOURCE,
    standard: tier(0.1, 0.5, 0.01, 0.125, 0.2),
    longContext: Object.freeze({
      promptTokenThreshold: 100_000,
      tier: tier(0.5, 2.5, 0.05, 0.625, 1),
    }),
  }),
  "claude-fable-5-2": Object.freeze({
    source: ANTHROPIC_SOURCE,
    standard: tier(8, 40, 0.2, 10, 16),
    fast: tier(16, 80, 0.4, 20, 32),
  }),
  "gpt-6.2-sol": Object.freeze({
    source: OPENAI_GPT_62_SOURCE,
    standard: tier(2, 10, 0.1),
  }),
  "gpt-6.1-sol": Object.freeze({
    source: OPENAI_GPT_61_SOURCE,
    standard: tier(2, 10, 0.1),
  }),
  "gemini-4-neon": Object.freeze({
    source: GEMINI_NEON_SOURCE,
    standard: tier(3, 15, 0.15),
  }),
});

const PROVIDER_PREFIX_RE = /^(?:anthropic|openai|google)\//;
const TRAILING_MODIFIER_RE = /(?:-(?:low|medium|high|xhigh|max)|-\d{8})+$/;
const isNonNegFinite = (n: number): boolean => Number.isFinite(n) && n >= 0;

/**
 * Normalizes a transcript model id: lowercases, strips provider prefix
 * (`anthropic/`, `openai/`, `google/`), `-YYYYMMDD`, and effort suffixes
 * (`-low/-medium/-high/-xhigh/-max`), while preserving `-sol`.
 */
export function normalizeModelId(raw: string): string {
  return raw.trim().toLowerCase().replace(PROVIDER_PREFIX_RE, "").replace(TRAILING_MODIFIER_RE, "");
}

export function lookupModelPricing(rawModel: string): ModelPricingEntry | undefined {
  const normalized = normalizeModelId(rawModel);
  return Object.hasOwn(MODEL_PRICING, normalized) ? MODEL_PRICING[normalized] : undefined;
}

/**
 * Computes USD cost for one call, rounded to 10 decimals. Selects long-context
 * tier when `input + cacheRead + cacheWrite5m + cacheWrite1h > threshold`.
 * Returns `undefined` when the model is unknown, any token count is invalid,
 * or nonzero cache-write tokens lack a published write rate for that model.
 */
export function calculateUsageUsd(
  model: string,
  tokens: UsageTokens,
  options?: UsagePricingOptions,
): number | undefined {
  const entry = lookupModelPricing(model);
  if (entry === undefined) return undefined;
  const input = tokens.input;
  const output = tokens.output;
  const cacheRead = tokens.cacheRead ?? 0;
  const cacheWrite5m = tokens.cacheWrite5m ?? 0;
  const cacheWrite1h = tokens.cacheWrite1h ?? 0;
  if (
    !isNonNegFinite(input) ||
    !isNonNegFinite(output) ||
    !isNonNegFinite(cacheRead) ||
    !isNonNegFinite(cacheWrite5m) ||
    !isNonNegFinite(cacheWrite1h)
  ) {
    return undefined;
  }
  const rawSpeed = options?.speed?.trim().toLowerCase();
  const speed = rawSpeed !== undefined && rawSpeed.length > 0 ? rawSpeed : "standard";
  let active: ModelRateTier;
  if (speed === "standard") {
    const promptTokens = input + cacheRead + cacheWrite5m + cacheWrite1h;
    active =
      entry.longContext !== undefined && promptTokens > entry.longContext.promptTokenThreshold
        ? entry.longContext.tier
        : entry.standard;
  } else if (speed === "fast") {
    if (entry.fast === undefined) return undefined;
    active = entry.fast;
  } else {
    return undefined;
  }
  if (cacheWrite5m > 0 && active.cacheWrite5mPerMillion === undefined) return undefined;
  if (cacheWrite1h > 0 && active.cacheWrite1hPerMillion === undefined) return undefined;
  const usd =
    (input * active.inputPerMillion +
      output * active.outputPerMillion +
      cacheRead * active.cacheReadPerMillion +
      cacheWrite5m * (active.cacheWrite5mPerMillion ?? 0) +
      cacheWrite1h * (active.cacheWrite1hPerMillion ?? 0)) /
    1_000_000;
  return Number(usd.toFixed(10));
}
