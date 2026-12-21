// E2E: playback mode determines recording + assessment reference text.
// - "play single" records against the selected segment.
// - "play all" records against the full text (referenceId -1) and shows up
//   under the full-text recordings bucket, evaluable by the local engine.
//
// Run: node tests/e2e-play-mode-recording.mjs
// (uses isolated library/settings under C:/e079-test created for this test)
import { _electron as electron } from "playwright-core";
import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

const ROOT = process.cwd();
const EXE =
  process.env.PLAY_MODE_EXE ||
  "C:/e079-playmode-out/Enjoy-win32-x64/enjoy.exe";
const LIB = "C:/e079-test/playmode/EnjoyLibrary";
const DB = path.join(LIB, "26028628", "enjoy_database.sqlite");
const SETTINGS_DIR = "C:/e079-test/userData-playmode";
const AUDIO_ID = "d8b3103d-a9d4-5b9a-b883-621f7cb875f3";
const SEGMENT_INDEX = 1;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const query = (sql, ...args) => {
  const db = new DatabaseSync(DB, { readOnly: true });
  try {
    return db.prepare(sql).all(...args);
  } finally {
    db.close();
  }
};

let checks = 0;
const failures = [];
const check = (name, cond, detail = "") => {
  checks += 1;
  if (cond) {
    console.log(`PASS ${name}`);
  } else {
    failures.push(name);
    console.log(`FAIL ${name} ${detail}`);
  }
};

const trRow = query(
  "select result from transcriptions where target_id = ?",
  AUDIO_ID
)[0];
if (!trRow) throw new Error("test library missing transcription");
const timeline = JSON.parse(trRow.result).timeline;
const fullText = timeline.map((s) => s.text).join("\n");
const singleText = timeline[SEGMENT_INDEX].text;
console.log(
  `timeline: ${timeline.length} sentences, fullText ${fullText.length} chars`
);

async function waitFor(label, fn, timeout = 30000, interval = 300) {
  const t0 = Date.now();
  let lastErr;
  while (Date.now() - t0 < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) {
      lastErr = err;
    }
    await sleep(interval);
  }
  throw new Error(
    `timeout waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`
  );
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;
env.SETTINGS_PATH = SETTINGS_DIR;
env.LIBRARY_PATH = LIB;
env.WEB_API_URL = "http://127.0.0.1:9";
env.WS_URL = "ws://127.0.0.1:9";

const app = await electron.launch({
  executablePath: EXE,
  args: [
    "--user-data-dir=C:/e079-test/chromium-playmode",
    "--use-fake-ui-for-media-stream",
    "--use-fake-device-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
  ],
  env,
  timeout: 60000,
});
const page = await app.firstWindow({ timeout: 60000 });
page.on("console", (m) => {
  if (m.type() === "error") console.log("[renderer-error]", m.text().slice(0, 200));
});
await page.waitForFunction(() => Boolean(window.__ENJOY_APP__), null, {
  timeout: 30000,
});
await page.waitForTimeout(1000);

// wait for local engine
let st = await page.evaluate(() => window.__ENJOY_APP__.engclaw.getStatus());
console.log("engclaw initial", st.engine, st.enabled, st.workerState);
if (!st.enabled) {
  await page.evaluate(() => window.__ENJOY_APP__.engclaw.setEnabled(true));
}
let ready = false;
const tReady = Date.now();
for (let i = 0; i < 240; i++) {
  st = await page.evaluate(() => window.__ENJOY_APP__.engclaw.getStatus());
  if (st.ready) {
    ready = true;
    break;
  }
  if (st.workerState === "error") break;
  await page.waitForTimeout(500);
}
console.log("engclaw ready", ready, "state", st.workerState, "waitMs", Date.now() - tReady);
if (!ready) {
  console.log("NOT_READY", JSON.stringify(st));
  await app.close();
  process.exit(1);
}

// Let the fake microphone produce a different tone for every recording.
// The app de-duplicates recordings by audio md5, and the Chromium fake device
// would otherwise return byte-identical audio for two recordings, making a
// second recording resolve to the first recording's row.
await page.evaluate(() => {
  const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  let count = 0;
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    try {
      count += 1;
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      osc.frequency.value = 260 + count * 97;
      const gain = ctx.createGain();
      gain.gain.value = 0.08;
      const dest = ctx.createMediaStreamDestination();
      osc.connect(gain).connect(dest);
      osc.start();
      await ctx.resume().catch(() => {});
      const stream = dest.stream;
      stream.getTracks().forEach((track) => {
        track.addEventListener("ended", () => {
          try { osc.stop(); ctx.close(); } catch {}
        });
      });
      return stream;
    } catch {
      return original(constraints);
    }
  };
});

