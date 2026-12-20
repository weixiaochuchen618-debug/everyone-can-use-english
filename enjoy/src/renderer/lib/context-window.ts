/**
 * Context window helpers shared by the chat member / conversation settings UI
 * and the runtime history builders.
 *
 * Modern LLMs are configured by reasoning effort + context window (tokens)
 * instead of a fixed number of buffered messages.
 */
import type { LlmModelInfo } from "./llm-providers";

export const DEFAULT_CONTEXT_WINDOW = 128000;
export const DEFAULT_MAX_OUTPUT_TOKENS = 2048;

const PRESET_LABELS: Record<number, string> = {
  8192: "8K",
  16384: "16K",
  32768: "32K",
  65536: "64K",
  131072: "128K",
  262144: "256K",
  524288: "512K",
  1048576: "1M",
};

export const CONTEXT_WINDOW_PRESETS = Object.keys(PRESET_LABELS)
  .map((value) => Number(value))
  .sort((a, b) => a - b);

export const formatTokenCount = (tokens?: number): string => {
  if (!tokens || tokens <= 0) return "0";
  if (PRESET_LABELS[tokens]) return PRESET_LABELS[tokens];
  if (tokens >= 1000000) {
    return `${+(tokens / 1000000).toFixed(2)}M`;
  }
  if (tokens >= 1000) {
    return `${+(tokens / 1000).toFixed(1)}K`;
  }
  return `${Math.round(tokens)}`;
};

export const getModelContextWindow = (
  modelInfo?: Partial<LlmModelInfo>
): number => {
  const value = Number(modelInfo?.contextWindow);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_CONTEXT_WINDOW;
};

export const resolveContextWindow = (
  modelInfo: Partial<LlmModelInfo> | undefined,
  configured?: number
): number => {
  const max = getModelContextWindow(modelInfo);
  if (typeof configured === "number" && Number.isFinite(configured) && configured > 0) {
    return Math.min(configured, max);
  }
  return max;
};

/**
 * Preset options below the model's own window. The model maximum itself is
 * represented by the "model default" option so it keeps following the model.
 */
export const getContextWindowOptions = (
  modelInfo?: Partial<LlmModelInfo>
): number[] => {
  const max = getModelContextWindow(modelInfo);
  return CONTEXT_WINDOW_PRESETS.filter((value) => value < max * 0.95);
};

/** Rough tokenizer-free estimate: CJK ≈ 1 token/char, latin ≈ 4 chars/token. */
export const estimateTokens = (text?: string): number => {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0;
    // CJK ideographs, kana, hangul, full-width punctuation
    if (code >= 0x2e80 && code <= 0x9fff) cjk += 1;
    else if (code >= 0xac00 && code <= 0xd7af) cjk += 1;
    else if (code >= 0xf900 && code <= 0xfaff) cjk += 1;
    else if (code >= 0xff00 && code <= 0xffef) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk * 1.1 + other / 4);
};

export const computeHistoryTokenBudget = (params: {
  modelInfo?: Partial<LlmModelInfo>;
  contextWindow?: number;
  maxOutputTokens?: number;
  fixedPrompt?: string;
  input?: string;
}): number => {
  const { modelInfo, contextWindow, maxOutputTokens, fixedPrompt, input } =
    params;
  const total = resolveContextWindow(modelInfo, contextWindow);
  const desiredOutput =
    typeof maxOutputTokens === "number" && maxOutputTokens > 0
      ? maxOutputTokens
      : DEFAULT_MAX_OUTPUT_TOKENS;
  // Reserve room for the reply and a safety margin for chat templates.
  const outputReserve = Math.min(
    Math.max(desiredOutput, 512),
    Math.floor(total * 0.5)
  );
  const safety = Math.max(256, Math.floor(total * 0.02));
  const fixed =
    estimateTokens(fixedPrompt) + estimateTokens(input) + 32;
  return Math.max(total - outputReserve - safety - fixed, 0);
};

/**
 * Keep the newest items that fit into the token budget (oldest dropped first).
 * Input order must be chronological; the returned list preserves that order.
 */
export const trimMessagesByTokens = <T,>(
  items: T[],
  getText: (item: T) => string,
  budget: number,
  overheadPerItem = 8
): T[] => {
  if (!(budget > 0) || !items?.length) return [];
  const kept: T[] = [];
  let used = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    const cost = estimateTokens(getText(item)) + overheadPerItem;
    if (cost > budget - used) break;
    used += cost;
    kept.unshift(item);
  }
  return kept;
};
