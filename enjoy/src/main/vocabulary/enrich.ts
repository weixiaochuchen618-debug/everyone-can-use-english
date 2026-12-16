import fs from "node:fs";
import path from "node:path";
import sqlite3 from "sqlite3";
import * as cheerio from "cheerio";
import { LRUCache } from "lru-cache";
import settings from "@main/settings";
import camdict from "@main/camdict";
import { DICTS } from "@/constants/dicts";
import { normalizeWord } from "@/shared/vocabulary";

const CJK_RE = /[\u3400-\u9fff]/;
const cache = new LRUCache<string, VocabularyLocalHint>({ max: 200 });
const dbCache = new Map<string, sqlite3.Database>();

// En-CN / bilingual-friendly dictionaries first; LDOCE5++ in this app's
// packaged dictionary contains Chinese translations inside span.cn_txt.
const DICT_PRIORITY = ["ccalecd", "ldoce5", "oxford_en_mac"];

const POS_ABBR: Record<string, string> = {
  noun: "n.",
  verb: "v.",
  adjective: "adj.",
  adverb: "adv.",
  preposition: "prep.",
  conjunction: "conj.",
  pronoun: "pron.",
  determiner: "det.",
  number: "num.",
  exclamation: "excl.",
  modal: "modal",
  auxiliary: "aux.",
  "modal verb": "modal v.",
  "auxiliary verb": "aux. v.",
};

const PHRASES_MAX = 10;
const DERIVATIVES_MAX = 6;
const SYNONYMS_MAX = 8;

type MeaningLine = { pos: string; translation: string };
type ExamplePair = { text: string; translation: string | null };

type ParsedDictionaryEntry = {
  translations: string[];
  meanings: MeaningLine[];
  definitions: string[];
  examples: string[];
  examplePairs: ExamplePair[];
  phonetics: string[];
  pos: string[];
  phrases: string[];
  synonyms: string[];
  thesaurusRefs: string[];
};

function emptyParsed(): ParsedDictionaryEntry {
  return {
    translations: [],
    meanings: [],
    definitions: [],
    examples: [],
    examplePairs: [],
    phonetics: [],
    pos: [],
    phrases: [],
    synonyms: [],
    thesaurusRefs: [],
  };
}

function cleanText(value: unknown): string {
  return String(value || "")
    .replace(/\u200b/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const text = cleanText(value);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(text);
  }
  return result;
}

function textWithoutSelector($: cheerio.CheerioAPI, el: any, selector: string) {
  const clone = $(el).clone();
  clone.find(selector).remove();
  return cleanText(clone.text());
}

function looksLikeGloss(value: string): boolean {
  return Boolean(value && CJK_RE.test(value) && value.length <= 60);
}

function containsTarget(phrase: string, word: string): boolean {
  const p = cleanText(phrase).toLowerCase();
  const w = cleanText(word).toLowerCase();
  if (!p || !w) return false;
  return p.includes(w);
}

function splitGlossTerms(value: string): string[] {
  const output: string[] = [];
  for (const piece of cleanText(value).split(/[；;，,]/)) {
    const term = cleanText(piece);
    if (!term || !CJK_RE.test(term)) continue;
    if (term.length > 30) continue;
    output.push(term);
  }
  return output;
}

function extractMeanings($: cheerio.CheerioAPI): {
  meanings: MeaningLine[];
  pos: string[];
} {
  const meanings: MeaningLine[] = [];
  const pos: string[] = [];
  const entries = $(".ldoceEntry");
  if (!entries.length) return { meanings, pos };

  entries.each((_, entry) => {
    const $entry = $(entry);
    const hwd = cleanText($entry.find(".HWD").first().text());
    const posRaw = cleanText($entry.find(".lm5pp_POS").first().text());
    if (!posRaw) return;
    if (/^(suffix|prefix)$/i.test(posRaw)) return;
    if (hwd.startsWith("-")) return;
    if (!pos.includes(posRaw)) pos.push(posRaw);

    const glosses: string[] = [];
    const senses = $entry
      .find(".Sense")
      .filter((_, sense) => $(sense).parents(".Sense").length === 0);
    senses.each((_, sense) => {
      const $sense = $(sense);
      $sense.children(".DEF").each((_, def) => {
        const $def = $(def);
        const cn = cleanText($def.find(".cn_txt").text());
        if (!looksLikeGloss(cn)) return;
        for (const term of splitGlossTerms(cn)) glosses.push(term);
      });
    });

    const unique: string[] = [];
    const seen = new Set<string>();
    for (const term of glosses) {
      const key = term.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(term);
    }
    if (!unique.length) return;
    meanings.push({
      pos: POS_ABBR[posRaw.toLowerCase()] || posRaw,
      translation: unique.slice(0, 12).join("；"),
    });
  });

  return { meanings, pos };
}