// open audio at segment #2
await page.evaluate(
  ({ id, index }) => {
    window.location.hash = `#/audios/${id}?segmentIndex=${index}`;
  },
  { id: AUDIO_ID, index: SEGMENT_INDEX }
);
await page.waitForSelector(`#segment-${SEGMENT_INDEX}`, { timeout: 30000 });
await page.waitForTimeout(1800);

const recordOnce = async (ms = 1500) => {
  const btn = page.locator("#media-record-button");
  await btn.waitFor({ state: "visible", timeout: 10000 });
  await btn.click();
  // While recording, the finish button (green) reuses the same id.
  await page.waitForFunction(
    () => {
      const el = document.querySelector("#media-record-button");
      return Boolean(el && /bg-green-500/.test(el.className));
    },
    null,
    { timeout: 10000 }
  );
  await page.waitForTimeout(ms);
  await page.locator("#media-record-button").click();
  await page.waitForTimeout(900);
};

// ---------- 1) single-sentence mode ----------
const singleBaseline = query(
  "select count(*) c from recordings where target_id = ? and reference_id = ?",
  AUDIO_ID,
  SEGMENT_INDEX
)[0].c;
await recordOnce();
const singleRow = await waitFor(
  "single recording saved",
  () => {
    const rows = query(
      "select * from recordings where target_id = ? and reference_id = ? order by created_at desc",
      AUDIO_ID,
      SEGMENT_INDEX
    );
    return rows.length > singleBaseline ? rows[0] : null;
  },
  20000
);
check(
  "single: reference_text equals selected segment",
  singleRow.reference_text === singleText,
  JSON.stringify({ got: (singleRow.reference_text || "").slice(0, 80), want: singleText.slice(0, 80) })
);
check(
  "single: recording has audio duration",
  (singleRow.duration || 0) >= 800,
  `duration=${singleRow.duration}`
);
console.log(
  "single recording",
  singleRow.id,
  "refId",
  singleRow.reference_id,
  "dur",
  singleRow.duration,
  "refChars",
  (singleRow.reference_text || "").length
);

// ---------- 2) play-all mode ----------
await page.locator('[data-testid="media-play-mode-trigger"]').click();
await page.waitForTimeout(250);
await page.locator('[data-testid="media-play-mode-all"]').click();
await page.waitForTimeout(700);

// open "my recordings" tab: header should switch to full-text scope
await page
  .locator('[role="tab"]', { hasText: "我的练习" })
  .first()
  .click()
  .catch(() => {});
await page.waitForTimeout(500);
let scopeText = "";
const scope = page.locator('[data-testid="media-recordings-scope"]');
if (await scope.count()) scopeText = (await scope.first().innerText()).trim();
const bodyAllText = await page.locator("body").innerText();
check(
  "all: recordings scope shows full-text label or hint",
  scopeText === "全文" || bodyAllText.includes("全文还没有练习过"),
  `scope=${JSON.stringify(scopeText)}`
);

const fullBaseline = query(
  "select count(*) c from recordings where target_id = ? and reference_id = -1",
  AUDIO_ID
)[0].c;
await recordOnce();
const fullRow = await waitFor(
  "full-text recording saved",
  () => {
    const rows = query(
      "select * from recordings where target_id = ? and reference_id = -1 order by created_at desc",
      AUDIO_ID
    );
    return rows.length > fullBaseline ? rows[0] : null;
  },
  20000
);
check(
  "all: reference_id is -1 (full-text bucket)",
  Number(fullRow.reference_id) === -1,
  `got=${fullRow.reference_id}`
);
check(
  "all: reference_text equals the whole transcription text",
  fullRow.reference_text === fullText,
  `gotLen=${(fullRow.reference_text || "").length} wantLen=${fullText.length}`
);
check(
  "all: reference_text contains first and last sentence",
  fullRow.reference_text.startsWith(timeline[0].text) &&
    fullRow.reference_text.endsWith(timeline[timeline.length - 1].text)
);
check(
  "all: recording has audio duration",
  (fullRow.duration || 0) >= 800,
  `duration=${fullRow.duration}`
);
console.log(
  "full recording",
  fullRow.id,
  "refId",
  fullRow.reference_id,
  "dur",
  fullRow.duration,
  "refChars",
  (fullRow.reference_text || "").length
);

