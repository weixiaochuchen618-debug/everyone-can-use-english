import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");
const exe = process.env.VOCAB_E2E_EXE || "C:/e079-vocab-out5/Enjoy-win32-x64/enjoy.exe";
const testRoot = process.env.VOCAB_MEDIA_ROOT || "C:/e079-vocab-test/media-panel";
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
const audioId = "038f5094-4e17-5f95-bc19-0d359be0aec3";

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
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e?.message || e).slice(0, 300)));
  await page.waitForFunction(
    () => !!window.__ENJOY_APP__ && !!document.querySelector('a[href="#/vocabulary"]'),
    { timeout: 45000 }
  );
  await sleep(1000);
  await page.evaluate((audioId) => {
    window.location.hash = `#/audios/${audioId}?segmentIndex=0`;
  }, audioId);
  await page.waitForFunction(
    () => /#\/audios\//.test(window.location.hash) && !!document.querySelector('[id^="word-"]'),
    { timeout: 30000 }
  );
  await sleep(800);
  report.info.url = page.url();
  const wordEls = page.locator('[id^="word-"]');
  const words = await wordEls.count();
  report.info.words = words;
  check("media caption word tokens render", words > 1, String(words));
  const tokenTexts = await wordEls.evaluateAll((els) => els.map((e) => e.querySelector(":scope > div")?.textContent?.trim() || ""));
  report.info.tokenTexts = tokenTexts.slice(0, 12);
  const pickIdx = Math.max(0, tokenTexts.findIndex((w) => /^town$/i.test(w)));
  const pickedWord = tokenTexts[pickIdx];
  report.info.pickedWord = pickedWord;
  await wordEls.nth(pickIdx).click();
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="lookup-add-vocabulary-button"]');
      return btn && btn.getAttribute("data-state") !== "loading";
    },
    { timeout: 15000 }
  );
  const addBtn = page.getByTestId("lookup-add-vocabulary-button");
  await page.screenshot({ path: path.join(testRoot, "media-panel-entry.png"), fullPage: true });
  check(
    "media translation panel shows add-to-vocabulary entry",
    (await addBtn.isVisible()) && (await addBtn.getAttribute("data-state")) === "not-added",
    JSON.stringify({ state: await addBtn.getAttribute("data-state"), text: await addBtn.innerText() })
  );
  const apiBefore = await page.evaluate(() => 0);
  await addBtn.click();
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid="lookup-add-vocabulary-button"]')?.getAttribute("data-state") === "added",
    { timeout: 10000 }
  );
  await sleep(400);

  db = await new Promise((res, rej) => {
    const d = new sqlite3.Database(dbFile, (e) => (e ? rej(e) : res(d)));
  });
  const get = (sql, params = []) =>
    new Promise((res, rej) => db.get(sql, params, (e, r) => (e ? rej(e) : res(r))));
  const normalizedPicked = (pickedWord || "").toLowerCase().replace(/[^a-z']/g, "");
  const row = await get("SELECT * FROM vocabulary_cards WHERE normalized_word = ?", [normalizedPicked]);
  report.info.row = row;
  const contexts = row ? JSON.parse(row.contexts || "[]") : [];
  check(
    "media panel add creates local card with selected word + caption context",
    !!row &&
      contexts.length === 1 &&
      /My hometown is a small town near the mountains in northwestern Hubei\./.test(contexts[0].text) &&
      contexts[0].sourceId === audioId &&
      contexts[0].sourceType === "Audio" &&
      typeof row.translation === "string" &&
      /^n\. /.test(row.translation) &&
      /[\u4e00-\u9fff]/.test(row.translation) &&
      !!row.phonetic &&
      (() => {
        try {
          const details = JSON.parse(row.details || "{}");
          return (
            Array.isArray(details.phrases) &&
            details.phrases.includes("a little town 小镇") &&
            Array.isArray(details.derivatives) &&
            details.derivatives.some((d) => /^township /.test(d)) &&
            Array.isArray(details.synonyms) &&
            details.synonyms.includes("city")
          );
        } catch {
          return false;
        }
      })(),
    JSON.stringify({ word: row?.word, translation: row?.translation, phonetic: row?.phonetic, contexts: contexts.map((c) => ({ text: c.text, sourceId: c.sourceId, sourceType: c.sourceType })) }).slice(0, 350)
  );

  // Clicking added state must not delete the card.
  await addBtn.click();
  await sleep(300);
  const row2 = await get("SELECT * FROM vocabulary_cards WHERE normalized_word = ?", [normalizedPicked]);
  check("media panel added state does not delete", !!row2 && JSON.parse(row2.contexts).length === 1);

  // Select a different word: state should refresh for the new word.
  const otherIdx = pickIdx === 0 ? 1 : 0;
  await wordEls.nth(otherIdx).click();
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="lookup-add-vocabulary-button"]');
      return btn && btn.getAttribute("data-state") !== "loading";
    },
    { timeout: 15000 }
  );
  check(
    "media panel selection change refreshes lookup state",
    (await addBtn.getAttribute("data-state")) === "not-added",
    await addBtn.getAttribute("data-state")
  );
  const newErrors = errors.filter((e) => /vocabulary|add-to/i.test(e));
  check("media panel flow has no vocabulary pageerror", newErrors.length === 0, JSON.stringify(newErrors.slice(0, 2)));
} catch (err) {
  console.error("FATAL:", err?.stack || err);
  report.fail.push(`FATAL: ${err?.message || err}`);
  try {
    if (page) {
      report.info.body = (await page.locator("body").innerText()).slice(0, 500);
      await page.screenshot({ path: path.join(testRoot, "fatal.png") });
    }
  } catch {}
} finally {
  try {
    if (db) await new Promise((res) => db.close(res));
  } catch {}
  try {
    if (app) await app.close();
  } catch {}
  const dir = path.resolve("tests/vocabulary/.report");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "media-panel.json"), JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(dir, "media-panel.log"),
    report.pass.join("\n") + "\n" + report.fail.map((f) => "FAIL: " + f).join("\n") + "\n" + JSON.stringify(report.info).slice(0, 600)
  );
  console.log(`\nMEDIA PANEL RESULT: pass=${report.pass.length} fail=${report.fail.length}`);
  if (report.fail.length) process.exitCode = 1;
}
