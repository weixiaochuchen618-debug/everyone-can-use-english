import { t } from "i18next";
import {
  buildSpellingPrompt,
  diffSpelling,
  isSpellable,
  normalizeContextText,
  normalizeSpelling,
  toBaseLanguage,
} from "@/shared/vocabulary";

export {
  buildSpellingPrompt,
  diffSpelling,
  isSpellable,
  normalizeContextText,
  normalizeSpelling,
  toBaseLanguage,
};

export function createAttemptId(): string {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch {}
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function formatDueAt(ms: number, now: number = Date.now()): string {
  if (!Number.isFinite(ms)) return "";
  const diff = ms - now;
  if (diff <= 0) return t("vocab.due.now");
  const minutes = Math.round(diff / 60000);
  if (minutes < 60) return t("vocab.due.minutes", { count: Math.max(1, minutes) });
  const hours = Math.round(diff / 3600000);
  if (hours < 24) return t("vocab.due.hours", { count: Math.max(1, hours) });
  const days = Math.round(diff / 86400000);
  if (days < 30) return t("vocab.due.days", { count: Math.max(1, days) });
  try {
    return new Date(ms).toLocaleDateString();
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso || "";
  return date.toLocaleString();
}

export function statusLabel(status: string): string {
  return t(`vocab.status.${status}`);
}

export function vocabularyErrorCode(err: any): string {
  if (err?.code && typeof err.code === "string") return err.code;
  const message = typeof err?.message === "string" ? err.message : "";
  const matched = message.match(/^([A-Z][A-Z0-9_]*)::/);
  return matched ? matched[1] : "UNKNOWN";
}

export function vocabularyErrorText(err: any): string {
  const code = vocabularyErrorCode(err);
  return t(`vocab.errors.${code}`, {
    defaultValue: t("vocab.errors.UNKNOWN"),
  });
}

export function camdictToHint(result: CamdictWordType | null | undefined): {
  phonetic: string;
  pos: string;
  definition: string;
  examples: string[];
} {
  if (!result || !Array.isArray(result.posItems)) {
    return { phonetic: "", pos: "", definition: "", examples: [] };
  }
  const phonetics: string[] = [];
  const posList: string[] = [];
  const definitions: string[] = [];
  const examples: string[] = [];
  for (const item of result.posItems) {
    if (item?.type) posList.push(item.type);
    for (const pron of item?.pronunciations || []) {
      const value = String(pron?.pronunciation || "").trim();
      if (value && !phonetics.includes(value)) phonetics.push(value);
    }
    for (const def of item?.definitions || []) {
      const value = String(def?.definition || "").trim();
      if (value && !definitions.includes(value)) definitions.push(value);
      for (const example of def?.examples || []) {
        const ex = String(example || "").trim();
        if (ex && !examples.includes(ex)) examples.push(ex);
      }
    }
  }
  return {
    phonetic: phonetics.slice(0, 2).join(" / ").slice(0, 120),
    pos: posList.join(" / ").slice(0, 60),
    definition: definitions.join("; ").slice(0, 4000),
    examples: examples.slice(0, 8),
  };
}

export async function lookupWordLocal(
  EnjoyApp: EnjoyAppType,
  rawWord: string
): Promise<VocabularyLocalHint | null> {
  const word = String(rawWord || "").trim();
  if (!word) return null;
  try {
    const hint = await EnjoyApp.vocabularyCards.lookupLocal(word);
    if (hint) return hint;
  } catch {}
  // Fallback when the enrichment channel is unavailable: Cambridge only.
  try {
    const camdictWord = await EnjoyApp.camdict.lookup(word);
    if (!camdictWord) return null;
    const cam = camdictToHint(camdictWord);
    if (!cam.phonetic && !cam.pos && !cam.definition && !cam.examples.length) {
      return null;
    }
    const bestExample =
      cam.examples.find((ex) => /[.!?]$/.test(ex) && ex.split(/\s+/).length >= 4) ||
      cam.examples[0] ||
      null;
    return {
      word,
      phonetic: cam.phonetic || null,
      pos: cam.pos || null,
      translation: null,
      definition: cam.definition || null,
      examples: cam.examples,
      example: bestExample,
      exampleTranslation: null,
      phrases: [],
      derivatives: [],
      synonyms: [],
      sources: ["camdict"],
    };
  } catch {
    return null;
  }
}

export function splitDetailLines(value: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const line of String(value || "").split(/\r?\n/)) {
    const text = line.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text.slice(0, 300));
    if (result.length >= 20) break;
  }
  return result;
}

export function fillEmptyFields(
  current: {
    phonetic?: string | null;
    pos?: string | null;
    definition?: string | null;
    translation?: string | null;
    newContext?: string | null;
    newContextTranslation?: string | null;
    phrases?: string | null;
    derivatives?: string | null;
    synonyms?: string | null;
  },
  hint: Partial<VocabularyLocalHint>,
  options?: { includeContext?: boolean }
): Record<string, string> {
  const updates: Record<string, string> = {};
  for (const key of ["phonetic", "pos", "definition", "translation"] as const) {
    const value = String(hint[key] || "").trim();
    if (!String(current[key] || "").trim() && value) {
      updates[key] = value;
    }
  }
  for (const key of ["phrases", "derivatives", "synonyms"] as const) {
    const value = (hint[key] || [])
      .map((item) => String(item || "").trim())
      .filter(Boolean)
      .join("\n")
      .slice(0, 4000);
    if (!String(current[key] || "").trim() && value) {
      updates[key] = value;
    }
  }
  if (options?.includeContext) {
    if (!String(current.newContext || "").trim()) {
      const example = String(hint.example || "").trim();
      if (example) updates.newContext = example.slice(0, 2000);
    }
    if (!String(current.newContextTranslation || "").trim()) {
      const translation = String(hint.exampleTranslation || "").trim();
      if (translation) {
        updates.newContextTranslation = translation.slice(0, 1000);
      }
    }
  }
  return updates;
}