// It should be listed in the full-text recordings UI and become current.
const rowsInList = page.locator(
  '[data-testid="media-recordings-result"] .cursor-pointer'
);
await waitFor("full recording listed in UI", async () => (await rowsInList.count()) >= 1, 15000);
check("all: full recording appears in my recordings list", (await rowsInList.count()) >= 1);
await page.waitForTimeout(500);
await page.screenshot({ path: path.resolve(ROOT, "tests/ui-playmode-all.png") });

// ---------- 3) full-text local assessment ----------
const t0 = Date.now();
await page.keyboard.press("a");
await waitFor(
  "assessment panel opened",
  async () =>
    (await page.locator('[data-testid="engclaw-local-analyzing"]').count()) > 0 ||
    (await page.locator('[data-testid="engclaw-local-result"]').count()) > 0 ||
    (await page.locator("[data-testid=engclaw-local-result]").count()) > 0,
  15000
);
await page.waitForSelector('[data-testid="engclaw-local-result"]', {
  timeout: 240000,
});
console.log("ANALYZE_MS", Date.now() - t0);
await page.screenshot({ path: path.resolve(ROOT, "tests/ui-playmode-all-result.png") });

const assess = query(
  "select * from engclaw_assessments where recording_id = ?",
  fullRow.id
)[0];
check("all: assessment row saved for full recording", Boolean(assess));
if (assess) {
  const result = JSON.parse(assess.result);
  const expectedWords = result.differences.expected_words || [];
  check(
    "all: assessment reference_text is the full text",
    assess.reference_text === fullText,
    `gotLen=${(assess.reference_text || "").length} wantLen=${fullText.length}`
  );
  check(
    "all: expected_words covers all sentences",
    expectedWords.length >= timeline.length &&
      expectedWords.includes("melon") &&
      expectedWords.includes("nature"),
    `count=${expectedWords.length}`
  );
  console.log(
    "assessment",
    "score",
    assess.score,
    "expectedWords",
    expectedWords.length,
    "wer",
    assess.word_error_rate,
    "elapsedMs",
    assess.elapsed_ms
  );
}
const resultText = await page
  .locator('[data-testid="engclaw-local-result"]')
  .innerText();
check(
  "all: result UI shows words from first and last sentences",
  /Melon/i.test(resultText) && /nature/i.test(resultText),
  resultText.slice(0, 120).replace(/\n/g, " ")
);

// ---------- 4) switch back to single mode ----------
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(400);
const trigger = page.locator('[data-testid="media-play-mode-trigger"]');
if (await trigger.count()) {
  await trigger.click();
  await page.waitForTimeout(250);
  await page.locator('[data-testid="media-play-mode-single"]').click();
  await page.waitForTimeout(700);
  const scopeAfter = page.locator('[data-testid="media-recordings-scope"]');
  const textAfter = (await scopeAfter.count())
    ? (await scopeAfter.first().innerText()).trim()
    : "";
  check(
    "single: switching back restores segment scope",
    textAfter.startsWith("#"),
    `scope=${JSON.stringify(textAfter)}`
  );
  // after switching back, a new recording should again use the selected
  // segment (not the full text) as its reference.
  const beforeIds = new Set(
    query("select id from recordings where target_id = ?", AUDIO_ID).map((r) => r.id)
  );
  await recordOnce();
  const row2 = await waitFor(
    "single recording after switching back",
    () => {
      const rows = query(
        "select * from recordings where target_id = ? order by created_at desc",
        AUDIO_ID
      );
      return (
        rows.find(
          (r) => !beforeIds.has(r.id) && Number(r.reference_id) !== -1
        ) || null
      );
    },
    20000
  );
  const refId2 = Number(row2.reference_id);
  check(
    "single: after switching back reference_text is selected segment",
    refId2 >= 0 && row2.reference_text === timeline[refId2].text,
    JSON.stringify({ refId: refId2, got: (row2.reference_text || "").slice(0, 60) })
  );
}

await app.close();
console.log(`\nRESULT ${checks - failures.length}/${checks} passed`);
if (failures.length) {
  console.log("FAILED:", failures.join(" | "));
  process.exit(1);
}