function extractExamplePairs($: cheerio.CheerioAPI): ExamplePair[] {
  const pairs: ExamplePair[] = [];
  const byText = new Map<string, ExamplePair>();
  $(".EXAMPLE .english,.example .english,.exa .english").each((_, el) => {
    const $el = $(el);
    const translation = cleanText($el.find(".cn_txt,.chinese,.cn_def").first().text());
    const clone = $el.clone();
    clone.find(".cn_txt,.chinese,.cn_def").remove();
    const text = cleanText(clone.text());
    if (!text || CJK_RE.test(text) || text.length > 300) return;
    const key = text.toLowerCase();
    const zh =
      translation && CJK_RE.test(translation)
        ? translation.slice(0, 1000)
        : null;
    const existing = byText.get(key);
    if (existing) {
      if (!existing.translation && zh) existing.translation = zh;
      return;
    }
    const pair: ExamplePair = { text, translation: zh };
    byText.set(key, pair);
    pairs.push(pair);
  });
  return pairs;
}

function extractPhrases($: cheerio.CheerioAPI, word: string): string[] {
  const seen = new Set<string>();
  const phrases: string[] = [];
  const add = (phraseRaw: string, translationRaw: string) => {
    const phrase = cleanText(phraseRaw);
    const translation = cleanText(translationRaw);
    if (!phrase || !translation) return;
    if (!CJK_RE.test(translation)) return;
    if (phrase.length > 70 || phrase.split(/\s+/).length > 8) return;
    if (!containsTarget(phrase, word)) return;
    const key = phrase.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    phrases.push(`${phrase} ${translation}`.slice(0, 240));
  };

  $(".Section .Collocate").each((_, el) => {
    const $c = $(el);
    add(
      $c.find(".COLLOC,.collo").first().text(),
      $c.find(".DEF .cn_txt").first().text()
    );
  });
  $(".ColloExa").each((_, el) => {
    const $c = $(el);
    add(
      $c.find(".COLLO").first().text(),
      $c.find(".DEF .cn_txt").first().text()
    );
  });
  return phrases.slice(0, PHRASES_MAX);
}

function extractSynonyms($: cheerio.CheerioAPI, word: string): {
  synonyms: string[];
  thesaurusRefs: string[];
} {
  const seen = new Set<string>();
  const synonyms: string[] = [];
  const add = (raw: string) => {
    for (const part of cleanText(raw).split(/[\/;；,，]/)) {
      const value = cleanText(part);
      if (!value) continue;
      if (value.length > 32) continue;
      if (value.split(/\s+/).length > 4) continue;
      const lower = value.toLowerCase();
      if (lower === cleanText(word).toLowerCase()) continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      synonyms.push(value);
      if (synonyms.length >= SYNONYMS_MAX) return;
    }
  };

  $(".SYN").each((_, el) => {
    $(el)
      .find("a")
      .each((_, a) => add($(a).text()));
  });
  $(".ThesBox .Exponent .EXP").each((_, el) => add($(el).text()));

  const thesaurusRefs: string[] = [];
  $(".Thesref a").each((_, a) => {
    const href = String($(a).attr("href") || "");
    if (!href.startsWith("bword://")) return;
    const target = decodeURIComponent(href.slice("bword://".length).split("#")[0]);
    if (target && !thesaurusRefs.includes(target)) thesaurusRefs.push(target);
  });

  return { synonyms: synonyms.slice(0, SYNONYMS_MAX), thesaurusRefs };
}

