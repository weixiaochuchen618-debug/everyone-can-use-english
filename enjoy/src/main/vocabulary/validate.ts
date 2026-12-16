import {
  CONTEXTS_MAX,
  CONTEXT_TEXT_MAX,
  normalizeOptionalText,
  normalizeWord,
  toBaseLanguage,
} from "@/shared/vocabulary/normalize";
import { VocabularyError } from "@/shared/vocabulary/errors";

export type NormalizedContextInput = {
  text: string;
  translation: string | null;
  sourceType: string | null;
  sourceId: string | null;
};

export type NormalizedDetails = {
  phrases: string[];
  derivatives: string[];
  synonyms: string[];
};

export type NormalizedCreateInput = {
  word: string;
  normalizedWord: string;
  phonetic: string | null;
  pos: string | null;
  translation: string | null;
  definition: string | null;
  language: string;
  contexts: NormalizedContextInput[];
  details: NormalizedDetails;
};

export type NormalizedUpdatePatch = {
  word?: string;
  normalizedWord?: string;
  phonetic?: string | null;
  pos?: string | null;
  translation?: string | null;
  definition?: string | null;
  details?: NormalizedDetails;
};

export const ALLOWED_CREATE_KEYS = [
  "word",
  "phonetic",
  "pos",
  "translation",
  "definition",
  "language",
  "contexts",
  "details",
] as const;
export const ALLOWED_PATCH_KEYS = [
  "word",
  "phonetic",
  "pos",
  "translation",
  "definition",
  "details",
] as const;
export const ALLOWED_CONTEXT_KEYS = [
  "text",
  "translation",
  "sourceType",
  "sourceId",
] as const;

const DETAIL_KEYS = ["phrases", "derivatives", "synonyms"] as const;
const DETAIL_ITEMS_MAX = 20;
const DETAIL_ITEM_MAX = 300;

export function emptyDetails(): NormalizedDetails {
  return { phrases: [], derivatives: [], synonyms: [] };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertPlainObject(value: unknown, name = "input"): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new VocabularyError("INVALID_INPUT", `${name} must be an object`);
  }
  return value;
}

export function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  name = "input"
) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new VocabularyError("INVALID_INPUT", `unexpected ${name} field: ${key}`);
    }
  }
}

export function assertId(value: unknown, field = "id"): string {
  if (typeof value !== "string" || !value || value.length > 64) {
    throw new VocabularyError("INVALID_INPUT", `invalid ${field}`);
  }
  return value;
}

export function normalizeAttemptId(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (
    typeof value !== "string" ||
    value.length > 64 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new VocabularyError("INVALID_INPUT", "invalid attemptId");
  }
  return value;
}

export function validateDetailsInput(raw: unknown): NormalizedDetails {
  const obj = assertPlainObject(raw, "details");
  assertAllowedKeys(obj, DETAIL_KEYS, "details");
  const result = emptyDetails();
  for (const key of DETAIL_KEYS) {
    const value = obj[key];
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) {
      throw new VocabularyError("INVALID_INPUT", `details.${key} must be an array`);
    }
    if (value.length > DETAIL_ITEMS_MAX) {
      throw new VocabularyError("FIELD_TOO_LONG", `details.${key} has too many items`, `details.${key}`);
    }
    const seen = new Set<string>();
    for (const item of value) {
      if (typeof item !== "string") {
        throw new VocabularyError("INVALID_INPUT", `details.${key} items must be strings`);
      }
      const text = item.normalize("NFC").trim();
      if (!text) continue;
      if (Array.from(text).length > DETAIL_ITEM_MAX) {
        throw new VocabularyError("FIELD_TOO_LONG", `details.${key} item is too long`, `details.${key}`);
      }
      const dedupeKey = text.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      result[key].push(text);
    }
  }
  return result;
}

export function validateContextInput(raw: unknown): NormalizedContextInput {
  const obj = assertPlainObject(raw, "context");
  assertAllowedKeys(obj, ALLOWED_CONTEXT_KEYS, "context");

  if (typeof obj.text !== "string") {
    throw new VocabularyError("INVALID_INPUT", "context.text must be a string");
  }
  const text = obj.text.normalize("NFC").trim();
  if (!text) {
    throw new VocabularyError("INVALID_INPUT", "context.text is required");
  }
  if (Array.from(text).length > CONTEXT_TEXT_MAX) {
    throw new VocabularyError(
      "FIELD_TOO_LONG",
      "context.text is too long",
      "context.text"
    );
  }

  return {
    text,
    translation: normalizeOptionalText(
      obj.translation,
      1000,
      "context.translation"
    ),
    sourceType: normalizeOptionalText(obj.sourceType, 64, "sourceType"),
    sourceId: normalizeOptionalText(obj.sourceId, 128, "sourceId"),
  };
}

export function validateCreateInput(raw: unknown): NormalizedCreateInput {
  const obj = assertPlainObject(raw, "input");
  assertAllowedKeys(obj, ALLOWED_CREATE_KEYS, "input");

  const { word, normalizedWord } = normalizeWord(obj.word);

  let language: string;
  if (obj.language === undefined || obj.language === null || obj.language === "") {
    language = "en";
  } else if (typeof obj.language !== "string") {
    throw new VocabularyError("INVALID_INPUT", "language must be a string");
  } else {
    language = toBaseLanguage(obj.language);
  }

  let contexts: NormalizedContextInput[] = [];
  if (obj.contexts !== undefined && obj.contexts !== null) {
    if (!Array.isArray(obj.contexts)) {
      throw new VocabularyError("INVALID_INPUT", "contexts must be an array");
    }
    if (obj.contexts.length > CONTEXTS_MAX) {
      throw new VocabularyError("CONTEXT_LIMIT", "too many contexts");
    }
    contexts = obj.contexts.map(validateContextInput);
  }

  return {
    word,
    normalizedWord,
    phonetic: normalizeOptionalText(obj.phonetic, 120, "phonetic"),
    pos: normalizeOptionalText(obj.pos, 60, "pos"),
    translation: normalizeOptionalText(obj.translation, 1000, "translation"),
    definition: normalizeOptionalText(obj.definition, 4000, "definition"),
    language,
    contexts,
    details:
      obj.details === undefined || obj.details === null
        ? emptyDetails()
        : validateDetailsInput(obj.details),
  };
}

