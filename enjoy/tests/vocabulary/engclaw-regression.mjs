import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");
const exe =
  process.env.VOCAB_E2E_EXE ||
  "C:/Users/Administrator/AppData/Local/Programs/EnjoyEngclawLocalVocab/enjoy.exe";
const testRoot = process.env.VOCAB_REGRESSION_ROOT || "C:/e079-vocab-test/engclaw-regression";
const report = { pass: [], fail: [] };
const check = (name, cond, detail = "") => {
  if (cond) {
    report.pass.push(name);
    console.log("PASS:", name, detail || "");
  } else {
    report.fail.push(`${name}${detail ? ` :: ${detail}` : ""}`);
    console.error("FAIL:", name, detail || "");
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(testRoot, { recursive: true, force: true });
const userData = path.join(testRoot, "userData");
const library = path.join(testRoot, "EnjoyLibrary");
fs.mkdirSync(userData, { recursive: true });
fs.mkdirSync(library, { recursive: true });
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

let app;
let db;
try {
  app = await electron.launch({
    executablePath: exe,
    args: [`--user-data-dir=${path.join(testRoot, "chromium")}`],
    env,
    timeout: 60000,
  });
  const page = await app.firstWindow({ timeout: 60000 });
  await page.waitForFunction(
    () => !!window.__ENJOY_APP__?.engclaw && !!document.querySelector('a[href="#/vocabulary"]'),
    { timeout: 45000 }
  );
  await sleep(800);
  db = await new Promise((res, rej) => {
    const d = new sqlite3.Database(dbFile, (e) => (e ? rej(e) : res(d)));
  });
  const all = (sql) => new Promise((res, rej) => db.all(sql, [], (e, r) => (e ? rej(e) : res(r))));

  const status0 = await page.evaluate(() => window.__ENJOY_APP__.engclaw.getStatus());
  check(
    "regression default is Azure, local disabled, worker stopped",
    status0?.engine === "azure" && status0?.enabled === false && status0?.workerState === "stopped",
    JSON.stringify(status0)
  );
  const azureBefore = (await all("SELECT count(*) AS c FROM pronunciation_assessments"))[0].c;
  const recs = await page.evaluate(() => window.__ENJOY_APP__.recordings.findAll({ limit: 20 }));
  const target =
    recs.find((r) => (r.referenceText || "").includes("Aming")) || recs[0];
  check("regression fixture recording available", !!target?.id && recs.length > 0, JSON.stringify({ count: recs.length, id: target?.id }));

  await page.evaluate(() => window.__ENJOY_APP__.engclaw.setEnabled(true));
  let ready = null;
  const start = Date.now();
  for (let i = 0; i < 100; i++) {
    ready = await page.evaluate(() => window.__ENJOY_APP__.engclaw.getStatus());
    if (ready?.ready || ready?.workerState === "error") break;
    await sleep(300);
  }
  check(
    "regression local worker becomes ready",
    ready?.ready === true,
    JSON.stringify({ ready: ready?.ready, state: ready?.workerState, initMs: ready?.initMs, waitMs: Date.now() - start })
  );
  if (ready?.ready) {
    const rid = `vocab-reg-${Date.now()}`;
    const res = await page.evaluate(
      async ({ id, rid }) => {
        try {
          const row = await window.__ENJOY_APP__.engclaw.analyze(id, rid);
          return { ok: true, score: row.score, elapsedMs: row.elapsedMs, errors: row.result?.differences?.errors?.length };
        } catch (e) {
          return { ok: false, error: String(e?.message || e) };
        }
      },
      { id: target.id, rid }
    );
    check("regression local analyze returns score", res.ok && typeof res.score === "number" && res.score > 0 && res.score <= 100, JSON.stringify(res));
    const saved = await page.evaluate((id) => window.__ENJOY_APP__.engclaw.getAssessment(id), target.id);
    check("regression local assessment persisted separately", !!saved && saved.score === res.score, JSON.stringify({ saved: !!saved, score: saved?.score }));
    const azureAfter = (await all("SELECT count(*) AS c FROM pronunciation_assessments"))[0].c;
    check("regression Azure assessments untouched", azureAfter === azureBefore, `${azureBefore} -> ${azureAfter}`);
  }
  await page.evaluate(() => window.__ENJOY_APP__.engclaw.setEnabled(false));
  await sleep(500);
  const statusOff = await page.evaluate(() => window.__ENJOY_APP__.engclaw.getStatus());
  check("regression disable stops worker", statusOff?.enabled === false, JSON.stringify({ enabled: statusOff?.enabled, state: statusOff?.workerState }));
} catch (err) {
  console.error("FATAL", err?.stack || err);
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
  fs.writeFileSync(path.join(dir, "engclaw-regression.json"), JSON.stringify(report, null, 2));
  fs.writeFileSync(
    path.join(dir, "engclaw-regression.log"),
    report.pass.join("\n") + "\n" + report.fail.map((f) => "FAIL: " + f).join("\n")
  );
  console.log(`\nREGRESSION RESULT: pass=${report.pass.length} fail=${report.fail.length}`);
  if (report.fail.length) process.exitCode = 1;
}
