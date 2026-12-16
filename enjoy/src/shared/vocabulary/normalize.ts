import { VocabularyError } from "./errors";

export const WORD_MAX = 80;
export const PHONETIC_MAX = 120;
export const POS_MAX = 60;
export const TRANSLATION_MAX = 1000;
export const DEFINITION_MAX = 4000;
export const CONTEXT_TEXT_MAX = 2000;
export const CONTEXT_TRANSLATION_MAX = 1000;
export const CONTEXTS_MAX = 20;

function unifyApostrophes(value: string): string {
  return value.normalize("NFC").replace(/[\u2018\u2019]/g, "'");
}

/**
 * Display word: trim and collapse whitespace; case/hyphen/apostrophe preserved.
 * Normalized key: NFC, straight apostrophes, lower case, single spaces.
 */
export function normalizeWord(raw: unknown): {
  word: string;
  normalizedWord: string;
} {
  if (typeof raw !== "string") {
    throw new VocabularyError("INVALID_WORD", "word must be a string");
  }
  const word = unifyApostrophes(raw).replace(/\s+/g, " ").trim();
  if (!word) {
    throw new VocabularyError("INVALID_WORD", "word is required");
  }
  if (Array.from(word).length > WORD_MAX) {
    throw new VocabularyError("FIELD_TOO_LONG", "word is too long", "word");
  }
  const normalizedWord = word.toLowerCase();
  return { word, normalizedWord };
}

/** Spelling input normalization; does not validate length/emptiness. */
export function normalizeSpelling(input: unknown): string {
  if (typeof input !== "string") {
    throw new VocabularyError("INVALID_ANSWER", "answer must be a string");
  }
  return unifyApostrophes(input).replace(/\s+/g, " ").trim().toLowerCase();
}

/** Context dedup key: NFC, straight apostrophes, collapsed whitespace. */
export function normalizeContextText(text: string): string {
  return unifyApostrophes(text).replace(/\s+/g, " ").trim();
}

export function toBaseLanguage(lang?: string | null): string {
  if (lang == null || lang === "") return "en";
  if (typeof lang !== "string") {
    throw new VocabularyError("INVALID_INPUT", "invalid language");
  }
  const base = lang.trim().toLowerCase().split(/[-_]/)[0];
  if (!/^[a-z]{2,8}$/.test(base)) {
    throw new VocabularyError("INVALID_INPUT", "invalid language");
  }
  return base;
}

export function normalizeOptionalText(
  value: unknown,
  maxLength: number,
  field: string
): string | null {
  if (value == null) return null;
  if (typeof value !== "string") {
    throw new VocabularyError("INVALID_INPUT", `${field} must be a string`);
  }
  const text = value.normalize("NFC").trim();
  if (!text) return null;
  if (Array.from(text).length > maxLength) {
    throw new VocabularyError(
      "FIELD_TOO_LONG",
      `${field} is too long`,
      field
    );
  }
  return text;
}
