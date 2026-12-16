import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Sequelize } from "sequelize";

const require = createRequire(import.meta.url);
const sqlite3 = require("sqlite3");
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "../..");
const migrationPath = path.join(
  root,
  "src/main/db/migrations/1733000000000-create-vocabulary-cards.js"
);
const detailsMigrationPath = path.join(
  root,
  "src/main/db/migrations/1733000000001-add-vocabulary-card-details.js"
);

const sourceRoot = process.env.VOCAB_MIGRATION_SOURCE || "C:/e079-test/EnjoyLibrary/EnjoyLibrary";
const workRoot = process.env.VOCAB_MIGRATION_WORK || "C:/e079-vocab-test/migration";
const userIds = ["24024349", "26028628"];
const report = { pass: [], fail: [], info: {} };

function check(cond, name, detail = "") {
  if (cond) {
    report.pass.push(name);
    console.log("PASS:", name, detail || "");
  } else {
    report.fail.push(`${name}${detail ? ` :: ${detail}` : ""}`);
    console.error("FAIL:", name, detail || "");
  }
}

function openDb(file) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(file, (err) => (err ? reject(err) : resolve(db)));
  });
}
function all(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}
function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
}
function close(db) {
  return new Promise((resolve) => db.close(() => resolve()));
}
async function tableNames(db) {
  const rows = await all(
    db,
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
  );
  return rows.map((r) => r.name);
}
async function snapshotOldTables(db) {
  const ignored = new Set(["SequelizeMeta", "vocabulary_cards", "vocabulary_review_logs"]);
  const names = (await tableNames(db)).filter((n) => !ignored.has(n));
  const snap = {};
  for (const name of names) {
    const rows = await all(db, `SELECT * FROM "${name}"`);
    rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    snap[name] = {
      count: rows.length,
      hash: crypto.createHash("sha256").update(JSON.stringify(rows)).digest("hex"),
    };
  }
  return snap;
}
async function pragma(db, table, key) {
  return await all(db, `PRAGMA ${key}("${table}")`);
}
async function indexNames(db, table) {
  const rows = await all(db, `PRAGMA index_list("${table}")`);
  return rows.map((r) => ({ name: r.name, unique: r.unique }));
}

fs.mkdirSync(workRoot, { recursive: true });
const migration = await import(pathToFileURL(migrationPath).href);
const detailsMigration = await import(
  pathToFileURL(detailsMigrationPath).href
);

