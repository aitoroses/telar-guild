export interface ModelPricing {
  readonly inputPerMillion: number;
  readonly outputPerMillion: number;
  readonly cacheReadPerMillion: number;
  readonly cacheWritePerMillion?: number | undefined;
  readonly cacheWrite1hPerMillion?: number | undefined;
  readonly longContextThreshold?: number | undefined;
  readonly longContextInputPerMillion?: number | undefined;
  readonly longContextOutputPerMillion?: number | undefined;
  readonly longContextCacheReadPerMillion?: number | undefined;
}

export interface UsageTokenCounts {
  readonly input?: number | undefined;
  readonly output?: number | undefined;
  readonly cacheRead?: number | undefined;
  readonly cacheWrite?: number | undefined;
  readonly cacheWrite5m?: number | undefined;
  readonly cacheWrite1h?: number | undefined;
}

export const roundUsd = (n: number): number => Number(n.toFixed(10));

const PROVIDER_PREFIXES = [
  "anthropic/",
  "openai/",
  "google/",
  "models/",
  "vertex_ai/",
  "bedrock/",
  "claude-code/",
  "codex/",
  "antigravity/",
] as const;

const DATE_SUFFIX_RE = /(?:[-@]\d{8}|-\d{4}-\d{2}-\d{2})$/;
const PREVIEW_DATE_SUFFIX_RE = /-preview-\d{2}-\d{2}$/;

const CLAUDE_OPUS_45: ModelPricing = {
  inputPerMillion: 5,
  outputPerMillion: 25,
  cacheReadPerMillion: 0.5,
  cacheWritePerMillion: 6.25,
  cacheWrite1hPerMillion: 10,
};

const CLAUDE_OPUS_4: ModelPricing = {
  inputPerMillion: 15,
  outputPerMillion: 75,
  cacheReadPerMillion: 1.5,
  cacheWritePerMillion: 18.75,
  cacheWrite1hPerMillion: 30,
};

const CLAUDE_SONNET_4: ModelPricing = {
  inputPerMillion: 3,
  outputPerMillion: 15,
  cacheReadPerMillion: 0.3,
  cacheWritePerMillion: 3.75,
  cacheWrite1hPerMillion: 6,
  longContextThreshold: 200_000,
  longContextInputPerMillion: 6,
  longContextOutputPerMillion: 22.5,
  longContextCacheReadPerMillion: 0.6,
};

const CLAUDE_SONNET_35: ModelPricing = {
  inputPerMillion: 3,
  outputPerMillion: 15,
  cacheReadPerMillion: 0.3,
  cacheWritePerMillion: 3.75,
  cacheWrite1hPerMillion: 6,
};

const CLAUDE_HAIKU_45: ModelPricing = {
  inputPerMillion: 1,
  outputPerMillion: 5,
  cacheReadPerMillion: 0.1,
  cacheWritePerMillion: 1.25,
  cacheWrite1hPerMillion: 2,
};

const CLAUDE_HAIKU_35: ModelPricing = {
  inputPerMillion: 0.8,
  outputPerMillion: 4,
  cacheReadPerMillion: 0.08,
  cacheWritePerMillion: 1,
  cacheWrite1hPerMillion: 1.6,
};

const GPT_54: ModelPricing = {
  inputPerMillion: 2.5,
  outputPerMillion: 15,
  cacheReadPerMillion: 0.25,
};

const GPT_52: ModelPricing = {
  inputPerMillion: 1.75,
  outputPerMillion: 14,
  cacheReadPerMillion: 0.175,
};

const GPT_5: ModelPricing = {
  inputPerMillion: 1.25,
  outputPerMillion: 10,
  cacheReadPerMillion: 0.125,
};

const GPT_5_MINI: ModelPricing = {
  inputPerMillion: 0.25,
  outputPerMillion: 2,
  cacheReadPerMillion: 0.025,
};

const GPT_5_NANO: ModelPricing = {
  inputPerMillion: 0.05,
  outputPerMillion: 0.4,
  cacheReadPerMillion: 0.005,
};

const CODEX_MINI: ModelPricing = {
  inputPerMillion: 1.5,
  outputPerMillion: 6,
  cacheReadPerMillion: 0.375,
};

const GPT_41: ModelPricing = {
  inputPerMillion: 2,
  outputPerMillion: 8,
  cacheReadPerMillion: 0.5,
};

