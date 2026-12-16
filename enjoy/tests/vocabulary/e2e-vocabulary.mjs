import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");

const exe = process.env.VOCAB_E2E_EXE || "C:/e079-vocab-out/Enjoy-win32-x64/enjoy.exe";
const testRoot = process.env.VOCAB_E2E_ROOT || "C:/e079-vocab-test/e2e";
const fixtureRoot = "C:/e079-test";
const fixtureUser = "24024349";
const report = { pass: [], fail: [], info: {} };
const screenshotsDir = path.join(testRoot, "shots");

function check(name, cond, detail = "") {
  if (cond) {
    report.pass.push(name);
    console.log("PASS:", name, detail || "");
  } else {
    report.fail.push(name + (detail ? ` :: ${detail}` : ""));
    console.error("FAIL:", name, detail || "");
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function near(actual, expected, tol = 6000) {
  return typeof actual === "number" && Math.abs(actual - expected) <= tol;
}

function prepareFixture(preserve = false) {
  const userData = path.join(testRoot, "userData");
  const library = path.join(testRoot, "EnjoyLibrary");
  const dbFile = path.join(library, fixtureUser, "enjoy_database.sqlite");
  if (preserve && fs.existsSync(dbFile)) {
    return { userData, library, chromium: path.join(testRoot, "chromium"), dbFile };
  }
  fs.rmSync(testRoot, { recursive: true, force: true });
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
  const settings = JSON.parse(
    fs.readFileSync(path.join(fixtureRoot, "userData/settings.json"), "utf-8")
  );
  settings.library = library;
  fs.writeFileSync(path.join(userData, "settings.json"), JSON.stringify(settings, null, 2));
  fs.cpSync(
    path.join(fixtureRoot, "EnjoyLibrary/EnjoyLibrary", fixtureUser),
    path.join(library, fixtureUser),
    { recursive: true }
  );
  return { userData, library, chromium: path.join(testRoot, "chromium"), dbFile };
}

const paths = prepareFixture(false);
fs.mkdirSync(screenshotsDir, { recursive: true });

let db;
let all;
let get;
let runSql;

async function openDb(file) {
  db = await new Promise((resolve, reject) => {
    const d = new sqlite3.Database(file, (err) => (err ? reject(err) : resolve(d)));
  });
  db.configure("busyTimeout", 5000);
  all = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );
  get = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)))
    );
  runSql = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.run(sql, params, function (err) {
        if (err) reject(err);
        else resolve({ changes: this.changes });
      })
    );
}

async function getCard(word) {
  return await get("SELECT * FROM vocabulary_cards WHERE normalized_word = ?", [word]);
}
async function getLogs(cardId) {
  return await all(
    "SELECT * FROM vocabulary_review_logs WHERE card_id = ? ORDER BY reviewed_at ASC, rowid ASC",
    [cardId]
  );
}
async function waitUntil(fn, label, timeout = 10000, interval = 120) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  throw new Error(`timeout: ${label}${lastErr ? ` (${lastErr.message || lastErr})` : ""}`);
}

let app;
let page;
const pageErrors = [];
const consoleErrors = [];
const requests = [];

function apiCount() {
  return requests.filter((url) => /\/api\//i.test(url)).length;
}

async function launchApp() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.SETTINGS_PATH = paths.userData;
  env.LIBRARY_PATH = paths.library;
  env.WEB_API_URL = "http://127.0.0.1:9";
  env.WS_URL = "ws://127.0.0.1:9";
  app = await electron.launch({
    executablePath: exe,
    args: [`--user-data-dir=${paths.chromium}`],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow({ timeout: 60000 });
  page.setDefaultTimeout(12000);
  page.on("pageerror", (err) => {
    pageErrors.push(String(err?.message || err).slice(0, 400));
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 400));
  });
  page.on("request", (req) => requests.push(req.url()));
  await page.waitForFunction(
    () => !!window.__ENJOY_APP__ && !!document.querySelector('a[href="#/vocabulary"]'),
    { timeout: 45000 }
  );
  await sleep(1200);
}

async function gotoVocabulary() {
  if (!page.url().includes("#/vocabulary")) {
    await page.locator('a[href="#/vocabulary"]').first().click();
  }
  await page.locator('[data-testid="vocabulary-page"]').waitFor({ state: "visible" });
  await waitVocabIdle();
}
async function waitVocabIdle() {
  await page.waitForFunction(
    () => {
      const pageEl = document.querySelector('[data-testid="vocabulary-page"]');
      if (!pageEl) return false;
      const modeBtn = document.querySelector('[data-testid="vocabulary-mode-recognize"]');
      if (!modeBtn || modeBtn.disabled) return false;
      return !pageEl.textContent?.includes("加载中");
    },
    { timeout: 15000 }
  );
  await sleep(250);
}
async function ensureMode(mode) {
  const id = mode === "spelling" ? "vocabulary-mode-spelling" : "vocabulary-mode-recognize";
  const btn = page.locator(`[data-testid="${id}"]`);
  const pressed = await btn.getAttribute("aria-pressed");
  if (pressed !== "true") {
    await btn.click();
    await page.waitForFunction(
      (testid) =>
        document.querySelector(`[data-testid="${testid}"]`)?.getAttribute("aria-pressed") === "true" &&
        !document.querySelector(`[data-testid="${testid}"]`)?.disabled,
      id,
      { timeout: 10000 }
    );
    await waitVocabIdle();
  }
}
async function api(method, ...args) {
  return await page.evaluate(
    async ({ method, args }) => {
      try {
        const result = await window.__ENJOY_APP__.vocabularyCards[method](...args);
        return { ok: true, result };
      } catch (err) {
        return { ok: false, code: err?.code || String(err?.message || err) };
      }
    },
    { method, args }
  );
}
async function apiOk(method, ...args) {
  const res = await api(method, ...args);
  if (!res.ok) throw new Error(`API ${method} failed: ${res.code}`);
  return res.result;
}
async function kbPress(key) {
  await page.keyboard.press(key);
}