for (const userId of userIds) {
  const src = path.join(sourceRoot, userId, "enjoy_database.sqlite");
  check(fs.existsSync(src), `fixture exists: ${userId}`, src);
  if (!fs.existsSync(src)) continue;

  const dir = path.join(workRoot, userId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const copied = path.join(dir, "enjoy_database.sqlite");
  fs.copyFileSync(src, copied);

  const db = await openDb(copied);
  const before = await snapshotOldTables(db);
  report.info[`${userId}_before`] = before;

  // Direct migration up/down on the copy via Sequelize queryInterface.
  const sequelize = new Sequelize({
    dialect: "sqlite",
    storage: copied,
    logging: false,
  });
  const qi = sequelize.getQueryInterface();

  await migration.up({ context: qi });
  let tables = await tableNames(db);
  check(
    tables.includes("vocabulary_cards") && tables.includes("vocabulary_review_logs"),
    `migration up creates both tables: ${userId}`
  );
  const cardCols = (await pragma(db, "vocabulary_cards", "table_info")).map((c) => c.name);
  const logCols = (await pragma(db, "vocabulary_review_logs", "table_info")).map((c) => c.name);
  for (const col of [
    "id", "word", "normalized_word", "language", "phonetic", "pos",
    "translation", "definition", "contexts", "status", "ease",
    "interval_days", "due_at", "reps", "lapses", "last_grade",
    "last_reviewed_at", "created_at", "updated_at",
  ]) {
    check(cardCols.includes(col), `vocabulary_cards has column ${col}: ${userId}`);
  }
  await detailsMigration.up({ context: qi });
  const cardColsAfterDetails = (
    await pragma(db, "vocabulary_cards", "table_info")
  ).map((c) => c.name);
  check(
    cardColsAfterDetails.includes("details"),
    `details migration adds vocabulary_cards.details: ${userId}`
  );
  // Idempotent up (partial upgrade / retried migration) should be a no-op.
  await detailsMigration.up({ context: qi });
  check(
    (await pragma(db, "vocabulary_cards", "table_info")).some(
      (c) => c.name === "details"
    ),
    `details migration up is idempotent: ${userId}`
  );
  for (const col of [
    "id", "card_id", "grade", "mode", "correct", "attempt_id",
    "reviewed_at", "previous_state", "next_state", "created_at",
  ]) {
    check(logCols.includes(col), `vocabulary_review_logs has column ${col}: ${userId}`);
  }
  const cardIdx = await indexNames(db, "vocabulary_cards");
  const logIdx = await indexNames(db, "vocabulary_review_logs");
  check(
    cardIdx.some((i) => i.name === "vocabulary_cards_language_normalized_word_unique" && i.unique),
    `unique card index exists: ${userId}`
  );
  check(
    cardIdx.some((i) => i.name === "vocabulary_cards_status_due_at") &&
      cardIdx.some((i) => i.name === "vocabulary_cards_due_at"),
    `card lookup indexes exist: ${userId}`
  );
  check(
    logIdx.some((i) => i.name === "vocabulary_review_logs_card_id_attempt_id_unique" && i.unique),
    `unique log attempt index exists: ${userId}`
  );

  const afterUp = await snapshotOldTables(db);
  check(
    JSON.stringify(before) === JSON.stringify(afterUp),
    `old tables unchanged after up: ${userId}`
  );

  // Constraint probes.
  const now = Date.now();
  await run(
    db,
    "INSERT INTO vocabulary_cards (id, word, normalized_word, language, contexts, status, ease, interval_days, due_at, reps, lapses, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ["00000000-0000-4000-8000-000000000001", "Alpha", "alpha", "en", "[]", "new", 2.5, 0, now, 0, 0, new Date().toISOString(), new Date().toISOString()]
  );
  let dupFailed = false;
  try {
    await run(
      db,
      "INSERT INTO vocabulary_cards (id, word, normalized_word, language, contexts, status, ease, interval_days, due_at, reps, lapses, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      ["00000000-0000-4000-8000-000000000002", "ALPHA", "alpha", "en", "[]", "new", 2.5, 0, now, 0, 0, new Date().toISOString(), new Date().toISOString()]
    );
  } catch {
    dupFailed = true;
  }
  check(dupFailed, `unique (language, normalized_word) enforced: ${userId}`);

  await run(
    db,
    "INSERT INTO vocabulary_review_logs (id, card_id, grade, mode, correct, attempt_id, reviewed_at, previous_state, next_state, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ["00000000-0000-4000-8000-000000000011", "00000000-0000-4000-8000-000000000001", "good", "recognize", null, null, now, "{}", "{}", new Date().toISOString()]
  );
  await run(
    db,
    "INSERT INTO vocabulary_review_logs (id, card_id, grade, mode, correct, attempt_id, reviewed_at, previous_state, next_state, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ["00000000-0000-4000-8000-000000000012", "00000000-0000-4000-8000-000000000001", "again", "recognize", null, null, now, "{}", "{}", new Date().toISOString()]
  );
  let nullAttemptsOk = true;
  try {
    const cnt = await all(
      db,
      "SELECT count(*) AS c FROM vocabulary_review_logs WHERE attempt_id IS NULL"
    );
    nullAttemptsOk = cnt[0].c === 2;
  } catch {
    nullAttemptsOk = false;
  }
  check(nullAttemptsOk, `multiple NULL attempt_id allowed: ${userId}`);

  await run(
    db,
    "INSERT INTO vocabulary_review_logs (id, card_id, grade, mode, correct, attempt_id, reviewed_at, previous_state, next_state, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ["00000000-0000-4000-8000-000000000013", "00000000-0000-4000-8000-000000000001", "good", "spelling", 1, "attempt-1", now, "{}", "{}", new Date().toISOString()]
  );
  let dupAttemptFailed = false;
  try {
    await run(
      db,
      "INSERT INTO vocabulary_review_logs (id, card_id, grade, mode, correct, attempt_id, reviewed_at, previous_state, next_state, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      ["00000000-0000-4000-8000-000000000014", "00000000-0000-4000-8000-000000000001", "good", "spelling", 1, "attempt-1", now, "{}", "{}", new Date().toISOString()]
    );
  } catch {
    dupAttemptFailed = true;
  }
  check(dupAttemptFailed, `unique (card_id, attempt_id) enforced: ${userId}`);

  await run(db, "DELETE FROM vocabulary_review_logs WHERE card_id = ?", ["00000000-0000-4000-8000-000000000001"]);
  await run(db, "DELETE FROM vocabulary_cards WHERE id = ?", ["00000000-0000-4000-8000-000000000001"]);

  await detailsMigration.down({ context: qi });
  check(
    !(await pragma(db, "vocabulary_cards", "table_info")).some(
      (c) => c.name === "details"
    ),
    `details migration down removes column: ${userId}`
  );
  await migration.down({ context: qi });
  tables = await tableNames(db);
  check(
    !tables.includes("vocabulary_cards") && !tables.includes("vocabulary_review_logs"),
    `migration down drops only new tables: ${userId}`
  );
  const afterDown = await snapshotOldTables(db);
  check(
    JSON.stringify(before) === JSON.stringify(afterDown),
    `old tables unchanged after down: ${userId}`
  );

  await migration.up({ context: qi });
  await detailsMigration.up({ context: qi });
  tables = await tableNames(db);
  check(
    tables.includes("vocabulary_cards") &&
      tables.includes("vocabulary_review_logs") &&
      (await pragma(db, "vocabulary_cards", "table_info")).some(
        (c) => c.name === "details"
      ),
    `migration re-up with details succeeds: ${userId}`
  );
  const afterReUp = await snapshotOldTables(db);
  check(
    JSON.stringify(before) === JSON.stringify(afterReUp),
    `old tables unchanged after re-up: ${userId}`
  );

  await sequelize.close();
  await close(db);
}

report.info.workRoot = workRoot;
fs.mkdirSync(path.join(root, "tests/vocabulary/.report"), { recursive: true });
fs.writeFileSync(
  path.join(root, "tests/vocabulary/.report/migration.json"),
  JSON.stringify(report, null, 2)
);
console.log(`\nMIGRATION GATE: pass=${report.pass.length} fail=${report.fail.length}`);
if (report.fail.length > 0) process.exit(1);