const GPT_41_MINI: ModelPricing = {
  inputPerMillion: 0.4,
  outputPerMillion: 1.6,
  cacheReadPerMillion: 0.1,
};

const GPT_41_NANO: ModelPricing = {
  inputPerMillion: 0.1,
  outputPerMillion: 0.4,
  cacheReadPerMillion: 0.025,
};

const O3_PRICING: ModelPricing = {
  inputPerMillion: 2,
  outputPerMillion: 8,
  cacheReadPerMillion: 0.5,
};

const O4_MINI_PRICING: ModelPricing = {
  inputPerMillion: 1.1,
  outputPerMillion: 4.4,
  cacheReadPerMillion: 0.275,
};

const GEMINI_25_PRO: ModelPricing = {
  inputPerMillion: 1.25,
  outputPerMillion: 10,
  cacheReadPerMillion: 0.125,
  longContextThreshold: 200_000,
  longContextInputPerMillion: 2.5,
  longContextOutputPerMillion: 15,
  longContextCacheReadPerMillion: 0.25,
};

const GEMINI_25_FLASH: ModelPricing = {
  inputPerMillion: 0.3,
  outputPerMillion: 2.5,
  cacheReadPerMillion: 0.03,
};

const GEMINI_25_FLASH_LITE: ModelPricing = {
  inputPerMillion: 0.1,
  outputPerMillion: 0.4,
  cacheReadPerMillion: 0.01,
};

const GEMINI_3_PRO: ModelPricing = {
  inputPerMillion: 2,
  outputPerMillion: 12,
  cacheReadPerMillion: 0.2,
  longContextThreshold: 200_000,
  longContextInputPerMillion: 4,
  longContextOutputPerMillion: 18,
  longContextCacheReadPerMillion: 0.4,
};

const GEMINI_3_FLASH: ModelPricing = {
  inputPerMillion: 0.5,
  outputPerMillion: 3,
  cacheReadPerMillion: 0.05,
};

export const MODEL_PRICING_CATALOG: Readonly<Record<string, ModelPricing>> = {
  "claude-opus-4-6": CLAUDE_OPUS_45,
  "claude-opus-4.6": CLAUDE_OPUS_45,
  "claude-opus-4-5": CLAUDE_OPUS_45,
  "claude-opus-4.5": CLAUDE_OPUS_45,
  "claude-opus-4-1": CLAUDE_OPUS_4,
  "claude-opus-4.1": CLAUDE_OPUS_4,
  "claude-opus-4": CLAUDE_OPUS_4,
  "claude-opus-4-0": CLAUDE_OPUS_4,
  "claude-opus-4.0": CLAUDE_OPUS_4,
  "claude-sonnet-4-6": CLAUDE_SONNET_4,
  "claude-sonnet-4.6": CLAUDE_SONNET_4,
  "claude-sonnet-4-5": CLAUDE_SONNET_4,
  "claude-sonnet-4.5": CLAUDE_SONNET_4,
  "claude-sonnet-4": CLAUDE_SONNET_4,
  "claude-sonnet-4-0": CLAUDE_SONNET_4,
  "claude-sonnet-4.0": CLAUDE_SONNET_4,
  "claude-3-7-sonnet": CLAUDE_SONNET_35,
  "claude-3.7-sonnet": CLAUDE_SONNET_35,
  "claude-3-5-sonnet": CLAUDE_SONNET_35,
  "claude-3.5-sonnet": CLAUDE_SONNET_35,
  "claude-haiku-4-5": CLAUDE_HAIKU_45,
  "claude-haiku-4.5": CLAUDE_HAIKU_45,
  "claude-3-5-haiku": CLAUDE_HAIKU_35,
  "claude-3.5-haiku": CLAUDE_HAIKU_35,
  "gpt-5.4": GPT_54,
  "gpt-5.4-codex": GPT_54,
  "gpt-5.3-codex": GPT_52,
  "gpt-5.2-codex": GPT_52,
  "gpt-5.2": GPT_52,
  "gpt-5.1-codex": GPT_5,
  "gpt-5.1-codex-max": GPT_5,
  "gpt-5.1": GPT_5,
  "gpt-5": GPT_5,
  "gpt-5-codex": GPT_5,
  "gpt-5.1-codex-mini": GPT_5_MINI,
  "gpt-5-mini": GPT_5_MINI,
  "gpt-5-nano": GPT_5_NANO,
  "codex-mini-latest": CODEX_MINI,
  "codex-mini": CODEX_MINI,
  "gpt-4.1": GPT_41,
  "gpt-4.1-mini": GPT_41_MINI,
  "gpt-4.1-nano": GPT_41_NANO,
  o3: O3_PRICING,
  "o4-mini": O4_MINI_PRICING,
  "gemini-2.5-pro": GEMINI_25_PRO,
  "gemini-2.5-pro-preview": GEMINI_25_PRO,
  "gemini-2.5-pro-exp": GEMINI_25_PRO,
  "gemini-2.5-flash": GEMINI_25_FLASH,
  "gemini-2.5-flash-preview": GEMINI_25_FLASH,
  "gemini-2.5-flash-lite": GEMINI_25_FLASH_LITE,
  "gemini-3-pro": GEMINI_3_PRO,
  "gemini-3-pro-preview": GEMINI_3_PRO,
  "gemini-3.1-pro": GEMINI_3_PRO,
  "gemini-3.1-pro-preview": GEMINI_3_PRO,
  "gemini-3-flash": GEMINI_3_FLASH,
  "gemini-3-flash-preview": GEMINI_3_FLASH,
};

