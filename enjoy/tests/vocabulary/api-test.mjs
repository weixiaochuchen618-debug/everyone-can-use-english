import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");
const exe = process.env.VOCAB_E2E_EXE || "C:/e079-vocab-out/Enjoy-win32-x64/enjoy.exe";
const testRoot = process.env.VOCAB_API_ROOT || "C:/e079-vocab-test/api";
const report = { pass: [], fail: [] };

function check(name, cond, detail = "") {
  if (cond) {
    report.pass.push(name);
    console.log("PASS:", name, detail || "");
  } else {
    report.fail.push(`${name}${detail ? ` :: ${detail}` : ""}`);
    console.error("FAIL:", name, detail || "");
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fresh fixture
fs.rmSync(testRoot, { recursive: true, force: true });
const userData = path.join(testRoot, "userData");
const library = path.join(testRoot, "EnjoyLibrary");
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(library, { recursive: true });
try {
  fs.symlinkSync(
    "C:/Users/Administrator/Documents/EnjoyLibrary/dictionaries",
    path.join(library, "dictionaries"),
    "junction"
  );
} catch (err) {
  console.warn("dictionary junction failed", err?.message || err);
}
const settings = JSON.parse(fs.readFileSync("C:/e079-test/userData/settings.json", "utf-8"));
settings.library = library;
fs.writeFileSync(path.join(userData, "settings.json"), JSON.stringify(settings, null, 2));
fs.cpSync("C:/e079-test/EnjoyLibrary/EnjoyLibrary/24024349", path.join(library, "24024349"), { recursive: true });
const dbFile = path.join(library, "24024349", "enjoy_database.sqlite");

let db;
const all = (sql, params = []) =>
  new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));
const get = (sql, params = []) =>
  new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r))));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.SETTINGS_PATH = userData;
env.LIBRARY_PATH = library;
env.WEB_API_URL = "http://127.0.0.1:9";
env.WS_URL = "ws://127.0.0.1:9";

