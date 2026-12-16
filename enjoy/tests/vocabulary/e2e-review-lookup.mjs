import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");
const exe = process.env.VOCAB_E2E_EXE || "C:/e079-vocab-out13/Enjoy-win32-x64/enjoy.exe";
const testRoot = process.env.VOCAB_REVIEW_LOOKUP_ROOT || "C:/e079-vocab-test/review-lookup";
const report = { pass: [], fail: [], info: {} };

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

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.SETTINGS_PATH = userData;
env.LIBRARY_PATH = library;
env.WEB_API_URL = "http://127.0.0.1:9";
env.WS_URL = "ws://127.0.0.1:9";

const SENTENCE = "The children watched the boats in the quiet harbor.";
const DEFINITION =
  "A place where ships can shelter from storms; a safe haven for boats.";

let app;
let page;
let db;
try {
  app = await electron.launch({
    executablePath: exe,
    args: [`--user-data-dir=${path.join(testRoot, "chromium")}`],
    env,
    timeout: 60000,
  });
  page = await app.firstWindow({ timeout: 60000 });
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  const apiRequests = [];
  page.on("pageerror", (e) => pageErrors.push(String(e?.message || e).slice(0, 300)));
  page.on("request", (req) => {
    if (/\/api\//i.test(req.url())) apiRequests.push(req.url());
  });
  await page.waitForFunction(
    () => !!window.__ENJOY_APP__ && !!document.querySelector('a[href="#/vocabulary"]'),
    { timeout: 45000 }
  );
  await sleep(1000);

  db = await new Promise((res, rej) => {
    const d = new sqlite3.Database(dbFile, (e) => (e ? rej(e) : res(d)));
  });
  const get = (sql, params = []) =>
    new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const all = (sql, params = []) =>
    new Promise((res, rej) => db.all(sql, params, (e, r) => (e ? rej(e) : res(r))));

  const createResult = await page.evaluate(
    async ({ sentence, definition }) => {
      try {
        return await window.__ENJOY_APP__.vocabularyCards.create({
          word: "harbor",
          pos: "noun",
          phonetic: "ˈhɑːrbər",
          translation: "n. 港口；港湾\nv. 庇护；藏匿",
          definition,
          language: "en",
          details: { phrases: [], derivatives: [], synonyms: [] },
          contexts: [{ text: sentence, translation: "孩子们看着安静港湾里的船只。" }],
        });
      } catch (err) {
        return { error: String(err?.message || err) };
      }
    },
    { sentence: SENTENCE, definition: DEFINITION }
  );
  check(
    "fixture card harbor created",
    createResult && createResult.created === true,
    JSON.stringify(createResult).slice(0, 160)
  );
  const harbor = await get(
    "SELECT * FROM vocabulary_cards WHERE normalized_word = 'harbor'"
  );

  await page.locator('a[href="#/vocabulary"]').first().click();
  await page.getByTestId("vocabulary-page").waitFor({ state: "visible" });
  await page.waitForFunction(
    () => {
      const pageEl = document.querySelector('[data-testid="vocabulary-page"]');
      if (!pageEl || pageEl.textContent?.includes("加载中")) return false;
      const h2 = document.querySelector('[data-testid="vocabulary-review-front"] h2');
      return h2 && h2.textContent?.trim() === "harbor";
    },
    { timeout: 20000 }
  );
  report.info.frontText = (await page.getByTestId("vocabulary-review-front").innerText()).slice(0, 240);

  check(
    "review front renders clickable example words",
    (await page.locator('[data-testid="vocabulary-review-front"] [data-lookup-word="children"]').count()) === 1 &&
      (await page.locator('[data-testid="vocabulary-review-front"] [data-lookup-word="watched"]').count()) === 1
  );

  // 1) Click a word in the example sentence (front) and add it to vocabulary.
  const apiBeforeFront = apiRequests.length;
  await page.locator('[data-testid="vocabulary-review-front"] [data-lookup-word="children"]').click();
  await page.getByTestId("lookup-add-vocabulary-button").waitFor({ state: "visible" });
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="lookup-add-vocabulary-button"]');
      return btn && btn.getAttribute("data-state") !== "loading";
    },
    { timeout: 15000 }
  );
  const frontBtn = page.getByTestId("lookup-add-vocabulary-button");
  check(
    "clicking example word opens lookup popup for that word",
    (await frontBtn.isVisible()) &&
      (await frontBtn.getAttribute("data-state")) === "not-added" &&
      (await page.locator("body").innerText()).includes("children"),
    JSON.stringify({ state: await frontBtn.getAttribute("data-state"), text: await frontBtn.innerText() })
  );
  await page.screenshot({
    path: path.join(testRoot, "review-lookup-front.png"),
    fullPage: true,
  });
  check(
    "review card still on front without grading while lookup open",
    (await page.getByTestId("vocabulary-review-front").isVisible()) &&
      Number((await get("SELECT reps FROM vocabulary_cards WHERE id = ?", [harbor.id])).reps) === 0
  );
  await frontBtn.click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="lookup-add-vocabulary-button"]')?.getAttribute("data-state") === "added",
    { timeout: 10000 }
  );
  await sleep(400);
  const children = await get(
    "SELECT * FROM vocabulary_cards WHERE normalized_word = 'children'"
  );
  const childrenContexts = children ? JSON.parse(children.contexts || "[]") : [];
  check(
    "adding clicked example word creates local card with example context",
    !!children &&
      childrenContexts.length === 1 &&
      childrenContexts[0].text === SENTENCE &&
      typeof children.translation === "string" &&
      /[\u4e00-\u9fff]/.test(children.translation) &&
      !!children.phonetic &&
      apiRequests.length === apiBeforeFront,
    JSON.stringify({ contexts: childrenContexts.map((c) => c.text), translation: children?.translation, phonetic: children?.phonetic, apiDelta: apiRequests.length - apiBeforeFront }).slice(0, 340)
  );
  await page.keyboard.press("Escape");
  await sleep(400);
  await page.waitForFunction(
    () => !document.querySelector('[data-testid="lookup-add-vocabulary-button"]'),
    { timeout: 5000 }
  );
  check(
    "closing lookup keeps review card on harbor front",
    (await page.getByTestId("vocabulary-review-front").isVisible()) &&
      (await page.locator('[data-testid="vocabulary-review-front"] h2').innerText()).trim() === "harbor"
  );

  // 2) Flip and click a word in the English definition (back).
  await page.getByTestId("vocabulary-flip-button").click();
  await page.getByTestId("vocabulary-review-back").waitFor({ state: "visible" });
  check(
    "review back renders clickable definition words",
    (await page.locator('[data-testid="vocabulary-review-definition"] [data-lookup-word="shelter"]').count()) === 1 &&
      (await page.locator('[data-testid="vocabulary-review-definition"] [data-lookup-word="storms"]').count()) === 1 &&
      (await page.locator('[data-testid="vocabulary-review-back"] [data-lookup-word="watched"]').count()) === 1
  );
  const apiBeforeBack = apiRequests.length;
  await page.locator('[data-testid="vocabulary-review-definition"] [data-lookup-word="shelter"]').click();
  await page.getByTestId("lookup-add-vocabulary-button").waitFor({ state: "visible" });
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="lookup-add-vocabulary-button"]');
      return btn && btn.getAttribute("data-state") !== "loading";
    },
    { timeout: 15000 }
  );
  const backBtn = page.getByTestId("lookup-add-vocabulary-button");
  check(
    "clicking definition word opens lookup popup for that word",
    (await backBtn.isVisible()) && (await backBtn.getAttribute("data-state")) === "not-added",
    JSON.stringify({ state: await backBtn.getAttribute("data-state"), text: await backBtn.innerText() })
  );
  await page.screenshot({
    path: path.join(testRoot, "review-lookup-back.png"),
    fullPage: true,
  });
  await backBtn.click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="lookup-add-vocabulary-button"]')?.getAttribute("data-state") === "added",
    { timeout: 10000 }
  );
  await sleep(400);
  const shelter = await get(
    "SELECT * FROM vocabulary_cards WHERE normalized_word = 'shelter'"
  );
  const shelterContexts = shelter ? JSON.parse(shelter.contexts || "[]") : [];
  check(
    "adding clicked definition word creates local card with definition context",
    !!shelter &&
      shelterContexts.length === 1 &&
      shelterContexts[0].text === DEFINITION &&
      typeof shelter.translation === "string" &&
      /[\u4e00-\u9fff]/.test(shelter.translation) &&
      apiRequests.length === apiBeforeBack,
    JSON.stringify({ contexts: shelterContexts.map((c) => c.text), translation: shelter?.translation, apiDelta: apiRequests.length - apiBeforeBack }).slice(0, 340)
  );
  await page.keyboard.press("Escape");
  await sleep(400);

  const harborAfter = await get("SELECT * FROM vocabulary_cards WHERE id = ?", [harbor.id]);
  const harborLogs = await all(
    "SELECT * FROM vocabulary_review_logs WHERE card_id = ?",
    [harbor.id]
  );
  check(
    "review card harbor remains ungraded with original data after lookups",
    (await page.getByTestId("vocabulary-review-back").isVisible()) &&
      Number(harborAfter.reps) === 0 &&
      harborLogs.length === 0 &&
      harborAfter.details === harbor.details &&
      JSON.parse(harborAfter.contexts).length === 1,
    JSON.stringify({ reps: harborAfter.reps, logs: harborLogs.length })
  );
  const vocabErrors = pageErrors.filter((m) =>
    /vocabulary|lookup|Cannot read|undefined is not/i.test(m)
  );
  check(
    "review lookup flow has no vocabulary page errors",
    vocabErrors.length === 0,
    JSON.stringify(vocabErrors.slice(0, 3))
  );
} catch (err) {
  report.fail.push(`FATAL: ${String(err?.message || err)}`);
  console.error("FATAL:", err?.stack || err);
} finally {
  if (db) await new Promise((resolve) => db.close(() => resolve()));
  if (app) await app.close().catch(() => {});
  fs.mkdirSync(path.join(testRoot, "shots"), { recursive: true });
  for (const name of ["review-lookup-front.png", "review-lookup-back.png"]) {
    const src = path.join(testRoot, name);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(testRoot, "shots", name));
  }
  fs.mkdirSync(path.resolve("tests/vocabulary/.report"), { recursive: true });
  fs.writeFileSync(
    path.resolve("tests/vocabulary/.report/review-lookup.json"),
    JSON.stringify(report, null, 2)
  );
  console.log(`\nREVIEW LOOKUP RESULT: pass=${report.pass.length} fail=${report.fail.length}`);
  if (report.fail.length > 0) process.exitCode = 1;
}
