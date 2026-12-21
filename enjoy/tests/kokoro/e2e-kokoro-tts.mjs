// E2E: bundled local Kokoro TTS.
// - main IPC synthesize (Chinese + English) returns playable WAV
// - Audios page "Text to Speech" dialog generates a WAV and saves it as an
//   Audio resource (with original text transcription)
// - TTS settings can switch to the local Kokoro engine and persist it
//
// Run from enjoy/: node tests/kokoro/e2e-kokoro-tts.mjs
// Env: KOKORO_E2E_EXE (default C:/e079-kokoro-out/Enjoy-win32-x64/enjoy.exe)
import { _electron as electron } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXE =
  process.env.KOKORO_E2E_EXE ||
  "C:/e079-kokoro-out/Enjoy-win32-x64/enjoy.exe";
const RUN_DIR = process.env.KOKORO_E2E_RUN || String(Date.now());
const BASE = `C:/e079-test/kokoro-${RUN_DIR}`;
const SETTINGS_DIR = path.join(BASE, "userData");
const LIB = path.join(BASE, "EnjoyLibrary");
const USER_ID = "26028628";
const DB = path.join(LIB, USER_ID, "enjoy_database.sqlite");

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

async function waitFor(label, fn, timeout = 60000, interval = 400) {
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
  throw new Error(
    `timeout waiting for ${label}${lastErr ? `: ${lastErr.message}` : ""}`
  );
}