export function parseDictionaryHtml(
  html: string,
  word = ""
): ParsedDictionaryEntry {
  if (!html || typeof html !== "string") {
    return emptyParsed();
  }
  const $ = cheerio.load(html);

  // Thesaurus references and synonyms should be read before noise removal.
  const { synonyms, thesaurusRefs } = extractSynonyms($, word);

  $(
    "script,style,link,.lm5ppMenu,.lm5pp_popup,.dictionary_intro,.wordfams,.topics_container,.Thesref,.CrossEp"
  ).remove();

  const translations: string[] = [];
  const definitions: string[] = [];
  const examples: string[] = [];
  const phonetics: string[] = [];
  const pos: string[] = [];

  // 1) Structured Chinese translations: LDOCE5++ uses .DEF > .cn_txt.
  //    Remove sub-entry/example containers on a clone so those glosses do not
  //    pollute the headword senses.
  const translationRoot = cheerio.load($.html());
  translationRoot(
    ".EXAMPLE,.ColloExa,.GramExa,.Thesref,.CrossEp,.PhrasalVerb,.PhrVbEntry"
  ).remove();
  translationRoot(".DEF .cn_txt").each((_, el) => {
    const value = cleanText(translationRoot(el).text());
    if (value && CJK_RE.test(value)) translations.push(value);
  });
  if (translations.length === 0) {
    // 2) Fallback for other bilingual layouts.
    translationRoot(
      ".cn_txt,.cn_def,.cn-def,.chinese,.chinese_def,.zh_def,.dict_cn,.translation_cn"
    ).each((_, el) => {
      const value = cleanText(translationRoot(el).text());
      if (value && CJK_RE.test(value) && value.length <= 300) {
        translations.push(value);
      }
    });
  }
  if (translations.length === 0) {
    // 3) Last-resort leaf nodes containing a short Chinese gloss.
    translationRoot("[class*='cn'],[class*='zh'],[class*='chinese']").each(
      (_, el) => {
        if (translationRoot(el).children().length > 0) return;
        const value = cleanText(translationRoot(el).text());
        if (value && CJK_RE.test(value) && value.length <= 120) {
          translations.push(value);
        }
      }
    );
  }

  // Chinese definitions/translations without the English side.
  $(".DEF").each((_, el) => {
    const value = textWithoutSelector($, el, ".cn_txt");
    if (value && !CJK_RE.test(value)) definitions.push(value);
  });

  // Examples: both LDOCE (.EXAMPLE .english) and generic example containers.
  $(".EXAMPLE .english,.example .english,.exa .english,.example").each(
    (_, el) => {
      const value = textWithoutSelector($, el, ".cn_txt,.chinese,.cn_def");
      if (value && !CJK_RE.test(value) && value.length <= 400) {
        examples.push(value);
      }
    }
  );

  $(".PRON,.pron,.phonetic").each((_, el) => {
    const value = cleanText($(el).text()).replace(/^\/|\/$/g, "");
    if (value) phonetics.push(value);
  });
  $(".lm5pp_POS,.POS,.pos").each((_, el) => {
    const value = cleanText($(el).text());
    if (value && value.length <= 60) pos.push(value);
  });

  const examplePairs = extractExamplePairs($);
  const { meanings, pos: entryPos } = extractMeanings($);
  const phrases = extractPhrases($, word);
  return {
    translations: uniqueStrings(translations),
    meanings,
    definitions: uniqueStrings(definitions),
    examples: uniqueStrings(examples),
    examplePairs,
    phonetics: uniqueStrings(phonetics),
    pos: uniqueStrings(entryPos.length ? entryPos : pos),
    phrases,
    synonyms,
    thesaurusRefs,
  };
}

function getPresetDb(file: string): sqlite3.Database | null {
  if (dbCache.has(file)) return dbCache.get(file)!;
  try {
    const db = new sqlite3.Database(file, sqlite3.OPEN_READONLY);
    dbCache.set(file, db);
    return db;
  } catch {
    return null;
  }
}

function queryPresetDefinition(file: string, word: string): Promise<string | null> {
  return new Promise((resolve) => {
    const db = getPresetDb(file);
    if (!db) return resolve(null);
    const sql =
      "SELECT definition FROM definitions WHERE id = (SELECT definition_id FROM words WHERE word = ? LIMIT 1)";
    db.get(sql, [word], (err: Error | null, row: any) => {
      if (err) return resolve(null);
      resolve(row?.definition ? String(row.definition) : null);
    });
  });
}

