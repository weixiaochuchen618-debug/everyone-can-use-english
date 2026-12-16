import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const vocab = require("./.build/vocabulary-shared.cjs");
const {
  VocabularyError,
  normalizeWord,
  normalizeSpelling,
  normalizeContextText,
  toBaseLanguage,
  normalizeOptionalText,
  hasUsableText,
  maskTargetWord,
  buildSpellingPrompt,
  isSpellable,
  scheduleNextReview,
  spellingGrade,
  diffSpelling,
  INITIAL_EASE,
  RELEARN_MS,
  DAY_MS,
} = vocab;

const now = 1765900000000;
const base = (over = {}) => ({
  status: "new",
  ease: INITIAL_EASE,
  intervalDays: 0,
  dueAt: 0,
  reps: 0,
  lapses: 0,
  lastGrade: null,
  lastReviewedAt: null,
  ...over,
});

test("normalizeWord: case, whitespace, apostrophes, length", () => {
  const a = normalizeWord("  Look   forward\tTO ");
  assert.equal(a.word, "Look forward TO");
  assert.equal(a.normalizedWord, "look forward to");
  assert.equal(normalizeWord("Independent").normalizedWord, "independent");
  assert.equal(normalizeWord("don\u2019t").normalizedWord, "don't");
  assert.equal(normalizeWord("独立").normalizedWord, "独立");
  assert.equal(normalizeWord("a".repeat(80)).word.length, 80);
  assert.throws(() => normalizeWord("a".repeat(81)), (e) => e.code === "FIELD_TOO_LONG");
  assert.throws(() => normalizeWord("   "), (e) => e.code === "INVALID_WORD");
  assert.throws(() => normalizeWord(null), (e) => e.code === "INVALID_WORD");
  assert.throws(() => normalizeWord(3), (e) => e.code === "INVALID_WORD");
});

test("normalizeSpelling / normalizeContextText / toBaseLanguage", () => {
  assert.equal(normalizeSpelling("  Independent  "), "independent");
  assert.equal(normalizeSpelling("Look   forward  to"), "look forward to");
  assert.equal(normalizeSpelling("don\u2019t"), "don't");
  assert.equal(normalizeSpelling("   "), "");
  assert.throws(() => normalizeSpelling(null), (e) => e.code === "INVALID_ANSWER");
  assert.equal(normalizeContextText(" She  is\nhere "), "She is here");
  assert.equal(normalizeContextText("don\u2019t"), normalizeContextText("don't"));
  assert.equal(toBaseLanguage("en-US"), "en");
  assert.equal(toBaseLanguage("zh_CN"), "zh");
  assert.equal(toBaseLanguage(null), "en");
  assert.throws(() => toBaseLanguage("123"), (e) => e.code === "INVALID_INPUT");
  assert.equal(normalizeOptionalText("  hi ", 5, "x"), "hi");
  assert.equal(normalizeOptionalText("   ", 5, "x"), null);
  assert.throws(() => normalizeOptionalText("abcdef", 5, "x"), (e) => e.code === "FIELD_TOO_LONG");
});

test("prompt masking and spelling prompt", () => {
  assert.equal(maskTargetWord("Independent thinkers think independently.", "independent"), "____ thinkers think independently.");
  assert.equal(maskTargetWord("Look   Forward  to it", "look forward to"), "____ it");
  assert.equal(maskTargetWord("don\u2019t stop", "don't"), "____ stop");
  assert.equal(hasUsableText("____"), false);
  assert.equal(hasUsableText("  ____ , "), false);
  assert.equal(hasUsableText("a ____ b"), true);
  const p1 = buildSpellingPrompt({
    normalizedWord: "independent",
    translation: "独立的 independent",
    definition: "not influenced by others",
    contexts: [
      { text: "She is an Independent thinker." },
      { text: "independent" },
      { text: "They are independent." },
      { text: "Be independent." },
      { text: "independent again" },
    ],
  });
  assert.equal(p1.translation, "独立的 ____");
  assert.equal(p1.definition, "not influenced by others");
  assert.deepEqual(p1.examples, ["She is an ____ thinker.", "They are ____.", "Be ____."]);
  assert.equal(JSON.stringify(p1).includes("independent"), false);
  const unspellable = buildSpellingPrompt({ normalizedWord: "echo", translation: "", definition: "echo", contexts: [{ text: "echo" }] });
  assert.deepEqual(unspellable, { translation: "", definition: "", examples: [] });
  assert.equal(isSpellable(unspellable), false);
  const onlyTranslation = buildSpellingPrompt({ normalizedWord: "independent", translation: "独立的", contexts: [] });
  assert.equal(isSpellable(onlyTranslation), true);
  assert.equal(onlyTranslation.translation, "独立的");
  assert.equal("word" in onlyTranslation || "phonetic" in onlyTranslation, false);
  const xss = buildSpellingPrompt({ normalizedWord: "x", translation: '<img onerror="alert(1)">', contexts: [] });
  assert.equal(xss.translation.includes("<img"), true);
});

