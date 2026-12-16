export type SpellingPrompt = {
  translation: string;
  definition: string;
  examples: string[];
};

export type SpellingPromptCard = {
  normalizedWord?: string | null;
  translation?: string | null;
  definition?: string | null;
  contexts?: Array<{ text?: string | null }> | null;
};

const MASK = "____";
const MAX_EXAMPLES = 3;

export function hasUsableText(text: string): boolean {
  if (!text) return false;
  return text.replace(/[\s\p{P}\p{S}_]+/gu, "").length > 0;
}

function escapeRegExpChar(ch: string): string {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildTargetPattern(normalizedWord: string): string | null {
  const normalized = normalizedWord.normalize("NFC").toLowerCase().trim();
  if (!normalized) return null;

  let pattern = "";
  for (const ch of normalized) {
    if (/\s/.test(ch)) {
      pattern += "\\s+";
    } else if (ch === "'") {
      pattern += "['\\u2018\\u2019]";
    } else {
      pattern += escapeRegExpChar(ch);
    }
  }
  return `(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`;
}

/**
 * Replace whole-token occurrences of the target word/phrase with ____.
 * Case-insensitive, apostrophe variants and flexible whitespace inside phrases.
 */
export function maskTargetWord(text: string, normalizedWord: string): string {
  if (!text) return "";
  const pattern = buildTargetPattern(normalizedWord || "");
  if (!pattern) return text;
  try {
    const regex = new RegExp(pattern, "giu");
    return text.replace(regex, MASK);
  } catch {
    // Defensive fallback for exotic input; never break prompt rendering.
    const escaped = escapeRegExpChar(normalizedWord.toLowerCase());
    return text.replace(new RegExp(escaped, "giu"), MASK);
  }
}

export function buildSpellingPrompt(card: SpellingPromptCard): SpellingPrompt {
  const target =
    typeof card?.normalizedWord === "string" ? card.normalizedWord : "";

  const maskedField = (value?: string | null) => {
    if (typeof value !== "string") return "";
    const masked = maskTargetWord(value, target).trim();
    return hasUsableText(masked) ? masked : "";
  };

  const examples: string[] = [];
  const contexts = Array.isArray(card?.contexts) ? card.contexts : [];
  for (const context of contexts) {
    const text = context?.text;
    if (typeof text !== "string") continue;
    const masked = maskTargetWord(text, target).trim();
    if (!hasUsableText(masked)) continue;
    examples.push(masked);
    if (examples.length >= MAX_EXAMPLES) break;
  }

  return {
    translation: maskedField(card?.translation),
    definition: maskedField(card?.definition),
    examples,
  };
}

export function isSpellable(prompt: SpellingPrompt): boolean {
  return Boolean(
    (prompt.translation && hasUsableText(prompt.translation)) ||
      (prompt.definition && hasUsableText(prompt.definition)) ||
      prompt.examples.length > 0
  );
}
