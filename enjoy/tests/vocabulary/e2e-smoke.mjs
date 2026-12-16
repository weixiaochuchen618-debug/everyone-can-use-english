import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { _electron as electron } from "playwright-core";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");

const exe = process.env.VOCAB_E2E_EXE || "C:/e079-vocab-out/Enjoy-win32-x64/enjoy.exe";
const testRoot = process.env.VOCAB_E2E_ROOT || "C:/e079-vocab-test/smoke";
const fixtureUser = "24024349";
const fixtureRoot = "C:/e079-test";

function prepareFixture() {
  fs.rmSync(testRoot, { recursive: true, force: true });
  const userData = path.join(testRoot, "userData");
  const library = path.join(testRoot, "EnjoyLibrary");
  fs.mkdirSync(userData, { recursive: true });
  fs.mkdirSync(library, { recursive: true });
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
  return {
    userData,
    library,
    chromium: path.join(testRoot, "chromium"),
    dbFile: path.join(library, fixtureUser, "enjoy_database.sqlite"),
  };
}

const paths = prepareFixture();
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
env.SETTINGS_PATH = paths.userData;
env.LIBRARY_PATH = paths.library;
env.WEB_API_URL = "http://127.0.0.1:9";
env.WS_URL = "ws://127.0.0.1:9";

const app = await electron.launch({
  executablePath: exe,
  args: [`--user-data-dir=${paths.chromium}`],
  env,
  timeout: 60000,
});
const page = await app.firstWindow({ timeout: 60000 });
const errors = [];
page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push("CONSOLE " + m.text().slice(0, 300));
});
try {
  await page.waitForFunction(
    () => !!window.__ENJOY_APP__ && !!document.querySelector('a[href="#/vocabulary"]'),
    { timeout: 45000 }
  );
  await page.waitForTimeout(1500);
  console.log("BOOT URL", page.url().split("#")[1]);
  await page.locator('a[href="#/vocabulary"]').first().click();
  await page.waitForTimeout(3000);
  console.log("AFTER NAV URL", page.url());
  console.log("ERRORS EARLY", JSON.stringify(errors.slice(0, 10)));
  console.log("BODY EARLY", (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, 800));
  await page.waitForSelector('[data-testid="vocabulary-page"]', { timeout: 20000 });
  await page.waitForTimeout(1000);
  const body = await page.locator('[data-testid="vocabulary-page"]').innerText();
  console.log("PAGE TEXT", body.replace(/\s+/g, " ").slice(0, 500));
  const state = await page.evaluate(() => ({
    empty: !!document.querySelector('[data-testid="vocabulary-review-empty"]'),
    card: !!document.querySelector('[data-testid="vocabulary-review-card"]'),
    done: !!document.querySelector('[data-testid="vocabulary-review-done"]'),
    loadingDisabled: document.querySelector('[data-testid="vocabulary-mode-recognize"]')?.disabled,
    error: document.querySelector('[data-testid="vocabulary-error"]')?.textContent,
  }));
  console.log("STATE", JSON.stringify(state));
  const db = await new Promise((res, rej) => {
    const d = new sqlite3.Database(paths.dbFile, (err) => (err ? rej(err) : res(d)));
  });
  const tables = await new Promise((res, rej) =>
    db.all("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'vocabulary%'", (e, r) =>
      e ? rej(e) : res(r)
    )
  );
  console.log("TABLES", JSON.stringify(tables));
  await new Promise((res) => db.close(res));
  console.log("ERRORS", JSON.stringify(errors.slice(0, 10)));
  await page.screenshot({ path: path.join(testRoot, "smoke.png") });
} finally {
  await app.close();
}