test("SRS transitions: new/learning for all grades", () => {
  const again = scheduleNextReview(base(), "again", now);
  assert.equal(again.status, "learning");
  assert.equal(again.intervalDays, 0);
  assert.equal(again.dueAt, now + RELEARN_MS);
  assert.equal(again.ease, 2.3);
  assert.equal(again.reps, 1);
  assert.equal(again.lapses, 1);
  assert.equal(again.lastGrade, "again");
  assert.equal(again.lastReviewedAt, now);

  const hard = scheduleNextReview(base({ status: "learning", ease: 2.3 }), "hard", now);
  assert.equal(hard.status, "review");
  assert.equal(hard.intervalDays, 1);
  assert.equal(hard.dueAt, now + DAY_MS);
  assert.equal(hard.ease, 2.15);
  assert.equal(hard.lapses, 0);

  const good = scheduleNextReview(base({ status: "learning", ease: 2.3 }), "good", now);
  assert.equal(good.status, "review");
  assert.equal(good.intervalDays, 3);
  assert.equal(good.dueAt, now + 3 * DAY_MS);
  assert.equal(good.ease, 2.3);
  assert.equal(good.reps, 1);
});

test("SRS transitions: review for all grades and boundaries", () => {
  const r = base({ status: "review", ease: 2.5, intervalDays: 8, reps: 3 });
  const hard = scheduleNextReview(r, "hard", now);
  assert.equal(hard.status, "review");
  assert.equal(hard.intervalDays, 10);
  assert.equal(hard.dueAt, now + 10 * DAY_MS);
  assert.equal(hard.ease, 2.35);
  assert.equal(hard.reps, 4);

  const good = scheduleNextReview({ ...r, intervalDays: 3 }, "good", now);
  assert.equal(good.intervalDays, 8);
  assert.equal(good.dueAt, now + 8 * DAY_MS);
  assert.equal(good.ease, 2.5);

  const again = scheduleNextReview(r, "again", now);
  assert.equal(again.status, "learning");
  assert.equal(again.intervalDays, 0);
  assert.equal(again.dueAt, now + RELEARN_MS);
  assert.equal(again.ease, 2.3);
  assert.equal(again.lapses, 1);
  assert.equal(again.reps, 4);

  const cap = scheduleNextReview({ ...r, intervalDays: 300, ease: 2.5 }, "good", now);
  assert.equal(cap.intervalDays, 365);
  assert.equal(cap.dueAt, now + 365 * DAY_MS);

  const oneDay = scheduleNextReview({ ...r, intervalDays: 1 }, "good", now);
  assert.equal(oneDay.intervalDays, 3); // round(2.5)=3

  let st = base({ status: "review", ease: 1.35, intervalDays: 10, lapses: 5 });
  for (let i = 0; i < 5; i++) st = scheduleNextReview(st, "again", now);
  assert.equal(st.ease, 1.3);
  assert.equal(st.lapses, 10);

  const floor = scheduleNextReview({ ...r, ease: 1.31, intervalDays: 8 }, "hard", now);
  assert.equal(floor.ease, 1.3);
  assert.equal(spellingGrade(true), "good");
  assert.equal(spellingGrade(false), "again");

  assert.throws(() => scheduleNextReview(r, "easy", now), (e) => e.code === "INVALID_GRADE");
  assert.throws(() => scheduleNextReview({ ...r, status: "bad" }, "good", now), (e) => e.code === "INVALID_INPUT");
  assert.throws(() => scheduleNextReview(r, "good", 1.5), (e) => e.code === "INVALID_INPUT");
  assert.throws(() => scheduleNextReview(r, "good", -1), (e) => e.code === "INVALID_INPUT");
});

test("diffSpelling produces deterministic edit ops", () => {
  const exact = diffSpelling("Independent", "independent");
  assert.deepEqual(exact, [{ type: "equal", expected: "independent", actual: "independent" }]);
  const wrong = diffSpelling("independant", "independent");
  assert.equal(wrong.some((op) => op.type === "wrong"), true);
  assert.equal(wrong.map((op) => op.expected || op.actual || "").join(""), "independent");
  const missing = diffSpelling("independnt", "independent");
  assert.equal(missing.some((op) => op.type === "missing"), true);
  const extra = diffSpelling("independentt", "independent");
  assert.equal(extra.some((op) => op.type === "extra"), true);
  const empty = diffSpelling("", "abc");
  assert.deepEqual(empty, [{ type: "missing", expected: "abc", actual: "" }]);
  assert.equal(diffSpelling("a".repeat(80), "a".repeat(79) + "b").length > 0, true);
  const t1 = diffSpelling("recieve", "receive");
  const t2 = diffSpelling("recieve", "receive");
  assert.deepEqual(t1, t2);
});

test("VocabularyError shape", () => {
  const err = new VocabularyError("INVALID_WORD", "bad word");
  assert.equal(err.code, "INVALID_WORD");
  assert.equal(err.message, "bad word");
  assert.equal(err instanceof Error, true);
});