let app;
let page;
try {
  app = await electron.launch({
    executablePath: exe,
    args: [`--user-data-dir=${path.join(testRoot, "chromium")}`],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow({ timeout: 60000 });
  page.setDefaultTimeout(12000);
  await page.waitForFunction(
    () => !!window.__ENJOY_APP__ && !!document.querySelector('a[href="#/vocabulary"]'),
    { timeout: 45000 }
  );
  await sleep(1000);
  db = await new Promise((res, rej) => {
    const d = new sqlite3.Database(dbFile, (e) => (e ? rej(e) : res(d)));
  });
  db.configure("busyTimeout", 5000);

  async function api(method, ...args) {
    return await page.evaluate(
      async ({ method, args }) => {
        try {
          const result = await window.__ENJOY_APP__.vocabularyCards[method](...args);
          return { ok: true, result };
        } catch (err) {
          let code = err?.code;
          const message = String(err?.message || "");
          if (!code) {
            const m = message.match(/^([A-Z][A-Z0-9_]*)::/);
            code = m ? m[1] : "NO_CODE";
          }
          return { ok: false, code, message };
        }
      },
      { method, args }
    );
  }
  async function ok(method, ...args) {
    const res = await api(method, ...args);
    if (!res.ok) throw new Error(`API ${method} failed: ${res.code} ${res.message || ""}`);
    return res.result;
  }
  async function errCode(method, ...args) {
    const res = await api(method, ...args);
    return res.ok ? `OK:${JSON.stringify(res.result).slice(0, 80)}` : res.code;
  }
  const cardRow = async (word) =>
    await get("SELECT * FROM vocabulary_cards WHERE normalized_word = ?", [word]);
  const logs = async (cardId) =>
    await all("SELECT * FROM vocabulary_review_logs WHERE card_id = ? ORDER BY reviewed_at ASC, rowid ASC", [cardId]);

  // Local enrichment (Cambridge + installed Longman LDOCE5++ Chinese).
  const indepHint = await ok("lookupLocal", "independent");
  check(
    "lookupLocal independent: rich phonetic/pos/translation/definition/example",
    indepHint &&
      indepHint.phonetic.includes("ɪn.dɪ") &&
      /adjective/.test(indepHint.pos) &&
      /noun/.test(indepHint.pos) &&
      /独立/.test(indepHint.translation) &&
      indepHint.definition.includes("not influenced") &&
      indepHint.examples.length >= 1 &&
      typeof indepHint.example === "string" &&
      indepHint.example.length > 8 &&
      indepHint.sources.includes("camdict") &&
      indepHint.sources.includes("ldoce5"),
    JSON.stringify(indepHint).slice(0, 500)
  );
  const curiousHint = await ok("lookupLocal", "  Curious ");
  check(
    "lookupLocal curious: multiple pronunciations + Chinese gloss",
    curiousHint &&
      curiousHint.phonetic.includes("ˈkjʊə") &&
      curiousHint.phonetic.includes("/") &&
      /好奇/.test(curiousHint.translation),
    JSON.stringify({ phonetic: curiousHint?.phonetic, translation: curiousHint?.translation })
  );
  const townHint = await ok("lookupLocal", "town");
  check(
    "lookupLocal town: Chinese senses aggregated",
    townHint &&
      /镇/.test(townHint.translation) &&
      townHint.translation.length > 6 &&
      townHint.examples.length >= 2,
    JSON.stringify({ translation: townHint?.translation?.slice(0, 120), examples: townHint?.examples?.length })
  );
  const unknownHint = await ok("lookupLocal", "zzzznotaword");
  check(
    "lookupLocal unknown returns empty hint",
    unknownHint &&
      unknownHint.phonetic === null &&
      unknownHint.translation === null &&
      unknownHint.definition === null &&
      unknownHint.examples.length === 0 &&
      unknownHint.sources.length === 0,
    JSON.stringify(unknownHint).slice(0, 200)
  );
  check("lookupLocal empty null", (await ok("lookupLocal", "   ")) === null);
  check("lookupLocal non-string null", (await ok("lookupLocal", 5)) === null);
  // LDOCE5++ rich extraction: POS-grouped meanings, translated example,
  // collocations, derivatives and synonyms.
  const ageHint = await ok("lookupLocal", "age");
  check(
    "lookupLocal age: POS-grouped Chinese meanings (n./v.)",
    ageHint &&
      /^n\. .*年龄/.test(ageHint.translation) &&
      ageHint.translation.includes("\nv. ") &&
      /变老/.test(ageHint.translation) &&
      /noun/.test(ageHint.pos) &&
      /verb/.test(ageHint.pos) &&
      !/suffix/.test(ageHint.pos),
    JSON.stringify({ pos: ageHint?.pos, translation: ageHint?.translation }).slice(0, 280)
  );
  check(
    "lookupLocal age: example sentence has Chinese translation",
    ageHint &&
      typeof ageHint.example === "string" &&
      ageHint.example.length > 8 &&
      /[\u4e00-\u9fff]/.test(ageHint.exampleTranslation || ""),
    JSON.stringify({ ex: ageHint?.example, zh: ageHint?.exampleTranslation })
  );
  check(
    "lookupLocal age: collocations extracted with Chinese glosses",
    ageHint &&
      Array.isArray(ageHint.phrases) &&
      ageHint.phrases.length >= 5 &&
      ageHint.phrases.some((p) => /middle age 中年/.test(p)) &&
      ageHint.phrases.some((p) => /old age 老年/.test(p)),
    JSON.stringify(ageHint?.phrases).slice(0, 260)
  );
  check(
    "lookupLocal age: derivatives extracted with glosses",
    ageHint &&
      Array.isArray(ageHint.derivatives) &&
      ageHint.derivatives.length >= 4 &&
      ageHint.derivatives.some((d) => /^aging /.test(d)) &&
      ageHint.derivatives.some((d) => /^aged( |$)/.test(d)) &&
      ageHint.derivatives.some((d) => /^ageless /.test(d)) &&
      ageHint.derivatives.some((d) => /^ageism /.test(d)) &&
      !ageHint.derivatives.some((d) => /5岁/.test(d)),
    JSON.stringify(ageHint?.derivatives).slice(0, 260)
  );
  check(
    "lookupLocal age: synonyms from SYN + thesaurus",
    ageHint &&
      Array.isArray(ageHint.synonyms) &&
      ageHint.synonyms.includes("era") &&
      ageHint.synonyms.includes("mature") &&
      ageHint.synonyms.includes("period") &&
      ageHint.synonyms.includes("epoch") &&
      !ageHint.synonyms.includes("age"),
    JSON.stringify(ageHint?.synonyms)
  );
  const curiousHint2 = await ok("lookupLocal", "curious");
  check(
    "lookupLocal curious: collocations empty, derivative + thesaurus synonyms",
    curiousHint2 &&
      Array.isArray(curiousHint2.phrases) &&
      curiousHint2.phrases.length === 0 &&
      curiousHint2.derivatives.some((d) => /^curiously/.test(d)) &&
      curiousHint2.synonyms.includes("strange") &&
      curiousHint2.synonyms.includes("odd") &&
      !curiousHint2.synonyms.includes("curious"),
    JSON.stringify({ derivatives: curiousHint2?.derivatives, synonyms: curiousHint2?.synonyms }).slice(0, 250)
  );

  check("create(null)", (await errCode("create", null)) === "INVALID_INPUT");
  check("create({})", (await errCode("create", {})) === "INVALID_WORD");
  check("create word 81", (await errCode("create", { word: "x".repeat(81) })) === "FIELD_TOO_LONG");
  check("create unknown key", (await errCode("create", { word: "a", foo: 1 })) === "INVALID_INPUT");
  check("create phonetic 121", (await errCode("create", { word: "a", phonetic: "p".repeat(121) })) === "FIELD_TOO_LONG");
  check("create translation number", (await errCode("create", { word: "a", translation: 5 })) === "INVALID_INPUT");
  check("create contexts string", (await errCode("create", { word: "a", contexts: "x" })) === "INVALID_INPUT");
  check("create contexts 21", (await errCode("create", { word: "a", contexts: Array.from({ length: 21 }, (_, i) => ({ text: `c${i}` })) })) === "CONTEXT_LIMIT");
  check("create context blank", (await errCode("create", { word: "a", contexts: [{ text: "   " }] })) === "INVALID_INPUT");
  check("create context unknown key", (await errCode("create", { word: "a", contexts: [{ text: "ok", extra: 1 }] })) === "INVALID_INPUT");
  check("create details string invalid", (await errCode("create", { word: "a", details: "x" })) === "INVALID_INPUT");
  check("create details unknown key invalid", (await errCode("create", { word: "a", details: { phrases: [], extra: [] } })) === "INVALID_INPUT");
  check("create details.phrases non-array invalid", (await errCode("create", { word: "a", details: { phrases: "x" } })) === "INVALID_INPUT");
  check("create details item non-string invalid", (await errCode("create", { word: "a", details: { phrases: [5] } })) === "INVALID_INPUT");
  check("create details too many items", (await errCode("create", { word: "a", details: { phrases: Array.from({ length: 21 }, (_, i) => `p${i}`) } })) === "FIELD_TOO_LONG");
  check("create details item too long", (await errCode("create", { word: "a", details: { synonyms: ["s".repeat(301)] } })) === "FIELD_TOO_LONG");
  check("create context translation non-string invalid", (await errCode("create", { word: "a", contexts: [{ text: "ok", translation: 5 }] })) === "INVALID_INPUT");
  check("invalid creates leave zero rows", (await get("SELECT count(*) AS c FROM vocabulary_cards")).c === 0);

  // create + dedupe + fill empty
  const alphaRes = await ok("create", {
    word: "Alpha",
    translation: "Alpha 100%",
    contexts: [{ text: "Alpha one." }],
  });
  check("create flags new+context", alphaRes.created === true && alphaRes.contextAdded === true);
  check("create defaults", alphaRes.card.status === "new" && alphaRes.card.ease === 2.5 && alphaRes.card.intervalDays === 0 && alphaRes.card.reps === 0 && alphaRes.card.lapses === 0 && alphaRes.card.normalizedWord === "alpha" && alphaRes.card.word === "Alpha");
  const alpha = alphaRes.card;
  const dup = await ok("create", {
    word: "  ALPHA ",
    phonetic: "phon-alpha",
    translation: "SHOULD NOT OVERWRITE",
    contexts: [{ text: "Alpha   one." }],
  });
  check("duplicate word/context dedupes", dup.created === false && dup.contextAdded === false && dup.card.id === alpha.id && dup.card.contexts.length === 1);
  check("existing card only fills empty fields", dup.card.translation === "Alpha 100%" && dup.card.phonetic === "phon-alpha");
  const alphaSrsBefore = { reps: dup.card.reps, ease: dup.card.ease, dueAt: dup.card.dueAt, status: dup.card.status };
  const addCtx = await ok("create", { word: "alpha", contexts: [{ text: "Alpha two." }] });
  check("existing card new context appended", addCtx.created === false && addCtx.contextAdded === true && addCtx.card.contexts.length === 2);
  check("new context does not touch SRS", addCtx.card.reps === alphaSrsBefore.reps && addCtx.card.ease === alphaSrsBefore.ease && addCtx.card.dueAt === alphaSrsBefore.dueAt && addCtx.card.status === alphaSrsBefore.status);

  // details + context translation persistence, merge and update
  const detailRes = await ok("create", {
    word: "detailtest",
    translation: "n. 细节测试",
    details: {
      phrases: ["detail test 细节测试", "in detail 详细地"],
      derivatives: ["detailed 详细的"],
      synonyms: ["particular"],
    },
    contexts: [{ text: "A detail test sentence.", translation: "一个细节测试句子。" }],
  });
  check(
    "create persists details + context translation",
    detailRes.created === true &&
      detailRes.card.details.phrases.length === 2 &&
      detailRes.card.details.derivatives[0] === "detailed 详细的" &&
      detailRes.card.details.synonyms[0] === "particular" &&
      detailRes.card.contexts[0].translation === "一个细节测试句子。",
    JSON.stringify(detailRes.card).slice(0, 360)
  );
  const detailDup = await ok("create", {
    word: "detailtest",
    details: { phrases: ["NEW PHRASE"], derivatives: ["NEW DERIV"], synonyms: ["NEW SYN"] },
    contexts: [{ text: "A detail test sentence." }],
  });
  check(
    "duplicate create fills only empty detail categories",
    detailDup.created === false &&
      detailDup.card.details.phrases.length === 2 &&
      detailDup.card.details.phrases[0] === "detail test 细节测试" &&
      detailDup.card.details.synonyms[0] === "particular",
    JSON.stringify(detailDup.card.details)
  );
  const detailCard = detailDup.card;
  const detailEmpty = await ok("create", { word: "detailmerge", details: { synonyms: ["first"] } });
  const detailMerged = await ok("create", {
    word: "detailmerge",
    details: { phrases: ["added phrase"], synonyms: ["SHOULD NOT REPLACE"] },
  });
  check(
    "duplicate create adds missing categories but keeps existing non-empty ones",
    detailEmpty.card.details.synonyms[0] === "first" &&
      detailMerged.card.details.synonyms.length === 1 &&
      detailMerged.card.details.synonyms[0] === "first" &&
      detailMerged.card.details.phrases[0] === "added phrase",
    JSON.stringify(detailMerged.card.details)
  );
  const detailUpd = await ok("update", detailCard.id, {
    details: { phrases: ["p2", "p2"], derivatives: [], synonyms: ["s2", "S2", " s2 "] },
  });
  check(
    "update replaces details, trims and dedupes",
    detailUpd.details.phrases.length === 1 &&
      detailUpd.details.phrases[0] === "p2" &&
      detailUpd.details.derivatives.length === 0 &&
      detailUpd.details.synonyms.length === 1 &&
      detailUpd.details.synonyms[0] === "s2",
    JSON.stringify(detailUpd.details)
  );
  const detailCleared = await ok("update", detailCard.id, { details: { phrases: [], derivatives: [], synonyms: [] } });
  check(
    "update can clear details",
    detailCleared.details.phrases.length === 0 &&
      detailCleared.details.derivatives.length === 0 &&
      detailCleared.details.synonyms.length === 0
  );
  const detailFromOldRow = await get("SELECT details FROM vocabulary_cards WHERE id = ?", [detailCard.id]);
  check(
    "details stored as JSON text in sqlite",
    typeof detailFromOldRow.details === "string" && detailFromOldRow.details.includes('"phrases"'),
    String(detailFromOldRow.details).slice(0, 120)
  );

  // concurrent create
  const conc = await Promise.all([api("create", { word: "concurrent" }), api("create", { word: "Concurrent" })]);
  check("concurrent create returns two ok", conc.every((r) => r.ok), JSON.stringify(conc.map((r) => (r.ok ? { ok: true, id: r.result.card.id } : r))));
  check("concurrent create yields one row", (await get("SELECT count(*) AS c FROM vocabulary_cards WHERE normalized_word='concurrent'")).c === 1);

  // context limit via addContext up to 20
  let lastCard = alpha;
  while (lastCard.contexts.length < 20) {
    const r = await ok("addContext", alpha.id, { text: `extra context ${lastCard.contexts.length}` });
    if (!r.contextAdded) break;
    lastCard = r.card;
  }
  check("addContext reaches 20", lastCard.contexts.length === 20);
  check("21st addContext CONTEXT_LIMIT", (await errCode("addContext", alpha.id, { text: "overflow" })) === "CONTEXT_LIMIT");
  const dupAt20 = await ok("addContext", alpha.id, { text: "extra context 1" });
  check("duplicate context at 20 still succeeds with flag false", dupAt20.contextAdded === false);
  check("addContext missing card", (await errCode("addContext", randomUUID(), { text: "x" })) === "CARD_NOT_FOUND");
  check("addContext empty text", (await errCode("addContext", alpha.id, { text: " " })) === "INVALID_INPUT");
  check("addContext long text", (await errCode("addContext", alpha.id, { text: "x".repeat(2001) })) === "FIELD_TOO_LONG");

  // findByWord
  check("findByWord normalizes", (await ok("findByWord", { word: "  ALPHA " }))?.id === alpha.id);
  check("findByWord unknown null", (await ok("findByWord", { word: "nope" })) === null);
  check("findByWord empty null", (await ok("findByWord", { word: "   " })) === null);
  check("findByWord non-string null", (await ok("findByWord", { word: 5 })) === null);
  check("get invalid null", (await ok("get", null)) === null);
  check("get unknown null", (await ok("get", randomUUID())) === null);

  // update
  await ok("create", { word: "beta", translation: "beta-cn", definition: "beta-def", contexts: [{ text: "Beta context." }] });
  const beta = await cardRow("beta");
  const upd = await ok("update", beta.id, { translation: "", definition: "beta-def-2" });
  check("update clears empty string to null and sets fields", upd.translation === null && upd.definition === "beta-def-2");
  check("rename conflict WORD_EXISTS", (await errCode("update", beta.id, { word: "alpha" })) === "WORD_EXISTS");
  const betaAfterFail = await cardRow("beta");
  check("failed rename leaves word intact", betaAfterFail && betaAfterFail.word === "beta" && (await get("SELECT count(*) AS c FROM vocabulary_cards WHERE word='beta'")).c === 1);
  check("patch SRS field rejected", (await errCode("update", beta.id, { reps: 99 })) === "INVALID_INPUT");
  check("patch unknown key rejected", (await errCode("update", beta.id, { foo: 1 })) === "INVALID_INPUT");
  check("update missing card", (await errCode("update", randomUUID(), { translation: "x" })) === "CARD_NOT_FOUND");
  await ok("create", { word: "renameme" });
  const renameRow = await cardRow("renameme");
  const renamed = await ok("update", renameRow.id, { word: "Renamed  Word" });
  check("rename recalculates normalized_word", renamed.word === "Renamed Word" && renamed.normalizedWord === "renamed word");
  const updHtml = await ok("create", { word: "xssword", translation: '<img src=x onerror="alert(1)">' });
  check("xss text stored literally", updHtml.card.translation.includes("<img"));

  // removeContext
  const gammaCtx = await ok("addContext", beta.id, { text: "beta second." });
  const ctxToRemove = gammaCtx.card.contexts[gammaCtx.card.contexts.length - 1];
  const afterRm = await ok("removeContext", beta.id, ctxToRemove.id);
  check("removeContext removes only target", afterRm.contexts.length === 1 && afterRm.contexts[0].text === "Beta context.");
  check("removeContext unknown id", (await errCode("removeContext", beta.id, randomUUID())) === "CONTEXT_NOT_FOUND");
  check("removeContext missing card", (await errCode("removeContext", randomUUID(), randomUUID())) === "CARD_NOT_FOUND");

  // statuses + list/search/filter
  const gammaRes = await ok("create", { word: "gamma", translation: "gamma-cn", contexts: [{ text: "Gamma context." }] });
  await ok("rate", beta.id, "good", "beta-good");
  await ok("rate", gammaRes.card.id, "again", "gamma-again");
  const listAll = await ok("list", { query: "", status: "all", limit: 50, offset: 0 });
  check("list total matches all rows", listAll.total === (await get("SELECT count(*) AS c FROM vocabulary_cards")).c);
  check("list status new", (await ok("list", { status: "new", limit: 50 })).cards.every((c) => c.status === "new"));
  check("list status learning", (await ok("list", { status: "learning", limit: 50 })).cards.some((c) => c.normalizedWord === "gamma") && (await ok("list", { status: "learning", limit: 50 })).cards.every((c) => c.status === "learning"));
  check("list status review", (await ok("list", { status: "review", limit: 50 })).cards.some((c) => c.normalizedWord === "beta"));
  const searchPct = await ok("list", { query: "100%", limit: 50 });
  check("search treats % literally", searchPct.cards.length === 1 && searchPct.cards[0].normalizedWord === "alpha", JSON.stringify(searchPct.cards.map((c) => c.word)));
  const searchPctBad = await ok("list", { query: "100x", limit: 50 });
  check("search 100x does not match 100%", searchPctBad.cards.length === 0);
  const paged1 = await ok("list", { limit: 2, offset: 0 });
  const paged2 = await ok("list", { limit: 2, offset: 2 });
  check("list pagination", paged1.cards.length === 2 && paged2.cards.length >= 1 && new Set([...paged1.cards, ...paged2.cards].map((c) => c.id)).size === paged1.cards.length + paged2.cards.length);
  check("list invalid limit 0", (await errCode("list", { limit: 0 })) === "INVALID_INPUT");
  check("list invalid limit 201", (await errCode("list", { limit: 201 })) === "INVALID_INPUT");
  check("list invalid limit fraction", (await errCode("list", { limit: 1.5 })) === "INVALID_INPUT");
  check("list invalid status", (await errCode("list", { status: "bad" })) === "INVALID_INPUT");
  check("list invalid params type", (await errCode("list", [])) === "INVALID_INPUT");

  // findDue
  const dueRec = await ok("findDue", { mode: "recognize", limit: 1 });
  check("findDue limit slices but dueCount is total", dueRec.cards.length <= 1 && dueRec.dueCount >= 2, JSON.stringify({ len: dueRec.cards.length, count: dueRec.dueCount }));
  const dueSpell = await ok("findDue", { mode: "spelling", limit: 50 });
  check("findDue spelling excludes cards without prompts", dueSpell.cards.every((c) => c.normalizedWord !== "concurrent" && c.normalizedWord !== "renameme"), JSON.stringify(dueSpell.cards.map((c) => c.normalizedWord)));
  check("findDue recognize includes concurrent", dueRec.dueCount > dueSpell.dueCount);
  check("findDue nextDueAt is future", dueRec.nextDueAt === null || dueRec.nextDueAt > Date.now());
  check("findDue invalid mode", (await errCode("findDue", { mode: "bad" })) === "INVALID_INPUT");
  check("findDue invalid limit", (await errCode("findDue", { limit: 101 })) === "INVALID_INPUT");

  // rate errors + idempotency
  check("rate missing card", (await errCode("rate", randomUUID(), "good")) === "CARD_NOT_FOUND");
  check("rate invalid grade", (await errCode("rate", beta.id, "easy")) === "INVALID_GRADE");
  check("rate invalid attemptId", (await errCode("rate", beta.id, "good", "a".repeat(65))) === "INVALID_INPUT");
  const concCard = await cardRow("concurrent");
  const r1 = await ok("rate", concCard.id, "good", "att-rate-1");
  const r2 = await ok("rate", concCard.id, "again", "att-rate-1");
  const concAfter = await cardRow("concurrent");
  check("rate idempotent replay same attemptId", r1.card.id === r2.card.id && (await logs(concCard.id)).length === 1 && Number(concAfter.reps) === 1 && concAfter.status === "review" && concAfter.last_grade === "good", JSON.stringify({ reps: concAfter.reps, grade: concAfter.last_grade }));
  await ok("create", { word: "concurrent2" });
  const c2 = await cardRow("concurrent2");
  const [c2a, c2b] = await Promise.all([api("rate", c2.id, "good", "same-att"), api("rate", c2.id, "good", "same-att")]);
  check("rate concurrent same attemptId one log", c2a.ok && c2b.ok && (await logs(c2.id)).length === 1 && Number((await cardRow("concurrent2")).reps) === 1, JSON.stringify({ c2a: c2a.ok ? "ok" : c2a, c2b: c2b.ok ? "ok" : c2b, logs: (await logs(c2.id)).length, row: await cardRow("concurrent2") }));
  await ok("create", { word: "undoorder" });
  const uo = await cardRow("undoorder");
  await ok("rate", uo.id, "good", "uo-1");
  const uoMid = await cardRow("undoorder");
  await ok("rate", uo.id, "again", "uo-2");
  check("two ratings create two logs", (await logs(uo.id)).length === 2);
  const undo1 = await ok("undoLastReview", uo.id);
  check("undo restores state after first rating and removes latest", undo1.undoneMode === "recognize" && Number(undo1.card.reps) === 1 && undo1.card.lastGrade === "good" && Math.abs(undo1.card.ease - 2.5) < 1e-6 && Number(undo1.card.dueAt) === Number(uoMid.due_at) && (await logs(uo.id)).length === 1, JSON.stringify({ reps: undo1.card.reps, due: undo1.card.dueAt, mid: uoMid.due_at }));
  const undo2 = await ok("undoLastReview", uo.id);
  check("second undo restores initial", undo2.card.status === "new" && undo2.card.reps === 0 && undo2.card.lastGrade === null && (await logs(uo.id)).length === 0);
  check("undo with no logs returns null", (await ok("undoLastReview", uo.id)) === null);
  check("undo missing card", (await errCode("undoLastReview", randomUUID())) === "CARD_NOT_FOUND");

  // spelling errors + idempotency + undo
  const spellerRes = await ok("create", { word: "speller", translation: "拼写者", contexts: [{ text: "She is a speller." }] });
  const speller = spellerRes.card;
  check("submitSpelling non-string INVALID_INPUT", (await errCode("submitSpelling", speller.id, 5)) === "INVALID_INPUT");
  check("submitSpelling empty EMPTY_ANSWER", (await errCode("submitSpelling", speller.id, "")) === "EMPTY_ANSWER");
  check("submitSpelling blank EMPTY_ANSWER", (await errCode("submitSpelling", speller.id, "   ")) === "EMPTY_ANSWER");
  check("submitSpelling 81 chars INVALID_ANSWER", (await errCode("submitSpelling", speller.id, "a".repeat(81))) === "INVALID_ANSWER");
  check("submitSpelling missing card", (await errCode("submitSpelling", randomUUID(), "speller")) === "CARD_NOT_FOUND");
  check("submitSpelling bad attemptId", (await errCode("submitSpelling", speller.id, "speller", "b".repeat(65))) === "INVALID_INPUT");
  check("spelling errors create no logs", (await logs(speller.id)).length === 0 && Number((await cardRow("speller")).reps) === 0);
  const spOk = await ok("submitSpelling", speller.id, "  Speller  ", "sp-1");
  check("submitSpelling correct normalization/auto-good", spOk.correct === true && spOk.card.status === "review" && Number(spOk.card.intervalDays) === 3 && Number(spOk.card.ease) === 2.5 && Number(spOk.card.reps) === 1);
  const spLogs = await logs(speller.id);
  check("spelling log fields", spLogs.length === 1 && spLogs[0].mode === "spelling" && Number(spLogs[0].correct) === 1 && spLogs[0].grade === "good" && !!spLogs[0].attempt_id);
  const spReplay = await ok("submitSpelling", speller.id, "totallywrong", "sp-1");
  check("submitSpelling replay same attemptId no-op", spReplay.correct === true && (await logs(speller.id)).length === 1 && Number((await cardRow("speller")).reps) === 1);
  const missRes = await ok("create", { word: "misspell", translation: "误拼" });
  const miss = missRes.card;
  const wrongSp = await ok("submitSpelling", miss.id, "mispell", "sp-wrong");
  const missRow = await cardRow("misspell");
  const missLogs = await logs(miss.id);
  check("submitSpelling wrong auto-again", wrongSp.correct === false && missRow.status === "learning" && Number(missRow.interval_days) === 0 && Math.abs(Number(missRow.ease) - 2.3) < 1e-6 && Number(missRow.lapses) === 1 && Number(missRow.reps) === 1 && Math.abs(Number(missRow.due_at) - (Date.now() + 600000)) < 10000);
  check("wrong answer raw text not persisted", missLogs.length === 1 && Number(missLogs[0].correct) === 0 && missLogs[0].grade === "again" && !JSON.stringify(missLogs[0]).includes("mispell"));
  const undoSp = await ok("undoLastReview", miss.id);
  check("undo spelling returns undoneMode and restores", undoSp.undoneMode === "spelling" && undoSp.card.status === "new" && Number(undoSp.card.reps) === 0 && (await logs(miss.id)).length === 0);
  await ok("create", { word: "double" });
  const dbl = await cardRow("double");
  const dblRes = await Promise.all([api("submitSpelling", dbl.id, "double", "dbl-att"), api("submitSpelling", dbl.id, "wrong", "dbl-att")]);
  check("concurrent submitSpelling same attemptId one log", dblRes.every((r) => r.ok) && (await logs(dbl.id)).length === 1 && Number((await cardRow("double")).reps) === 1, JSON.stringify({ dblRes: dblRes.map((r) => (r.ok ? { ok: true, correct: r.result.correct } : r)), logs: (await logs(dbl.id)).length, row: await cardRow("double") }));

  // remove cascade
  const betaLogsBefore = await logs(beta.id);
  check("beta has log before delete", betaLogsBefore.length >= 1);
  check("remove returns true", (await ok("remove", beta.id)) === true);
  check("remove deletes card+logs", !(await cardRow("beta")) && (await logs(beta.id)).length === 0);
  check("remove again returns false", (await ok("remove", beta.id)) === false);
  check("remove missing valid uuid false", (await ok("remove", randomUUID())) === false);
  check("remove invalid id INVALID_INPUT", (await errCode("remove", null)) === "INVALID_INPUT");

  // stats vs DB
  const stats = await ok("stats");
  const dbTotal = (await get("SELECT count(*) AS c FROM vocabulary_cards")).c;
  const dbNew = (await get("SELECT count(*) AS c FROM vocabulary_cards WHERE status='new'")).c;
  const dbLearning = (await get("SELECT count(*) AS c FROM vocabulary_cards WHERE status='learning'")).c;
  const dbReview = (await get("SELECT count(*) AS c FROM vocabulary_cards WHERE status='review'")).c;
  const dbDue = (await get("SELECT count(*) AS c FROM vocabulary_cards WHERE due_at <= ?", [Date.now()])).c;
  check("stats matches DB", stats.total === dbTotal && stats.new === dbNew && stats.learning === dbLearning && stats.review === dbReview && stats.due <= dbDue, JSON.stringify({ stats, dbTotal, dbNew, dbLearning, dbReview, dbDue }));
  const spDueCount = (await ok("findDue", { mode: "spelling", limit: 100 })).dueCount;
  check("spelling dueCount subset of stats due", spDueCount <= stats.due);

  // handler survives invalid calls
  check("handler alive after invalid calls", (await ok("stats")).total === dbTotal);
} catch (err) {
  console.error("FATAL:", err?.stack || err);
  report.fail.push(`FATAL: ${err?.message || err}`);
} finally {
  try {
    if (db) await new Promise((res) => db.close(res));
  } catch {}
  try {
    if (app) await app.close();
  } catch {}
  const dir = path.resolve("tests/vocabulary/.report");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "api.json"), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(dir, "api.log"), report.pass.concat(report.fail.map((f) => "FAIL: " + f)).join("\n"));
  console.log(`\nAPI RESULT: pass=${report.pass.length} fail=${report.fail.length}`);
  if (report.fail.length) process.exitCode = 1;
}