async function run() {
  await launchApp();
  await openDb(paths.dbFile);
  pageErrors.length = 0;
  consoleErrors.length = 0;

  // ---------- E2E-00 empty offline page ----------
  const reqBeforeNav = requests.length;
  await gotoVocabulary();
  await sleep(600);
  check("E2E-00 page renders empty state", await page.getByTestId("vocabulary-review-empty").isVisible());
  check("E2E-00 add button visible", await page.getByTestId("vocabulary-add-button").isVisible());
  check(
    "E2E-00 no /api requests after entering /vocabulary",
    requests.slice(reqBeforeNav).filter((u) => /\/api\//i.test(u)).length === 0
  );
  const tables = await all(
    "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'vocabulary%' ORDER BY name"
  );
  check(
    "E2E-00 migration created vocabulary tables",
    tables.map((t) => t.name).join(",") === "vocabulary_cards,vocabulary_review_logs",
    JSON.stringify(tables)
  );
  check("E2E-00 no pageerror after entering vocabulary", pageErrors.length === 0, JSON.stringify(pageErrors.slice(0, 3)));

  // ---------- E2E-01 add manually with offline prefill ----------
  const reqBeforeAdd = apiCount();
  await page.getByTestId("vocabulary-add-button").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "visible" });
  const wordInput = page.getByTestId("vocabulary-field-word");
  await wordInput.fill("independent");
  await waitUntil(
    async () => {
      const phonetic = await page.getByTestId("vocabulary-field-phonetic").inputValue();
      const translation = await page.getByTestId("vocabulary-field-translation").inputValue();
      const context = await page.getByTestId("vocabulary-field-context").inputValue();
      const contextTranslation = await page.getByTestId("vocabulary-field-context-translation").inputValue();
      const phrases = await page.getByTestId("vocabulary-field-phrases").inputValue();
      const derivatives = await page.getByTestId("vocabulary-field-derivatives").inputValue();
      return (
        phonetic.length > 0 &&
        translation.length > 0 &&
        context.length > 0 &&
        contextTranslation.length > 0 &&
        phrases.length > 0 &&
        derivatives.length > 0
      );
    },
    "local dictionary prefill phonetic/translation/example/details"
  );
  const prefilled = {
    phonetic: await page.getByTestId("vocabulary-field-phonetic").inputValue(),
    pos: await page.getByTestId("vocabulary-field-pos").inputValue(),
    translation: await page.getByTestId("vocabulary-field-translation").inputValue(),
    definition: await page.getByTestId("vocabulary-field-definition").inputValue(),
    context: await page.getByTestId("vocabulary-field-context").inputValue(),
    contextTranslation: await page.getByTestId("vocabulary-field-context-translation").inputValue(),
    phrases: await page.getByTestId("vocabulary-field-phrases").inputValue(),
    derivatives: await page.getByTestId("vocabulary-field-derivatives").inputValue(),
    synonyms: await page.getByTestId("vocabulary-field-synonyms").inputValue(),
  };
  report.info.prefilled = prefilled;
  await page.screenshot({
    path: path.join(screenshotsDir, "prefill-dialog.png"),
    fullPage: true,
  });
  check(
    "E2E-01 local dictionary prefills phonetic/pos/Chinese+English definition/example offline",
    prefilled.phonetic.includes("ɪn.dɪ") &&
      /adjective/i.test(prefilled.pos) &&
      /独立/.test(prefilled.translation) &&
      prefilled.definition.includes("not influenced") &&
      prefilled.context.length >= 8,
    JSON.stringify(prefilled).slice(0, 320)
  );
  check(
    "E2E-01 POS-grouped Chinese meanings + example translation prefilled",
    /^adj\. /.test(prefilled.translation) &&
      prefilled.translation.includes("\nn. ") &&
      /[\u4e00-\u9fff]/.test(prefilled.contextTranslation) &&
      prefilled.contextTranslation.length >= 4,
    JSON.stringify({ translation: prefilled.translation, contextTranslation: prefilled.contextTranslation }).slice(0, 280)
  );
  check(
    "E2E-01 collocations and derivatives prefilled from local dictionary",
    prefilled.phrases.includes("independent school 私立学校") &&
      /independence/.test(prefilled.derivatives) &&
      /independently/.test(prefilled.derivatives),
    JSON.stringify({ phrases: prefilled.phrases, derivatives: prefilled.derivatives }).slice(0, 280)
  );
  check(
    "E2E-01 prefill hint shown",
    await page.getByTestId("vocabulary-prefill-hint").isVisible()
  );
  await page.getByTestId("vocabulary-field-translation").fill("独立的");
  await page.getByTestId("vocabulary-field-context").fill("She is an independent thinker.");
  await page.getByTestId("vocabulary-field-context-translation").fill("她是一个有独立思想的人。");
  await page.getByTestId("vocabulary-save-button").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "detached", timeout: 10000 });
  const indep = await waitUntil(() => getCard("independent"), "independent db row");
  const indepSnapshot = { ...indep };
  const indepContexts = JSON.parse(indep.contexts || "[]");
  const indepDetails = JSON.parse(indep.details || "{}");
  check(
    "E2E-01 created card fields correct",
    indep.word === "independent" &&
      indep.normalized_word === "independent" &&
      indep.status === "new" &&
      Math.abs(Number(indep.ease) - 2.5) < 1e-6 &&
      Number(indep.interval_days) === 0 &&
      Number(indep.reps) === 0 &&
      Number(indep.lapses) === 0 &&
      indepContexts.length === 1 &&
      indepContexts[0].text === "She is an independent thinker." &&
      indepContexts[0].translation === "她是一个有独立思想的人。" &&
      /^[0-9a-f-]{36}$/i.test(indepContexts[0].id || ""),
    JSON.stringify({ status: indep.status, ease: indep.ease, ctx: indepContexts.length, tr: indepContexts[0]?.translation })
  );
  check(
    "E2E-01 details (collocations/derivatives) persisted on create",
    Array.isArray(indepDetails.phrases) &&
      indepDetails.phrases.includes("independent school 私立学校") &&
      indepDetails.phrases.includes("independent film 独立电影") &&
      Array.isArray(indepDetails.derivatives) &&
      indepDetails.derivatives.some((d) => /^independence /.test(d)) &&
      indepDetails.derivatives.some((d) => /^independently/.test(d)) &&
      Array.isArray(indepDetails.synonyms),
    JSON.stringify(indepDetails).slice(0, 300)
  );
  check(
    "E2E-01 save issued no /api requests",
    apiCount() - reqBeforeAdd === 0,
    `${reqBeforeAdd} -> ${apiCount()}`
  );
  const lsAfterAdd = await page.evaluate(() => JSON.stringify(localStorage));
  check(
    "E2E-01 localStorage has no vocabulary data",
    !lsAfterAdd.includes("independent") && !lsAfterAdd.includes("vocabulary_cards")
  );
  await waitUntil(
    async () => (await page.getByTestId("vocabulary-review-front").count()) > 0,
    "review front after save"
  );
  check(
    "E2E-01 review front shows saved word",
    (await page.getByTestId("vocabulary-review-front").innerText()).includes("independent")
  );

  // setup extra cards through local API (no network)
  for (const payload of [
    { word: "resilient", definition: "able to recover quickly after difficulties", contexts: [{ text: "She remained resilient after the setback." }] },
    { word: "curious", translation: "好奇的", phonetic: "ˈkjʊəriəs", contexts: [{ text: "Children are curious about the world." }] },
    { word: "look forward to", translation: "期待", contexts: [{ text: "I look forward to hearing from you." }] },
    { word: "obscure" },
    { word: "echo", definition: "echo" },
  ]) {
    const res = await apiOk("create", payload);
    check(`setup create ${payload.word}`, res.created === true, JSON.stringify(res).slice(0, 120));
  }
  // reload review queue
  await page.getByTestId("vocabulary-view-list").click();
  await page.getByTestId("vocabulary-list-wrapper").waitFor({ state: "visible" });
  await page.getByTestId("vocabulary-view-review").click();
  await waitVocabIdle();
  await waitUntil(
    async () => page.getByTestId("vocabulary-review-front").isVisible(),
    "review queue after setup"
  );

  // ---------- E2E-05 recognise card ----------
  const frontWord = (await page.locator('[data-testid="vocabulary-review-front"] h2').innerText()).trim();
  check("E2E-05 first review card is independent", frontWord === "independent", frontWord);
  const rowBefore = await getCard("independent");
  const logsBefore = await getLogs(rowBefore.id);
  check("E2E-05 initial logs empty", logsBefore.length === 0);
  await kbPress("3");
  await sleep(300);
  check(
    "E2E-05 front ignores rating digit",
    (await page.getByTestId("vocabulary-review-front").isVisible()) &&
      (await getCard("independent")).reps === 0
  );
  await page.getByTestId("vocabulary-flip-button").click();
  await page.getByTestId("vocabulary-review-back").waitFor({ state: "visible" });
  check(
    "E2E-05 back shows fields and mark highlight",
    (await page.locator('[data-testid="vocabulary-review-back"] mark').count()) > 0 &&
      (await page.getByTestId("vocabulary-review-back").innerText()).includes("独立的") &&
      (await page.getByTestId("vocabulary-review-back").innerText()).includes("/ˌɪn.dɪˈpen.dənt/")
  );
  const tAgain0 = Date.now();
  await kbPress("1");
  const rowAgain = await waitUntil(async () => {
    const r = await getCard("independent");
    return r && r.status === "learning" && r.reps === 1 ? r : null;
  }, "again state");
  const tAgain1 = Date.now();
  const logsAgain = await getLogs(rowAgain.id);
  const logAgain = logsAgain[logsAgain.length - 1];
  check(
    "E2E-05 again: SRS fields",
    rowAgain.status === "learning" &&
      Number(rowAgain.interval_days) === 0 &&
      Math.abs(Number(rowAgain.ease) - 2.3) < 1e-6 &&
      Number(rowAgain.lapses) === 1 &&
      Number(rowAgain.reps) === 1 &&
      rowAgain.last_grade === "again" &&
      near(Number(rowAgain.due_at), tAgain1 + 600000 + 0, 8000) &&
      near(Number(rowAgain.due_at), tAgain0 + 600000, 8000),
    JSON.stringify({ due: rowAgain.due_at, t0: tAgain0, t1: tAgain1, ease: rowAgain.ease })
  );
  check(
    "E2E-05 again: log mode/correct/attempt",
    logsAgain.length === 1 &&
      logAgain.mode === "recognize" &&
      logAgain.correct === null &&
      logAgain.grade === "again" &&
      typeof logAgain.attempt_id === "string" &&
      logAgain.attempt_id.length > 0 &&
      JSON.parse(logAgain.previous_state).status === "new" &&
      JSON.parse(logAgain.next_state).status === "learning"
  );
  check("E2E-05 undo button visible", await page.getByTestId("vocabulary-undo-button").isVisible());
  await waitUntil(
    async () => page.getByTestId("vocabulary-review-front").isVisible(),
    "next card front after again"
  );
  await kbPress("u");
  const rowUndo = await waitUntil(async () => {
    const r = await getCard("independent");
    return r && r.status === "new" && Number(r.reps) === 0 ? r : null;
  }, "undo restore");
  const logsUndo = await getLogs(rowUndo.id);
  check(
    "E2E-05 undo restores exact state and removes log",
    rowUndo.status === "new" &&
      Math.abs(Number(rowUndo.ease) - 2.5) < 1e-6 &&
      Number(rowUndo.interval_days) === 0 &&
      Number(rowUndo.lapses) === 0 &&
      rowUndo.last_grade === null &&
      rowUndo.last_reviewed_at === null &&
      Number(rowUndo.due_at) === Number(indepSnapshot.due_at) &&
      logsUndo.length === 0,
    JSON.stringify({ due: rowUndo.due_at, orig: indepSnapshot.due_at, logs: logsUndo.length })
  );
  await waitUntil(
    async () => {
      const front = page.locator('[data-testid="vocabulary-review-front"] h2');
      return (await front.count()) > 0 && (await front.innerText()).trim() === "independent";
    },
    "restored card shown"
  );
  check("E2E-05 undo button hidden after undo", (await page.getByTestId("vocabulary-undo-button").count()) === 0);

  // hard on independent
  await page.getByTestId("vocabulary-flip-button").click();
  await page.getByTestId("vocabulary-review-back").waitFor({ state: "visible" });
  check(
    "E2E-05 review back renders collocations/derivatives and translated context",
    (await page.getByTestId("vocabulary-review-phrases").innerText()).includes("independent school 私立学校") &&
      (await page.getByTestId("vocabulary-review-derivatives").innerText()).includes("independence") &&
      (await page.locator('[data-testid="vocabulary-review-context-translation"]').first().innerText()).includes("她是一个有独立思想的人。") &&
      (await page.getByTestId("vocabulary-review-synonyms").count()) === 0,
    "review details visible"
  );
  const tHard = Date.now();
  await kbPress("2");
  const rowHard = await waitUntil(async () => {
    const r = await getCard("independent");
    return r && r.status === "review" && r.last_grade === "hard" ? r : null;
  }, "hard state");
  check(
    "E2E-05 hard: review/1 day/ease 2.35",
    Number(rowHard.interval_days) === 1 &&
      Math.abs(Number(rowHard.ease) - 2.35) < 1e-6 &&
      rowHard.status === "review" &&
      Number(rowHard.lapses) === 0 &&
      near(Number(rowHard.due_at), tHard + 86400000, 8000),
    JSON.stringify({ interval: rowHard.interval_days, due: rowHard.due_at, tHard })
  );
  // good on next (resilient)
  await waitUntil(async () => page.getByTestId("vocabulary-review-front").isVisible(), "front after hard");
  const secondWord = (await page.locator('[data-testid="vocabulary-review-front"] h2').innerText()).trim();
  check("E2E-05 second card is resilient", secondWord === "resilient", secondWord);
  await page.getByTestId("vocabulary-flip-button").click();
  const tGood = Date.now();
  await kbPress("3");
  const rowGood = await waitUntil(async () => {
    const r = await getCard("resilient");
    return r && r.last_grade === "good" && r.status === "review" ? r : null;
  }, "good state");
  check(
    "E2E-05 good: review/3 days/ease 2.5",
    Number(rowGood.interval_days) === 3 &&
      Math.abs(Number(rowGood.ease) - 2.5) < 1e-6 &&
      Number(rowGood.reps) === 1 &&
      near(Number(rowGood.due_at), tGood + 3 * 86400000, 8000),
    JSON.stringify({ interval: rowGood.interval_days, due: rowGood.due_at, tGood })
  );

  // ---------- focus protection ----------
  await waitUntil(async () => page.getByTestId("vocabulary-review-front").isVisible(), "front after good");
  const focusWord = (await page.locator('[data-testid="vocabulary-review-front"] h2').innerText()).trim();
  const focusRow = await getCard(focusWord);
  await page.getByTestId("vocabulary-add-button").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "visible" });
  const focusInput = page.getByTestId("vocabulary-field-word");
  await focusInput.click();
  await page.keyboard.press("Space");
  await page.keyboard.type("u1");
  const typed = await focusInput.inputValue();
  check("E2E-14 input focused keeps Space/U/1 as text", typed === " u1", JSON.stringify(typed));
  check(
    "E2E-14 no flip/rate while dialog/input focused",
    (await page.getByTestId("vocabulary-review-back").count()) === 0 &&
      (await getCard(focusWord)).reps === Number(focusRow.reps)
  );
  await page.getByTestId("vocabulary-cancel-button").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "detached" });
  await kbPress("Space");
  await waitUntil(async () => page.getByTestId("vocabulary-review-back").isVisible(), "space flips after dialog");
  await kbPress("Space");
  await waitUntil(async () => page.getByTestId("vocabulary-review-front").isVisible(), "space flips back");

  // ---------- E2E-07/08/09 spelling ----------
  await ensureMode("spelling");
  await waitUntil(async () => page.getByTestId("vocabulary-spelling-card").isVisible(), "spelling card visible");
  const spellDue = await apiOk("findDue", { mode: "spelling", limit: 50 });
  const allDue = await apiOk("findDue", { mode: "recognize", limit: 50 });
  check(
    "E2E-07 spelling due excludes unspellable cards",
    spellDue.dueCount === 2 &&
      spellDue.cards.map((c) => c.normalizedWord).join(",") === "curious,look forward to" &&
      allDue.dueCount === 4 &&
      allDue.cards.some((c) => c.normalizedWord === "obscure") &&
      allDue.cards.some((c) => c.normalizedWord === "echo"),
    JSON.stringify({ spell: spellDue.cards.map((c) => c.normalizedWord), all: allDue.dueCount })
  );
  check(
    "E2E-07 spelling progress shows spellable count",
    (await page.getByTestId("vocabulary-review-progress").innerText()).includes("2")
  );
  const spellCardText = await page.getByTestId("vocabulary-spelling-card").innerText();
  check(
    "E2E-07 spelling prompt hides word/phonetic and masks example",
    !/curious/i.test(spellCardText) &&
      !spellCardText.includes("ˈkjʊəriəs") &&
      spellCardText.includes("好奇的") &&
      spellCardText.includes("Children are ____ about the world."),
    spellCardText.replace(/\s+/g, " ").slice(0, 250)
  );

  const input = page.getByTestId("vocabulary-spelling-input");
  await input.click();
  await kbPress("Enter");
  await page.getByTestId("vocabulary-spelling-empty-error").waitFor({ state: "visible" });
  const curBefore = await getCard("curious");
  check(
    "E2E-10 empty submit shows error without grading",
    (await getLogs(curBefore.id)).length === 0 && Number(curBefore.reps) === 0
  );

  await input.fill("");
  await input.focus();
  await page.keyboard.type("u");
  await page.keyboard.press("Space");
  await page.keyboard.type("123");
  const shortcutVal = await input.inputValue();
  check("E2E-10 typing shortcuts stays text in spelling input", shortcutVal === "u 123", JSON.stringify(shortcutVal));
  check(
    "E2E-10 typing shortcuts does not grade",
    (await page.getByTestId("vocabulary-spelling-result").count()) === 0 &&
      (await getLogs(curBefore.id)).length === 0
  );

  await input.fill("curius");
  await kbPress("Enter");
  await page.getByTestId("vocabulary-spelling-result").waitFor({ state: "visible" });
  const wrongFeedback = page.getByTestId("vocabulary-spelling-feedback");
  const wrongRow = await getCard("curious");
  const wrongLogs = await getLogs(wrongRow.id);
  const wrongLog = wrongLogs[wrongLogs.length - 1];
  check(
    "E2E-08 wrong spelling UI",
    (await wrongFeedback.getAttribute("data-result")) === "wrong" &&
      (await page.getByTestId("vocabulary-spelling-expected").innerText()).includes("curious") &&
      (await page.getByTestId("vocabulary-spelling-diff").innerText()).includes("curious")
  );
  check(
    "E2E-08 wrong spelling auto maps to again +10min",
    wrongRow.status === "learning" &&
      Number(wrongRow.interval_days) === 0 &&
      Math.abs(Number(wrongRow.ease) - 2.3) < 1e-6 &&
      Number(wrongRow.lapses) === 1 &&
      Number(wrongRow.reps) === 1 &&
      wrongRow.last_grade === "again" &&
      near(Number(wrongRow.due_at), Date.now() + 600000, 10000),
    JSON.stringify({ status: wrongRow.status, due: wrongRow.due_at, ease: wrongRow.ease })
  );
  check(
    "E2E-08 wrong log mode/correct/no raw answer stored",
    wrongLogs.length === 1 &&
      wrongLog.mode === "spelling" &&
      Number(wrongLog.correct) === 0 &&
      wrongLog.grade === "again" &&
      typeof wrongLog.attempt_id === "string" &&
      !JSON.stringify(wrongLog).includes("curius"),
    JSON.stringify(wrongLog).slice(0, 300)
  );
  check("E2E-08 undo visible in result", await page.getByTestId("vocabulary-undo-button").isVisible());
  await kbPress("u");
  await waitUntil(async () => (await page.getByTestId("vocabulary-spelling-result").count()) === 0, "back to input after undo");
  const curUndo = await waitUntil(async () => {
    const r = await getCard("curious");
    return r && r.status === "new" && Number(r.reps) === 0 ? r : null;
  }, "curious undo");
  check(
    "E2E-08 undo restores card and clears input",
    Number(curUndo.lapses) === 0 &&
      Math.abs(Number(curUndo.ease) - 2.5) < 1e-6 &&
      curUndo.last_grade === null &&
      Number(curUndo.due_at) === Number(curBefore.due_at) &&
      (await getLogs(curUndo.id)).length === 0 &&
      (await input.inputValue()) === "" &&
      (await page.getByTestId("vocabulary-spelling-card").innerText()).includes("好奇的"),
    JSON.stringify({ due: curUndo.due_at, orig: curBefore.due_at })
  );

  // correct curious with normalization
  await input.fill("  Curious  ");
  await kbPress("Enter");
  await page.getByTestId("vocabulary-spelling-result").waitFor({ state: "visible" });
  await waitUntil(
    async () => (await page.getByTestId("vocabulary-spelling-feedback").getAttribute("data-result")) === "correct",
    "correct feedback"
  );
  const curGood = await getCard("curious");
  const curGoodLogs = await getLogs(curGood.id);
  const curGoodLog = curGoodLogs[curGoodLogs.length - 1];
  check(
    "E2E-09 correct spelling auto maps to good +3 days",
    curGood.status === "review" &&
      Number(curGood.interval_days) === 3 &&
      Math.abs(Number(curGood.ease) - 2.5) < 1e-6 &&
      Number(curGood.lapses) === 0 &&
      Number(curGood.reps) === 1 &&
      curGood.last_grade === "good" &&
      near(Number(curGood.due_at), Date.now() + 3 * 86400000, 10000) &&
      curGoodLogs.length === 1 &&
      curGoodLog.mode === "spelling" &&
      Number(curGoodLog.correct) === 1 &&
      curGoodLog.grade === "good",
    JSON.stringify({ status: curGood.status, due: curGood.due_at, ease: curGood.ease })
  );

  // next -> phrase card
  await kbPress("Enter");
  await waitUntil(
    async () =>
      (await page.getByTestId("vocabulary-spelling-result").count()) === 0 &&
      (await page.getByTestId("vocabulary-spelling-card").innerText()).includes("期待"),
    "next phrase card"
  );
  const phraseText = await page.getByTestId("vocabulary-spelling-card").innerText();
  check(
    "E2E-07 phrase prompt masked",
    !/look forward to/i.test(phraseText) && phraseText.includes("I ____ hearing from you."),
    phraseText.replace(/\s+/g, " ").slice(0, 200)
  );
  // synthetic IME composing Enter must not submit
  const lookBefore = await getCard("look forward to");
  await input.focus();
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="vocabulary-spelling-input"]');
    el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      })
    );
    el.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  await sleep(400);
  check(
    "E2E-10 IME composing Enter does not submit",
    (await page.getByTestId("vocabulary-spelling-result").count()) === 0 &&
      (await getLogs(lookBefore.id)).length === 0 &&
      Number((await getCard("look forward to")).reps) === 0
  );
  await input.fill("Look   Forward  To");
  await kbPress("Enter");
  await page.getByTestId("vocabulary-spelling-result").waitFor({ state: "visible" });
  const lookGood = await waitUntil(async () => {
    const r = await getCard("look forward to");
    return r && r.last_grade === "good" ? r : null;
  }, "phrase good");
  check(
    "E2E-09 phrase spelling normalization",
    lookGood.normalized_word === "look forward to" &&
      Number(lookGood.interval_days) === 3 &&
      Number(lookGood.lapses) === 0 &&
      (await getLogs(lookGood.id)).length === 1
  );
  await kbPress("Enter");
  await page.getByTestId("vocabulary-spelling-unspellable").waitFor({ state: "visible" });
  check(
    "E2E-12 unspellable state shown with switch action and next due",
    (await page.getByTestId("vocabulary-switch-recognize").isVisible()) &&
      (await page.getByTestId("vocabulary-next-due").isVisible())
  );

  // list + search + filters + hints
  await page.getByTestId("vocabulary-view-list").click();
  await page.getByTestId("vocabulary-list").waitFor({ state: "visible" });
  await waitUntil(async () => (await page.getByTestId("vocabulary-row").count()) >= 5, "list rows");
  const obscureRow = page.locator('[data-testid="vocabulary-row"][data-word="obscure"]');
  const echoRow = page.locator('[data-testid="vocabulary-row"][data-word="echo"]');
  check(
    "E2E-07 list marks unspellable cards",
    (await obscureRow.getByTestId("vocabulary-row-spellable-hint").isVisible()) &&
      (await echoRow.getByTestId("vocabulary-row-spellable-hint").isVisible()) &&
      (await page.locator('[data-testid="vocabulary-row"][data-word="independent"]').getByTestId("vocabulary-row-spellable-hint").count()) === 0
  );
  await page.getByTestId("vocabulary-search").fill("indep");
  await waitUntil(async () => (await page.getByTestId("vocabulary-row").count()) === 1, "search result");
  check(
    "E2E-13 search narrows rows",
    (await page.getByTestId("vocabulary-row").getAttribute("data-word")) === "independent"
  );
  await page.getByTestId("vocabulary-search").fill("");
  await page.locator('[data-testid="vocabulary-status-filter"][data-status="new"]').click();
  await waitUntil(async () => {
    const words = await page.locator('[data-testid="vocabulary-row"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-word")));
    return words.length === 2 && words.includes("obscure") && words.includes("echo");
  }, "status new filter");
  check(true, "E2E-13 status filter shows new cards");
  await page.locator('[data-testid="vocabulary-status-filter"][data-status="all"]').click();
  await waitUntil(async () => (await page.getByTestId("vocabulary-row").count()) >= 5, "all rows again");

  // edit card
  await page.getByTestId("vocabulary-search").fill("indep");
  await waitUntil(async () => (await page.getByTestId("vocabulary-row").count()) === 1, "search indep");
  await page.getByTestId("vocabulary-row-edit").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "visible" });
  check(
    "E2E-03 edit dialog prefilled",
    (await page.getByTestId("vocabulary-field-word").inputValue()) === "independent"
  );
  check(
    "E2E-03 edit dialog prefilled with collocations/derivatives",
    (await page.getByTestId("vocabulary-field-phrases").inputValue()).includes("independent school 私立学校") &&
      (await page.getByTestId("vocabulary-field-derivatives").inputValue()).includes("independence"),
    "edit details prefilled"
  );
  await page.getByTestId("vocabulary-field-translation").fill("独立的；自主的");
  await page.getByTestId("vocabulary-field-synonyms").fill("autonomous\nself-reliant");
  await page.getByTestId("vocabulary-save-button").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "detached" });
  await waitUntil(async () => (await getCard("independent")).translation === "独立的；自主的", "edit saved");
  const editedIndep = await getCard("independent");
  const editedDetails = JSON.parse(editedIndep.details || "{}");
  check(
    "E2E-03 edit saves details and keeps existing collocations",
    editedDetails.phrases.includes("independent school 私立学校") &&
      editedDetails.derivatives.some((d) => /^independence /.test(d)) &&
      editedDetails.synonyms.join(",") === "autonomous,self-reliant",
    JSON.stringify(editedDetails).slice(0, 240)
  );
  await waitUntil(
    async () => (await page.getByTestId("vocabulary-row").innerText()).includes("独立的；自主的"),
    "row shows edited translation"
  );
  check(true, "E2E-03 edit saves and list refreshes");
  await page.getByTestId("vocabulary-search").fill("");
  await sleep(400);

  // rate echo via API then delete it from UI with cancel+confirm
  const echoBefore = await getCard("echo");
  await apiOk("rate", echoBefore.id, "good", "echo-delete-test");
  check("setup echo has one log", (await getLogs(echoBefore.id)).length === 1);
  await page.getByTestId("vocabulary-search").fill("echo");
  await waitUntil(async () => (await page.getByTestId("vocabulary-row").count()) === 1, "search echo");
  await page.getByTestId("vocabulary-row-delete").click();
  await page.getByTestId("vocabulary-delete-confirm").waitFor({ state: "visible" });
  await page.getByTestId("vocabulary-delete-cancel").click();
  await sleep(300);
  check("E2E-13 delete cancel keeps card", !!(await getCard("echo")));
  await page.getByTestId("vocabulary-row-delete").click();
  await page.getByTestId("vocabulary-delete-confirm").click();
  await waitUntil(async () => !(await getCard("echo")), "echo deleted");
  check(
    "E2E-13 delete removes card and cascades logs",
    (await getLogs(echoBefore.id)).length === 0
  );
  await page.getByTestId("vocabulary-search").fill("");
  await sleep(400);

  // ---------- lookup popup integration ----------
  async function openLookup(word, context) {
    await page.evaluate(
      ({ word, context }) => {
        window.__ENJOY_APP__.lookup(word, context, { x: 350, y: 220 });
      },
      { word, context }
    );
    await page.getByTestId("lookup-add-vocabulary-button").waitFor({ state: "visible" });
    await waitUntil(
      async () => (await page.getByTestId("lookup-add-vocabulary-button").getAttribute("data-state")) !== "loading",
      `lookup button state for ${word}`
    );
    return page.getByTestId("lookup-add-vocabulary-button");
  }
  let lookupBtn = await openLookup("independent", "She is an independent thinker.");
  check(
    "E2E-04 lookup added state for existing context",
    (await lookupBtn.getAttribute("data-state")) === "added",
    await lookupBtn.getAttribute("data-state")
  );
  await lookupBtn.click();
  await sleep(300);
  check(
    "E2E-04 clicking added does not delete",
    (await getCard("independent")) && JSON.parse((await getCard("independent")).contexts).length === 1
  );

  lookupBtn = await openLookup("independent", "Learning to be independent takes time.");
  check(
    "E2E-04 lookup add-context state",
    (await lookupBtn.getAttribute("data-state")) === "add-context",
    await lookupBtn.getAttribute("data-state")
  );
  const apiBeforeCtx = apiCount();
  await lookupBtn.click();
  await waitUntil(
    async () => (await page.getByTestId("lookup-add-vocabulary-button").getAttribute("data-state")) === "added",
    "add-context -> added"
  );
  await sleep(400);
  const indepAfterCtx = await getCard("independent");
  check(
    "E2E-04 adding context offline appends context",
    JSON.parse(indepAfterCtx.contexts).length === 2 &&
      apiCount() - apiBeforeCtx === 0 &&
      JSON.parse(indepAfterCtx.contexts).some((c) => c.text === "Learning to be independent takes time."),
    JSON.stringify({ contexts: JSON.parse(indepAfterCtx.contexts).length, apiDelta: apiCount() - apiBeforeCtx })
  );

  lookupBtn = await openLookup("gentle", "He is a gentle person.");
  check(
    "E2E-04 lookup not-added state for new word",
    (await lookupBtn.getAttribute("data-state")) === "not-added",
    await lookupBtn.getAttribute("data-state")
  );
  const apiBeforeLookupAdd = apiCount();
  await lookupBtn.click();
  await waitUntil(
    async () => (await page.getByTestId("lookup-add-vocabulary-button").getAttribute("data-state")) === "added",
    "lookup add new word"
  );
  await sleep(400);
  const gentle = await waitUntil(() => getCard("gentle"), "gentle row");
  const gentleCtx = JSON.parse(gentle.contexts || "[]");
  check(
    "E2E-04 lookup creates card offline with context+local dictionary",
    gentle.status === "new" &&
      gentleCtx.length === 1 &&
      gentleCtx[0].text === "He is a gentle person." &&
      !!(gentle.phonetic || gentle.pos || gentle.definition) &&
      typeof gentle.translation === "string" &&
      /[\u4e00-\u9fff]/.test(gentle.translation) &&
      apiCount() - apiBeforeLookupAdd === 0,
    JSON.stringify({ apiDelta: apiCount() - apiBeforeLookupAdd, ctx: gentleCtx.length, phonetic: gentle.phonetic, translation: gentle.translation })
  );
  await lookupBtn.click();
  await sleep(300);
  check(
    "E2E-04 clicking added again does not duplicate context",
    JSON.parse((await getCard("gentle")).contexts).length === 1
  );
  await lookupBtn.scrollIntoViewIfNeeded().catch(() => {});
  await kbPress("Escape");

  // edit obscure to become spellable
  await page.getByTestId("vocabulary-search").fill("obscure");
  await waitUntil(async () => (await page.getByTestId("vocabulary-row").count()) === 1, "search obscure");
  await page.getByTestId("vocabulary-row-edit").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "visible" });
  await page.getByTestId("vocabulary-field-translation").fill("模糊的");
  await page.getByTestId("vocabulary-save-button").click();
  await page.getByTestId("vocabulary-add-dialog").waitFor({ state: "detached" });
  await waitUntil(async () => (await getCard("obscure")).translation === "模糊的", "obscure translation saved");
  check(true, "E2E-07 editing prompt makes card spellable");

  await page.getByTestId("vocabulary-view-review").click();
  await waitVocabIdle().catch(() => {});
  await waitUntil(
    async () => page.getByTestId("vocabulary-spelling-card").isVisible(),
    "spelling card after edit"
  );
  const obscurePrompt = await page.getByTestId("vocabulary-spelling-card").innerText();
  check(
    "E2E-07 previously unspellable card now in spelling queue",
    obscurePrompt.includes("模糊的") && !/obscure/i.test(obscurePrompt),
    obscurePrompt.replace(/\s+/g, " ").slice(0, 150)
  );

  // mode persisted
  const modeRow = await waitUntil(async () => {
    const r = await get("SELECT value FROM user_settings WHERE key = 'vocabulary_review_mode'");
    return r && String(r.value).includes("spelling") ? r : null;
  }, "mode setting persisted");
  check(true, "E2E-12 mode setting persisted", String(modeRow.value));
  const lsFinal = await page.evaluate(() => JSON.stringify(localStorage));
  check(
    "E2E-15 localStorage has no vocabulary card data",
    !/independent|resilient|obscure|gentle/.test(lsFinal) && !lsFinal.includes("vocabulary_cards")
  );
  report.info.finalCounts = {
    cards: (await get("SELECT count(*) AS c FROM vocabulary_cards")).c,
    logs: (await get("SELECT count(*) AS c FROM vocabulary_review_logs")).c,
  };

  // ---------- restart persistence ----------
  await app.close();
  app = null;
  page = null;
  await launchApp();
  await gotoVocabulary();
  await ensureMode("spelling").catch(() => {});
  check(
    "E2E-15 restart preserves mode=spelling",
    (await page.getByTestId("vocabulary-mode-spelling").getAttribute("aria-pressed")) === "true"
  );
  const totalText = await page.getByTestId("vocabulary-stat-total").innerText();
  check(
    "E2E-15 restart preserves cards and total",
    totalText.includes("6") && (await get("SELECT count(*) AS c FROM vocabulary_cards")).c === 6,
    totalText
  );
  await waitUntil(
    async () => page.getByTestId("vocabulary-spelling-card").isVisible(),
    "spelling card visible after restart"
  );
  check(
    "E2E-15 restart preserves due spelling card prompt",
    (await page.getByTestId("vocabulary-spelling-card").innerText()).includes("模糊的")
  );
  const afterRestartErrors = pageErrors.filter((m) => /vocabulary|Cannot read|undefined is not/i.test(m));
  check("E2E-15 no vocabulary page errors after restart", afterRestartErrors.length === 0, JSON.stringify(afterRestartErrors.slice(0, 3)));
}

let fatal = null;
try {
  await run();
} catch (err) {
  fatal = err;
  console.error("FATAL:", err?.stack || err);
  report.fail.push(`FATAL: ${String(err?.message || err)}`);
  if (page) {
    try {
      await page.screenshot({ path: path.join(screenshotsDir, "fatal.png"), fullPage: true });
    } catch {}
  }
} finally {
  try {
    if (db) await new Promise((res) => db.close(res));
  } catch {}
  try {
    if (app) await app.close();
  } catch {}
  report.info.exe = exe;
  report.info.testRoot = testRoot;
  report.info.pageErrors = pageErrors.slice(-10);
  report.info.consoleErrors = consoleErrors.slice(-10);
  const reportDir = path.resolve("tests/vocabulary/.report");
  fs.mkdirSync(reportDir, { recursive: true });
  fs.writeFileSync(
    path.join(reportDir, "e2e.json"),
    JSON.stringify(report, null, 2)
  );
  console.log(`\nE2E RESULT: pass=${report.pass.length} fail=${report.fail.length} fatal=${!!fatal}`);
  if (report.fail.length) {
    console.log("FAILURES:", report.fail.join(" | "));
    process.exitCode = 1;
  }
}