function queryPresetWordIds(file: string, word: string): Promise<number[]> {
  return new Promise((resolve) => {
    const db = getPresetDb(file);
    if (!db) return resolve([]);
    db.all(
      "SELECT DISTINCT definition_id FROM words WHERE word = ? LIMIT 6",
      [word],
      (err: Error | null, rows: any[]) => {
        if (err || !Array.isArray(rows)) return resolve([]);
        resolve(
          rows
            .map((row) => Number(row?.definition_id))
            .filter((id) => Number.isFinite(id))
        );
      }
    );
  });
}

function queryPresetDefinitionById(
  file: string,
  id: number
): Promise<string | null> {
  return new Promise((resolve) => {
    const db = getPresetDb(file);
    if (!db) return resolve(null);
    db.get(
      "SELECT definition FROM definitions WHERE id = ?",
      [id],
      (err: Error | null, row: any) => {
        if (err) return resolve(null);
        resolve(row?.definition ? String(row.definition) : null);
      }
    );
  });
}

function normalizeHwd(value: string): string {
  return cleanText(value)
    .replace(/[·.]/g, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function installedPresetDicts(): Array<{ name: string; file: string }> {
  let dictsRoot: string;
  try {
    dictsRoot = path.join(settings.libraryPath(), "dictionaries");
  } catch {
    return [];
  }
  const names = (DICTS as any[]).map((dict) => dict.name);
  const ordered = [
    ...DICT_PRIORITY.filter((name) => names.includes(name)),
    ...names.filter((name) => !DICT_PRIORITY.includes(name)),
  ];
  const result: Array<{ name: string; file: string }> = [];
  for (const name of ordered) {
    const file = path.join(dictsRoot, name, `${name}.sqlite`);
    try {
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        result.push({ name, file });
      }
    } catch {}
  }
  return result;
}

function scoreExample(sentence: string, word: string): number {
  const words = sentence.split(/\s+/).filter(Boolean);
  let score = 0;
  if (words.length >= 4) score += 3;
  if (words.length >= 6) score += 2;
  if (/[.!?]$/.test(sentence)) score += 3;
  if (/^[A-Z]/.test(sentence)) score += 1;
  if (words.length < 3) score -= 4;
  const lower = sentence.toLowerCase();
  const target = word.toLowerCase();
  if (lower.includes(target)) score += 2;
  else if (target.length >= 4 && lower.includes(target.slice(0, Math.ceil(target.length * 0.6)))) {
    score += 1;
  }
  return score;
}

function scoreExamplePair(pair: ExamplePair, word: string): number {
  let score = scoreExample(pair.text, word);
  if (pair.translation) score += 4;
  const lower = pair.text.toLowerCase();
  const target = word.toLowerCase();
  if (target && lower.includes(target)) score += 2;
  if (pair.text.includes("/") || pair.text.includes("=")) score -= 3;
  if (/\betc\b/i.test(pair.text)) score -= 2;
  if (pair.text.length > 140) score -= 2;
  return score;
}

function pickBestExample(examples: string[], word: string): string | null {
  if (!examples.length) return null;
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const example of examples) {
    const score = scoreExample(example, word);
    if (score > bestScore) {
      bestScore = score;
      best = example;
    }
  }
  return best;
}

function pickBestExamplePair(
  pairs: ExamplePair[],
  word: string
): ExamplePair | null {
  let best: ExamplePair | null = null;
  let bestScore = -Infinity;
  for (const pair of pairs) {
    const score = scoreExamplePair(pair, word);
    if (score > bestScore) {
      bestScore = score;
      best = pair;
    }
  }
  return best;
}

function normalizeHintWord(word: string): string {
  return cleanText(word).replace(/[\u2018\u2019]/g, "'");
}