export function normalizeModelId(raw: string): string {
  let id = raw.trim().toLowerCase();
  let stripped = true;
  while (stripped) {
    stripped = false;
    for (const prefix of PROVIDER_PREFIXES) {
      if (id.startsWith(prefix)) {
        id = id.slice(prefix.length);
        stripped = true;
      }
    }
  }
  id = id.replace(DATE_SUFFIX_RE, "");
  id = id.replace(PREVIEW_DATE_SUFFIX_RE, "-preview");
  return id;
}

export function resolveModelPricing(model: string | undefined): ModelPricing | undefined {
  if (model === undefined || model.trim().length === 0) return undefined;
  const normalized = normalizeModelId(model);
  const direct = MODEL_PRICING_CATALOG[normalized];
  if (direct !== undefined) return direct;
  if (normalized.endsWith("-latest")) {
    return MODEL_PRICING_CATALOG[normalized.slice(0, -"-latest".length)];
  }
  return undefined;
}

export function calculateUsageUsd(
  model: string | undefined,
  tokens: UsageTokenCounts,
): number | undefined {
  const pricing = resolveModelPricing(model);
  if (pricing === undefined) return undefined;
  const input = tokens.input ?? 0;
  const output = tokens.output ?? 0;
  const cacheRead = tokens.cacheRead ?? 0;
  const hasSplitCacheWrite = tokens.cacheWrite5m !== undefined || tokens.cacheWrite1h !== undefined;
  const splitSum = (tokens.cacheWrite5m ?? 0) + (tokens.cacheWrite1h ?? 0);
  const totalCacheWrite = hasSplitCacheWrite
    ? Math.max(tokens.cacheWrite ?? 0, splitSum)
    : (tokens.cacheWrite ?? 0);

  const promptContextTokens = input + cacheRead + totalCacheWrite;
  const isLongContext =
    pricing.longContextThreshold !== undefined &&
    promptContextTokens > pricing.longContextThreshold;

  const inputRate =
    isLongContext && pricing.longContextInputPerMillion !== undefined
      ? pricing.longContextInputPerMillion
      : pricing.inputPerMillion;
  const outputRate =
    isLongContext && pricing.longContextOutputPerMillion !== undefined
      ? pricing.longContextOutputPerMillion
      : pricing.outputPerMillion;
  const cacheReadRate =
    isLongContext && pricing.longContextCacheReadPerMillion !== undefined
      ? pricing.longContextCacheReadPerMillion
      : pricing.cacheReadPerMillion;
  const cacheWrite5mRate = pricing.cacheWritePerMillion ?? inputRate;
  const cacheWrite1hRate = pricing.cacheWrite1hPerMillion ?? cacheWrite5mRate;

  let cacheWriteCost = 0;
  if (hasSplitCacheWrite) {
    const extra5m = Math.max(0, totalCacheWrite - splitSum);
    cacheWriteCost =
      ((tokens.cacheWrite5m ?? 0) + extra5m) * cacheWrite5mRate +
      (tokens.cacheWrite1h ?? 0) * cacheWrite1hRate;
  } else {
    cacheWriteCost = totalCacheWrite * cacheWrite5mRate;
  }

  const totalMillionCost =
    input * inputRate + output * outputRate + cacheRead * cacheReadRate + cacheWriteCost;
  return roundUsd(totalMillionCost / 1_000_000);
}