export function validateUpdatePatch(raw: unknown): NormalizedUpdatePatch {
  const obj = assertPlainObject(raw, "patch");
  assertAllowedKeys(obj, ALLOWED_PATCH_KEYS, "patch");

  const patch: NormalizedUpdatePatch = {};
  if (obj.word !== undefined) {
    const { word, normalizedWord } = normalizeWord(obj.word);
    patch.word = word;
    patch.normalizedWord = normalizedWord;
  }
  if (obj.phonetic !== undefined) {
    patch.phonetic = normalizeOptionalText(obj.phonetic, 120, "phonetic");
  }
  if (obj.pos !== undefined) {
    patch.pos = normalizeOptionalText(obj.pos, 60, "pos");
  }
  if (obj.translation !== undefined) {
    patch.translation = normalizeOptionalText(
      obj.translation,
      1000,
      "translation"
    );
  }
  if (obj.definition !== undefined) {
    patch.definition = normalizeOptionalText(
      obj.definition,
      4000,
      "definition"
    );
  }
  if (obj.details !== undefined) {
    patch.details =
      obj.details === null ? emptyDetails() : validateDetailsInput(obj.details);
  }
  return patch;
}

export function validateListParams(raw: unknown): {
  query: string;
  status: "all" | "new" | "learning" | "review";
  limit: number;
  offset: number;
} {
  if (raw === undefined || raw === null) {
    return { query: "", status: "all", limit: 50, offset: 0 };
  }
  const obj = assertPlainObject(raw, "params");
  assertAllowedKeys(obj, ["query", "status", "limit", "offset"], "params");

  let query = "";
  if (obj.query !== undefined && obj.query !== null) {
    if (typeof obj.query !== "string") {
      throw new VocabularyError("INVALID_INPUT", "query must be a string");
    }
    query = obj.query.normalize("NFC").trim();
    if (Array.from(query).length > 80) {
      throw new VocabularyError("INVALID_INPUT", "query is too long");
    }
  }

  let status: "all" | "new" | "learning" | "review" = "all";
  if (obj.status !== undefined && obj.status !== null) {
    if (
      typeof obj.status !== "string" ||
      !["all", "new", "learning", "review"].includes(obj.status)
    ) {
      throw new VocabularyError("INVALID_INPUT", "invalid status");
    }
    status = obj.status as "all" | "new" | "learning" | "review";
  }

  let limit = 50;
  if (obj.limit !== undefined && obj.limit !== null) {
    if (
      typeof obj.limit !== "number" ||
      !Number.isInteger(obj.limit) ||
      obj.limit < 1 ||
      obj.limit > 200
    ) {
      throw new VocabularyError("INVALID_INPUT", "invalid limit");
    }
    limit = obj.limit;
  }

  let offset = 0;
  if (obj.offset !== undefined && obj.offset !== null) {
    if (
      typeof obj.offset !== "number" ||
      !Number.isInteger(obj.offset) ||
      obj.offset < 0
    ) {
      throw new VocabularyError("INVALID_INPUT", "invalid offset");
    }
    offset = obj.offset;
  }

  return { query, status, limit, offset };
}

export function validateFindDueParams(raw: unknown): {
  limit: number;
  mode: "recognize" | "spelling";
} {
  if (raw === undefined || raw === null) {
    return { limit: 50, mode: "recognize" };
  }
  const obj = assertPlainObject(raw, "params");
  assertAllowedKeys(obj, ["limit", "mode"], "params");

  let limit = 50;
  if (obj.limit !== undefined && obj.limit !== null) {
    if (
      typeof obj.limit !== "number" ||
      !Number.isInteger(obj.limit) ||
      obj.limit < 1 ||
      obj.limit > 100
    ) {
      throw new VocabularyError("INVALID_INPUT", "invalid limit");
    }
    limit = obj.limit;
  }

  let mode: "recognize" | "spelling" = "recognize";
  if (obj.mode !== undefined && obj.mode !== null) {
    if (obj.mode !== "recognize" && obj.mode !== "spelling") {
      throw new VocabularyError("INVALID_INPUT", "invalid mode");
    }
    mode = obj.mode;
  }
  return { limit, mode };
}

export function validateGrade(value: unknown): "again" | "hard" | "good" {
  if (value !== "again" && value !== "hard" && value !== "good") {
    throw new VocabularyError("INVALID_GRADE", "invalid grade");
  }
  return value;
}

export function validateSpellingAnswer(value: unknown): string {
  if (typeof value !== "string") {
    throw new VocabularyError("INVALID_INPUT", "answer must be a string");
  }
  if (value.length > 80) {
    throw new VocabularyError("INVALID_ANSWER", "answer is too long");
  }
  if (!value.trim()) {
    throw new VocabularyError("EMPTY_ANSWER", "answer is empty");
  }
  return value;
}