function derivativeCandidates(word: string): string[] {
  const w = cleanText(word).toLowerCase();
  if (!w || !/^[a-z][a-z'-]*$/.test(w) || w.includes(" ") || w.includes("'")) {
    return [];
  }
  const out: string[] = [];
  const add = (value: string) => {
    if (!value || value === w) return;
    if (!/^[a-z][a-z'-]*$/.test(value)) return;
    if (out.includes(value)) return;
    out.push(value);
  };
  const addMany = (base: string, suffixes: string[]) => {
    for (const suffix of suffixes) add(base + suffix);
  };

  // Irregular / stem-changing derivations first (higher value).
  if (w.endsWith("ent")) {
    const stem = w.slice(0, -3);
    add(stem + "ence");
    add(stem + "ency");
    add(w + "ly");
  }
  if (w.endsWith("ant")) {
    const stem = w.slice(0, -3);
    add(stem + "ance");
    add(stem + "ancy");
    add(w + "ly");
  }
  if (w.endsWith("ive")) {
    const stem = w.slice(0, -3);
    add(stem + "ivity");
    add(stem + "iveness");
    add(w + "ly");
  }
  if (w.endsWith("able")) {
    const stem = w.slice(0, -4);
    add(stem + "ability");
    add(stem + "ably");
    add(w + "ness");
  }
  if (w.endsWith("ible")) {
    const stem = w.slice(0, -4);
    add(stem + "ibility");
    add(stem + "ibly");
  }
  if (w.endsWith("e")) {
    const stem = w.slice(0, -1);
    addMany(stem, ["ation", "ion", "ive", "ivity", "or", "ing", "ed", "er", "est", "able", "ity", "al", "y"]);
  }
  if (w.endsWith("y")) {
    const stem = w.slice(0, -1);
    addMany(stem, ["iness", "ily", "ied", "ier", "iest"]);
  }
  if (w.endsWith("ic")) {
    add(w + "ity");
    add(w + "ally");
  }
  if (w.endsWith("al")) {
    add(w + "ly");
    add(w + "ity");
  }
  if (w.endsWith("ous")) {
    add(w + "ly");
    add(w + "ness");
  }
  if (w.endsWith("er") || w.endsWith("or")) {
    add(w + "ly");
  }

  // Regular derivational suffixes.
  addMany(w, [
    "less",
    "ness",
    "ful",
    "ism",
    "ist",
    "ity",
    "ment",
    "ation",
    "able",
    "ed",
    "ing",
    "er",
    "or",
    "al",
    "ly",
    "ish",
    "hood",
    "ship",
    "dom",
    "age",
    "y",
  ]);
  return out.slice(0, 40);
}

function extractDerivativeGloss(html: string, candidate: string): string | null {
  try {
    const $ = cheerio.load(html);
    const entries = $(".ldoceEntry");
    if (!entries.length) return null;
    let gloss: string | null = null;
    entries.each((_, entry) => {
      if (gloss) return;
      const $entry = $(entry);
      const hwd = normalizeHwd($entry.find(".HWD").first().text());
      // Derived adverbs are sometimes stored as aliases of the root entry
      // (e.g. independently -> independent). Do not borrow the root's gloss.
      if (hwd !== candidate) return;
      const senses = $entry
        .find(".Sense")
        .filter((_, sense) => $(sense).parents(".Sense").length === 0);
      senses.each((_, sense) => {
        if (gloss) return;
        $(sense)
          .children(".DEF")
          .each((_, def) => {
            if (gloss) return;
            const cn = cleanText($(def).find(".cn_txt").text());
            if (!looksLikeGloss(cn)) return;
            const terms = splitGlossTerms(cn).filter(
              (term) => !/[0-9/]/.test(term) && !term.includes("岁")
            );
            if (terms.length) gloss = terms.slice(0, 2).join("；").slice(0, 40);
          });
      });
    });
    return gloss;
  } catch {
    return null;
  }
}

async function findDerivatives(
  word: string,
  dictFile: string
): Promise<string[]> {
  const candidates = derivativeCandidates(word);
  const results: string[] = [];
  for (const candidate of candidates) {
    if (results.length >= DERIVATIVES_MAX) break;
    const ids = await queryPresetWordIds(dictFile, candidate);
    if (!ids.length) continue;
    let matchedHtml: string | null = null;
    let fallbackHtml: string | null = null;
    for (const id of ids) {
      const html = await queryPresetDefinitionById(dictFile, id);
      if (!html) continue;
      if (!fallbackHtml) fallbackHtml = html;
      try {
        const $ = cheerio.load(html);
        const hwd = $(`.ldoceEntry .HWD`).first().text();
        if (normalizeHwd(hwd) === candidate) {
          matchedHtml = html;
          break;
        }
      } catch {}
    }
    const html = matchedHtml || fallbackHtml;
    if (!html) continue;
    const gloss = extractDerivativeGloss(html, candidate);
    results.push(
      (gloss ? `${candidate} ${gloss}` : candidate).slice(0, 80)
    );
  }
  return results;
}

async function findThesaurusSynonyms(
  dictFile: string,
  refs: string[],
  word: string
): Promise<string[]> {
  const seen = new Set<string>();
  const result: string[] = [];
  const target = cleanText(word).toLowerCase();
  const add = (raw: string) => {
    for (const piece of cleanText(raw).split(/[\/;；,，]/)) {
      const value = cleanText(piece);
      if (!value || value.length > 32) continue;
      if (value.split(/\s+/).length > 4) continue;
      const key = value.toLowerCase();
      if (key === target || seen.has(key)) continue;
      seen.add(key);
      result.push(value);
      if (result.length >= SYNONYMS_MAX) return;
    }
  };
  for (const ref of refs.slice(0, 2)) {
    if (result.length >= SYNONYMS_MAX) break;
    const html = await queryPresetDefinition(dictFile, ref.toLowerCase());
    if (!html) continue;
    try {
      const $ = cheerio.load(html);
      $(".ThesBox .Exponent .EXP").each((_, el) => add($(el).text()));
    } catch {}
  }
  return result.slice(0, SYNONYMS_MAX);
}

export async function enrichLocalWord(rawWord: unknown): Promise<VocabularyLocalHint | null> {
  if (typeof rawWord !== "string") return null;
  const display = normalizeHintWord(rawWord);
  if (!display) return null;
  let normalized: string;
  try {
    const normalizedWord = normalizeWord(rawWord).normalizedWord;
    normalized = normalizedWord;
  } catch {
    return null;
  }

  const cacheKey = normalized;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const sources: string[] = [];
  let phonetics: string[] = [];
  let posList: string[] = [];
  let definitions: string[] = [];
  let translations: string[] = [];
  let meaningLines: MeaningLine[] = [];
  const examples: string[] = [];
  const examplePairs: ExamplePair[] = [];
  let phrases: string[] = [];
  let derivatives: string[] = [];
  let synonyms: string[] = [];
  let camdictWord: any = null;

  try {
    camdictWord = await camdict.lookup(display);
  } catch {}

  if (camdictWord?.posItems?.length) {
    sources.push("camdict");
    const items = camdictWord.posItems as any[];
    for (const item of items) {
      const type = cleanText(item?.type);
      if (type && !/^(suffix|prefix)$/i.test(type)) posList.push(type);
      for (const pron of item?.pronunciations || []) {
        const value = cleanText(pron?.pronunciation).replace(/^\/|\/$/g, "");
        if (value) phonetics.push(value);
      }
      for (const def of item?.definitions || []) {
        const value = cleanText(def?.definition);
        if (value) definitions.push(value);
        for (const example of def?.examples || []) {
          const ex = cleanText(example);
          if (ex && !CJK_RE.test(ex) && ex.length <= 400) examples.push(ex);
        }
      }
    }
  }

  // Installed local preset dictionaries (LDOCE5++ / Collins etc.).
  let dictTranslationFound = false;
  let richDictFile: string | null = null;
  const presetDicts = installedPresetDicts();
  for (const dict of presetDicts) {
    if (sources.includes(dict.name)) continue;
    if (sources.length >= 3) break;
    // Exact case variants only: uniqueStrings dedupes case-insensitively,
    // which would drop the lowercase dictionary key for "Curious".
    const queryCandidates = Array.from(
      new Set([normalized, display.toLowerCase(), display].filter(Boolean))
    );
    let html: string | null = null;
    for (const candidate of queryCandidates) {
      html = await queryPresetDefinition(dict.file, candidate);
      if (html) break;
    }
    if (!html) continue;
    const parsed = parseDictionaryHtml(html, display);
    const hasContent =
      parsed.translations.length ||
      parsed.definitions.length ||
      parsed.examples.length ||
      parsed.meanings.length;
    if (!hasContent) continue;
    sources.push(dict.name);
    if (parsed.meanings.length && !dictTranslationFound) {
      meaningLines = parsed.meanings;
      translations = parsed.translations;
      dictTranslationFound = true;
      richDictFile = dict.file;
    } else if (parsed.translations.length && !dictTranslationFound) {
      translations = parsed.translations;
      dictTranslationFound = true;
      richDictFile = dict.file;
    }
    if (parsed.definitions.length && definitions.length === 0) {
      definitions = parsed.definitions;
    }
    if (parsed.phonetics.length && phonetics.length === 0) {
      phonetics = parsed.phonetics;
    }
    if (parsed.pos.length && posList.length === 0) {
      posList = parsed.pos;
    }
    examples.push(...parsed.examples);
    examplePairs.push(...parsed.examplePairs);
    if (parsed.phrases.length && phrases.length === 0) {
      phrases = parsed.phrases;
    }
    if (parsed.synonyms.length) {
      synonyms.push(...parsed.synonyms);
    }
    if (richDictFile && parsed.thesaurusRefs.length) {
      const thesaurus = await findThesaurusSynonyms(
        dict.file,
        parsed.thesaurusRefs,
        display
      );
      synonyms.push(...thesaurus);
    }
    if (richDictFile && !derivatives.length) {
      derivatives = await findDerivatives(display, dict.file);
    }
    if (dictTranslationFound) break;
  }

  phonetics = uniqueStrings(phonetics).slice(0, 2);
  posList = uniqueStrings(posList).slice(0, 4);
  definitions = uniqueStrings(definitions);

  // Prefer POS-grouped Chinese lines from the bilingual dictionary, e.g.
  // "n. 年龄；…\nv. （使）变老；…", fall back to flat glosses.
  let translationText: string | null = null;
  if (meaningLines.length) {
    translationText = meaningLines
      .map((line) => `${line.pos} ${line.translation}`)
      .join("\n")
      .slice(0, 1000);
  } else {
    // Deduplicate glosses across senses (e.g. "独立的" repeated in several senses).
    const seenGlosses = new Set<string>();
    const mergedGlosses: string[] = [];
    for (const group of uniqueStrings(translations)) {
      for (const gloss of group.split(/[；;]/)) {
        const text = cleanText(gloss);
        if (!text) continue;
        const key = text.toLowerCase();
        if (seenGlosses.has(key)) continue;
        seenGlosses.add(key);
        mergedGlosses.push(text);
      }
    }
    translations = mergedGlosses.slice(0, 12);
    if (translations.length) {
      translationText = translations.join("；").slice(0, 1000);
    }
  }

  const dedupedExamples = uniqueStrings(examples)
    .filter((ex) => !CJK_RE.test(ex) && ex.length <= 400)
    .slice(0, 8);
  const pairTexts = examplePairs
    .map((pair) => pair.text)
    .filter((ex) => ex && !CJK_RE.test(ex) && ex.length <= 400);
  const allExampleTexts = uniqueStrings([...dedupedExamples, ...pairTexts]).slice(0, 8);
  const bestPair =
    pickBestExamplePair(examplePairs, display) ||
    (pickBestExample(allExampleTexts, display)
      ? { text: pickBestExample(allExampleTexts, display)!, translation: null }
      : null);
  const bestExample = bestPair?.text.slice(0, 2000) || null;
  const bestExampleTranslation = bestPair?.translation
    ? bestPair.translation.slice(0, 1000)
    : null;

  const hint: VocabularyLocalHint = {
    word: display,
    phonetic: phonetics.length ? phonetics.join(" / ").slice(0, 120) : null,
    pos: posList.length ? posList.join(" / ").slice(0, 60) : null,
    translation: translationText,
    definition: definitions.length
      ? definitions.join("; ").slice(0, 4000)
      : null,
    examples: allExampleTexts,
    example: bestExample,
    exampleTranslation: bestExampleTranslation,
    phrases: uniqueStrings(phrases).slice(0, PHRASES_MAX),
    derivatives: uniqueStrings(derivatives).slice(0, DERIVATIVES_MAX),
    synonyms: uniqueStrings(synonyms).slice(0, SYNONYMS_MAX),
    sources,
  };
  cache.set(cacheKey, hint);
  return hint;
}