// ---------- isolated settings + library (never touches real user data) ----------
fs.mkdirSync(SETTINGS_DIR, { recursive: true });
fs.mkdirSync(path.join(LIB, USER_ID), { recursive: true });
fs.writeFileSync(
  path.join(SETTINGS_DIR, "settings.json"),
  JSON.stringify(
    {
      library: LIB,
      proxy: { enabled: false, url: "" },
      user: { id: Number(USER_ID), name: "kokoro-e2e" },
      pronunciation_engine: "azure",
    },
    null,
    2
  )
);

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
    `--user-data-dir=${BASE}/chromium`,
    "--autoplay-policy=no-user-gesture-required",
  ],
  env,
  timeout: 60000,
});
let exitCode = 0;
try {
  const page = await app.firstWindow({ timeout: 60000 });
  page.on("console", (m) => {
    if (m.type() === "error") {
      console.log("[renderer-error]", m.text().slice(0, 200));
    }
  });
  page.on("pageerror", (err) => {
    console.log(
      "[pageerror]",
      String(err?.stack || err?.message || err).slice(0, 700)
    );
  });
  await page.waitForFunction(() => Boolean(window.__ENJOY_APP__), null, {
    timeout: 30000,
  });
  await page.waitForTimeout(1200);

  // ---------- 1) IPC synthesize: Chinese + English ----------
  const zh = await page.evaluate(async () => {
    const res = await window.__ENJOY_APP__.kokoro.synthesize({
      text: "你好，这是本地 Kokoro 语音合成接口测试。",
      voice: "zf_001",
      speed: 1,
    });
    const bytes = res.audio instanceof Uint8Array ? res.audio : new Uint8Array(res.audio);
    return {
      header: String.fromCharCode(...bytes.slice(0, 4)),
      size: bytes.length,
      voice: res.voice,
      samplingRate: res.samplingRate,
      durationMs: res.durationMs,
      chunks: res.chunks,
    };
  });
  console.log("zh synth", JSON.stringify(zh));
  check("ipc zh: wav RIFF header", zh.header === "RIFF", zh.header);
  check("ipc zh: sampling rate 24000", zh.samplingRate === 24000, `${zh.samplingRate}`);
  check("ipc zh: duration > 1.5s", zh.durationMs > 1500, `${zh.durationMs}`);
  check("ipc zh: voice resolved", zh.voice === "zf_001", zh.voice);
  check("ipc zh: wav size matches duration", Math.abs(zh.size - (44 + (zh.durationMs / 1000) * 24000 * 2)) < 4000, `${zh.size}`);

  const en = await page.evaluate(async () => {
    const res = await window.__ENJOY_APP__.kokoro.synthesize({
      text: "Hello, this is a local Kokoro voice test.",
      voice: "af_maple",
      speed: 1.1,
    });
    const bytes = res.audio instanceof Uint8Array ? res.audio : new Uint8Array(res.audio);
    return {
      header: String.fromCharCode(...bytes.slice(0, 4)),
      size: bytes.length,
      voice: res.voice,
      durationMs: res.durationMs,
    };
  });
  console.log("en synth", JSON.stringify(en));
  check("ipc en: wav RIFF header", en.header === "RIFF", en.header);
  check("ipc en: duration > 1.2s", en.durationMs > 1200, `${en.durationMs}`);
  check("ipc en: voice resolved", en.voice === "af_maple", en.voice);

  // ---------- 2) Audios page: generate & save as Audio ----------
  await page.evaluate(() => {
    window.location.hash = "#/audios";
  });
  const ttsButton = page.locator('[data-testid="audios-kokoro-tts-button"]');
  await ttsButton.waitFor({ state: "visible", timeout: 30000 });
  check("audios page: TTS button visible", (await ttsButton.innerText()).trim().length > 0);
  await ttsButton.click();

  const inputText = "第一句用来测试本地文字转语音。This is an English sentence mixed in. 最后一句结束。";
  const textarea = page.locator('[data-testid="kokoro-tts-text"]');
  await textarea.waitFor({ state: "visible", timeout: 10000 });
  await textarea.fill(inputText);
  await page.waitForTimeout(300);
  const languageText = await page
    .locator('[data-testid="kokoro-tts-language"]')
    .innerText();
  check("dialog: auto language zh for CJK text", languageText.includes("中文"), languageText);
  const voiceText = await page
    .locator('[data-testid="kokoro-tts-voice"]')
    .innerText();
  check("dialog: auto voice zh default", /001|中文/.test(voiceText), voiceText);

  await page.locator('[data-testid="kokoro-tts-generate"]').click();
  const audioRow = await waitFor(
    "audio resource created in db",
    () => {
      const rows = query("select * from audios order by created_at desc");
      return rows.length ? rows[0] : null;
    },
    180000
  );
  console.log("audio row", JSON.stringify({
    id: audioRow.id,
    name: audioRow.name,
    md5: audioRow.md5,
    duration: audioRow.duration,
  }));
  check("audios: resource created with text-derived name", /第一句/.test(audioRow.name || ""), audioRow.name);
  let audioMetadata = audioRow.metadata;
  if (typeof audioMetadata === "string") {
    try {
      audioMetadata = JSON.parse(audioMetadata);
    } catch {}
  }
  const audioDuration =
    audioMetadata?.duration || audioMetadata?.format?.duration || 0;
  check("audios: metadata duration > 3s", Number(audioDuration) > 3, JSON.stringify(audioMetadata));
  const audioFile = path.join(LIB, USER_ID, "audios", `${audioRow.md5}.compressed.mp3`);
  check("audios: compressed file exists", fs.existsSync(audioFile), audioFile);

  const transcription = await waitFor(
    "audio transcription created",
    () => {
      const rows = query(
        "select * from transcriptions where target_id = ? and target_type = ?",
        audioRow.id,
        "Audio"
      );
      return rows.length ? rows[0] : null;
    },
    15000
  );
  let transcriptText = "";
  let transcriptionResult = null;
  try {
    transcriptionResult = JSON.parse(transcription.result);
    transcriptText =
      transcriptionResult?.originalText ||
      transcriptionResult?.text ||
      "";
  } catch {}
  check(
    "audios: original text transcription saved",
    transcriptText.replace(/\s+/g, " ").trim() === inputText.replace(/\s+/g, " ").trim(),
    transcriptText.slice(0, 80)
  );
  const timeline = transcriptionResult?.timeline;
  check(
    "audios: transcription timeline built",
    Array.isArray(timeline) &&
      timeline.length >= 2 &&
      timeline.every(
        (entry) =>
          entry.text &&
          Number.isFinite(entry.startTime) &&
          Number.isFinite(entry.endTime) &&
          entry.endTime > entry.startTime &&
          Array.isArray(entry.timeline) &&
          entry.timeline.length > 0
      ),
    JSON.stringify(timeline && timeline.map((e) => [e.text, e.startTime, e.endTime])).slice(0, 200)
  );
  check(
    "audios: transcription is finished with kokoro engine",
    transcription.state === "finished" && transcription.engine === "kokoro",
    `${transcription.state}/${transcription.engine}`
  );

  const hashAfterGenerate = await page.evaluate(() => window.location.hash);
  check("audios: navigated to generated audio detail", hashAfterGenerate.includes(audioRow.id), hashAfterGenerate);
  await page
    .locator('[data-testid="kokoro-tts-text"]')
    .waitFor({ state: "detached", timeout: 15000 })
    .catch(() => {});
  // The audio detail page should become ready by itself because the
  // transcription timeline was written during generation (no manual
  // "Preparing audio" transcription step).
  let modalClosed = true;
  try {
    await page
      .locator('[role="alertdialog"]')
      .waitFor({ state: "detached", timeout: 45000 });
  } catch {
    modalClosed = false;
  }
  check("audios: detail ready without manual transcription modal", modalClosed);
  await page.waitForTimeout(500);

  // ---------- 3) TTS settings: switch to local Kokoro engine ----------
  await page.locator("#preferences-button").click();
  await page.waitForTimeout(800);
  const row = page
    .locator("div.flex.items-start.justify-between")
    .filter({ hasText: /Text to Speech Service|文字转语音服务/ })
    .first();
  await row.waitFor({ state: "visible", timeout: 15000 });
  await row.getByRole("button", { name: /^(Edit|修改|编辑)$/ }).click();
  await page.waitForTimeout(400);
  const comboboxes = row.locator('[role="combobox"]');
  const comboCount = await comboboxes.count();
  check("settings: TTS form has 4 selects", comboCount >= 4, String(comboCount));
  await comboboxes.nth(0).click();
  await page
    .getByRole("option", { name: /Kokoro/ })
    .first()
    .click();
  await page.waitForTimeout(500);
  const selectedEngine = await comboboxes.nth(0).innerText();
  const selectedModel = await comboboxes.nth(1).innerText();
  const selectedVoice = await comboboxes.nth(3).innerText();
  console.log("settings after engine switch", JSON.stringify({
    engine: selectedEngine,
    model: selectedModel,
    voice: selectedVoice,
  }));
  check("settings: engine switched to Kokoro", /Kokoro/.test(selectedEngine), selectedEngine);
  check("settings: model auto-set to kokoro/v1.1-zh", selectedModel.includes("kokoro/v1.1-zh"), selectedModel);
  check("settings: voice auto-set to a Kokoro voice", /Maple|Vale|Sol|中文/.test(selectedVoice), selectedVoice);
  await row.getByRole("button", { name: /^(Save|保存)$/ }).click();
  const savedConfig = await waitFor(
    "tts config saved",
    async () => {
      const cfg = await page.evaluate(() =>
        window.__ENJOY_APP__.userSettings.get("tts_config")
      );
      return cfg && cfg.engine === "kokoro" ? cfg : null;
    },
    15000
  );
  console.log("saved tts_config", JSON.stringify(savedConfig));
  check("settings: kokoro config persisted", savedConfig.engine === "kokoro" && savedConfig.model === "kokoro/v1.1-zh", JSON.stringify(savedConfig));
  check("settings: persisted voice is a Kokoro voice", ["af_maple", "af_sol", "bf_vale", "zf_001"].includes(savedConfig.voice) || /^(zf|zm)_\d{3}$/.test(savedConfig.voice), savedConfig.voice);
} catch (err) {
  exitCode = 1;
  failures.push("unhandled");
  console.error("E2E ERROR", err);
} finally {
  try {
    await app.close();
  } catch {}
}

console.log(`\n${checks - failures.length}/${checks} checks passed`);
if (failures.length) {
  console.log("FAILED:", failures.join(", "));
  process.exit(exitCode || 1);
}
process.exit(0);
