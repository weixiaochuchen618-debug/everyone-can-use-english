// E2E: optional local Qwen3-TTS 0.6B engine (audio page "Text to Speech").
// Covers:
// - IPC status/synthesize returns a valid 24 kHz WAV and releases the worker
//   process right after the request (status returns to ready, not busy)
// - Audios page dialog: switch local engine to Qwen3, status ready, 5 Chinese
//   voices scoped to zh-CN, generate and save audio + qwen3 transcription timeline
// - Cancel: long request can be cancelled, no audio row is created
//
// Run from enjoy/: node tests/qwen3/e2e-qwen3-tts.mjs
// Env: QWEN3_E2E_EXE (default C:/e079-qwen3-out/Enjoy-win32-x64/enjoy.exe)
//      ENJOY_QWEN3_ROOT (default %APPDATA%/Enjoy/qwen3-tts)
import { _electron as electron } from "playwright-core";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const EXE =
  process.env.QWEN3_E2E_EXE ||
  "C:/e079-qwen3-out/Enjoy-win32-x64/enjoy.exe";
const RUN_DIR = process.env.QWEN3_E2E_RUN || String(Date.now());
const BASE = `C:/e079-test/qwen3-${RUN_DIR}`;
const SETTINGS_DIR = path.join(BASE, "userData");
const LIB = path.join(BASE, "EnjoyLibrary");
const USER_ID = "26028628";
const DB = path.join(LIB, USER_ID, "enjoy_database.sqlite");
const QWEN3_ROOT =
  process.env.ENJOY_QWEN3_ROOT ||
  path.join(process.env.APPDATA || "", "Enjoy", "qwen3-tts");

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

async function waitFor(label, fn, timeout = 60000, interval = 500) {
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

if (!fs.existsSync(path.join(QWEN3_ROOT, "venv"))) {
  console.error(`QWEN3 runtime not found at ${QWEN3_ROOT}`);
  process.exit(2);
}
fs.rmSync(BASE, { recursive: true, force: true });
fs.mkdirSync(SETTINGS_DIR, { recursive: true });
fs.mkdirSync(path.join(LIB, USER_ID), { recursive: true });
fs.writeFileSync(
  path.join(SETTINGS_DIR, "settings.json"),
  JSON.stringify(
    {
      library: LIB,
      proxy: { enabled: false, url: "" },
      user: { id: Number(USER_ID), name: "qwen3-e2e" },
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
env.ENJOY_QWEN3_ROOT = QWEN3_ROOT;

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
  await page.waitForTimeout(1000);

  // ---------- 1) IPC status ----------
  const status = await page.evaluate(() =>
    window.__ENJOY_APP__.qwen3.getStatus()
  );
  console.log("qwen3 status", JSON.stringify(status));
  check("status: available", status.available === true, JSON.stringify(status));
  check("status: state ready", status.state === "ready", status.state);
  check(
    "status: runtime paths resolve inside ENJOY_QWEN3_ROOT",
    status.runtimeDir.replace(/\\/g, "/").toLowerCase() ===
      QWEN3_ROOT.replace(/\\/g, "/").toLowerCase() &&
      fs.existsSync(status.pythonPath) &&
      fs.existsSync(status.workerPath),
    `${status.runtimeDir} | ${status.pythonPath} | ${status.workerPath}`
  );

  // ---------- 2) IPC synthesize: valid WAV, one-shot process released ----------
  console.log("ipc qwen3 synthesize starting...");
  const t0 = Date.now();
  const zh = await page.evaluate(async () => {
    const res = await window.__ENJOY_APP__.qwen3.synthesize({
      text: "你好，欢迎使用本地语音合成。",
      voice: "Vivian",
      language: "zh-CN",
    });
    const bytes = res.audio instanceof Uint8Array ? res.audio : new Uint8Array(res.audio);
    return {
      header: String.fromCharCode(...bytes.slice(0, 4)),
      size: bytes.length,
      voice: res.voice,
      model: res.model,
      samplingRate: res.samplingRate,
      durationMs: res.durationMs,
      chunks: res.chunks,
      language: res.language,
      engine: res.engine,
      segments: res.segments,
      device: res.device,
      dtype: res.dtype,
      loadMs: res.loadMs,
      synthMs: res.synthMs,
    };
  });
  console.log("ipc qwen3 synth", JSON.stringify({ ...zh, elapsedMs: Date.now() - t0 }));
  check("ipc: wav RIFF header", zh.header === "RIFF", zh.header);
  check("ipc: engine is qwen3", zh.engine === "qwen3", zh.engine);
  check("ipc: model is qwen3/0.6b-customvoice", zh.model === "qwen3/0.6b-customvoice", zh.model);
  check("ipc: sampling rate 24000", zh.samplingRate === 24000, `${zh.samplingRate}`);
  check("ipc: duration > 1.5s", zh.durationMs > 1500, `${zh.durationMs}`);
  check("ipc: voice resolved Vivian", zh.voice === "Vivian", zh.voice);
  check("ipc: language name Chinese", zh.language === "Chinese", zh.language);
  check(
    "ipc: wav size matches duration",
    Math.abs(zh.size - (44 + (zh.durationMs / 1000) * 24000 * 2)) < 4000,
    `${zh.size} vs ${zh.durationMs}`
  );
  check(
    "ipc: segments returned for timeline",
    Array.isArray(zh.segments) &&
      zh.segments.length >= 1 &&
      zh.segments[0].text.includes("你好") &&
      zh.segments[zh.segments.length - 1].endTime > 1,
    JSON.stringify(zh.segments)
  );

  const statusAfterIpc = await page.evaluate(() =>
    window.__ENJOY_APP__.qwen3.getStatus()
  );
  check(
    "ipc: one-shot worker exits after synthesis (status ready, no busy)",
    statusAfterIpc.available === true && statusAfterIpc.state === "ready",
    JSON.stringify(statusAfterIpc)
  );

  // Sentence-level segments: missing spaces after punctuation must not merge
  // several sentences into one long chunk (audio training needs per-sentence).
  const sentenceSplit = await page.evaluate(async () => {
    const res = await window.__ENJOY_APP__.qwen3.synthesize({
      text: "First sentence. It is the second one!Third sentence? Yes, done.",
      voice: "Ryan",
      language: "en-US",
    });
    return {
      chunks: res.chunks,
      engine: res.engine,
      durationMs: res.durationMs,
      sentenceAligned: Boolean(res.sentenceAligned),
      segments: (res.segments || []).map((segment) => segment.text),
    };
  });
  console.log("qwen3 sentence split", JSON.stringify(sentenceSplit));
  check(
    "ipc: qwen3 segments are per sentence even without spaces after punctuation",
    sentenceSplit.segments.length === 4 &&
      sentenceSplit.segments[0] === "First sentence." &&
      sentenceSplit.segments[1] === "It is the second one!" &&
      sentenceSplit.segments[2] === "Third sentence?" &&
      sentenceSplit.segments[3] === "Yes, done.",
    JSON.stringify(sentenceSplit.segments)
  );
  check(
    "ipc: qwen3 keeps old multi-sentence chunking (single chunk) and aligns sentences",
    sentenceSplit.chunks === 1 && sentenceSplit.sentenceAligned === true,
    JSON.stringify({
      chunks: sentenceSplit.chunks,
      sentenceAligned: sentenceSplit.sentenceAligned,
    })
  );

  // Invalid voice/language falls back safely
  const fallback = await page.evaluate(async () => {
    const res = await window.__ENJOY_APP__.qwen3.synthesize({
      text: "你好。",
      voice: "NotARealVoice",
      language: "en-GB",
    });
    const bytes = res.audio instanceof Uint8Array ? res.audio : new Uint8Array(res.audio);
    return {
      header: String.fromCharCode(...bytes.slice(0, 4)),
      voice: res.voice,
      model: res.model,
    };
  });
  check(
    "ipc: unknown voice in non-configured language falls back safely",
    fallback.header === "RIFF" && fallback.voice === "Vivian" && fallback.model === "qwen3/0.6b-customvoice",
    JSON.stringify(fallback)
  );

  // ---------- 3) Audios page: generate with Qwen3 ----------
  await page.evaluate(() => {
    window.location.hash = "#/audios";
  });
  const ttsButton = page.locator('[data-testid="audios-kokoro-tts-button"]');
  await ttsButton.waitFor({ state: "visible", timeout: 30000 });
  await ttsButton.click();
  await page.locator('[data-testid="kokoro-tts-text"]').waitFor({ state: "visible", timeout: 10000 });

  // Default engine remains Kokoro (fast path untouched)
  const defaultEngine = await page
    .locator('[data-testid="tts-engine-select"]')
    .innerText();
  check("dialog: default engine is Kokoro", /Kokoro/.test(defaultEngine), defaultEngine);

  await page.locator('[data-testid="tts-engine-select"]').click();
  await page.getByRole("option", { name: /Qwen3-TTS|千问3-TTS/ }).first().click();
  await page.waitForTimeout(400);
  const dialogTitle = await page.locator('[role="dialog"] h2').first().innerText();
  check(
    "dialog: switching to Qwen3 updates title/description",
    /千问3|Qwen3/.test(dialogTitle),
    dialogTitle
  );
  const qwenStatus = await waitFor(
    "qwen3 status banner ready",
    async () => {
      const text = await page.locator('[data-testid="qwen3-tts-status"]').innerText();
      return /已就绪|is ready/.test(text) ? text : null;
    },
    15000
  );
  check("dialog: qwen3 status banner ready", /已就绪|is ready/.test(qwenStatus), qwenStatus);

  const langText = await page.locator('[data-testid="kokoro-tts-language"]').innerText();
  const voiceText = await page.locator('[data-testid="kokoro-tts-voice"]').innerText();
  check("dialog: qwen3 default language zh-CN", /中文|Chinese/.test(langText), langText);
  check("dialog: qwen3 default voice Vivian", /Vivian/.test(voiceText), voiceText);
  const speedCount = await page.locator('[data-testid="kokoro-tts-speed"]').count();
  check("dialog: speed input hidden for Qwen3", speedCount === 0, `${speedCount}`);

  await page.locator('[data-testid="kokoro-tts-voice"]').click();
  await page.waitForTimeout(400);
  const qwenOptions = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  check(
    "dialog: zh-CN exposes the 5 Chinese Qwen3 voices",
    qwenOptions.length === 5 &&
      qwenOptions.every((t) => /中文女声|中文男声/.test(t)),
    JSON.stringify(qwenOptions)
  );

  // Pick Serena
  await page.locator('[data-testid="kokoro-tts-voice"]').click();
  await page.getByRole("option", { name: /Serena/ }).first().click();
  await page.waitForTimeout(200);
  const pickedVoice = await page.locator('[data-testid="kokoro-tts-voice"]').innerText();
  check("dialog: voice changed to Serena", /Serena/.test(pickedVoice), pickedVoice);

  const inputText = "你好，这是千问3本地语音入库测试。";
  const textarea = page.locator('[data-testid="kokoro-tts-text"]');
  await textarea.fill(inputText);
  await page.waitForTimeout(300);
  await page.locator('[data-testid="kokoro-tts-generate"]').click();
  const progressVisible = await page
    .locator('[data-testid="kokoro-tts-progress"]')
    .waitFor({ state: "visible", timeout: 10000 })
    .then(() => true)
    .catch(() => false);
  check("dialog: progress indicator shown while generating", progressVisible);

  const audioRow = await waitFor(
    "qwen3 audio resource created in db",
    () => {
      const rows = query("select * from audios order by created_at desc");
      return rows.length ? rows[0] : null;
    },
    420000
  );
  console.log("audio row", JSON.stringify({
    id: audioRow.id,
    name: audioRow.name,
    md5: audioRow.md5,
  }));
  check("audios: resource created with text-derived name", /你好/.test(audioRow.name || ""), audioRow.name);
  const audioFile = path.join(LIB, USER_ID, "audios", `${audioRow.md5}.compressed.mp3`);
  check("audios: compressed file exists", fs.existsSync(audioFile), audioFile);

  const transcription = query(
    "select * from transcriptions where target_type='Audio' and target_id=? order by created_at desc limit 1",
    audioRow.id
  )[0];
  let transcriptionResult = null;
  try {
    transcriptionResult = transcription ? JSON.parse(transcription.result) : null;
  } catch {}
  check(
    "audios: transcription engine=qwen3 model=qwen3/0.6b-customvoice state=finished",
    Boolean(
      transcription &&
        transcription.engine === "qwen3" &&
        transcription.model === "qwen3/0.6b-customvoice" &&
        transcription.state === "finished"
    ),
    JSON.stringify(transcription && {
      engine: transcription.engine,
      model: transcription.model,
      state: transcription.state,
    })
  );
  check(
    "audios: original text and sentence/word timeline saved",
    Boolean(
      transcriptionResult &&
        String(transcriptionResult.originalText || "").includes("千问3") &&
        Array.isArray(transcriptionResult.timeline) &&
        transcriptionResult.timeline.length >= 1 &&
        Array.isArray(transcriptionResult.timeline[0].timeline) &&
        transcriptionResult.timeline[0].timeline.length >= 1
    ),
    JSON.stringify(transcriptionResult && {
      text: String(transcriptionResult.originalText || "").slice(0, 40),
      segments: transcriptionResult.timeline?.length,
    })
  );

  const statusAfterUi = await page.evaluate(() =>
    window.__ENJOY_APP__.qwen3.getStatus()
  );
  check(
    "dialog: worker released after UI generation",
    statusAfterUi.state === "ready",
    JSON.stringify(statusAfterUi)
  );

  // ---------- 4) Cancel an in-flight generation ----------
  await page.evaluate(() => {
    window.location.hash = "#/audios";
  });
  await page.waitForTimeout(800);
  const countBeforeCancel = query("select count(*) as n from audios")[0].n;
  const cancelCache = path.join(LIB, "cache", "qwen3");
  const cacheBeforeCancel = fs.existsSync(cancelCache)
    ? fs.readdirSync(cancelCache).filter((f) => f.endsWith(".wav")).length
    : 0;
  await page.locator('[data-testid="audios-kokoro-tts-button"]').click();
  await page.locator('[data-testid="tts-engine-select"]').click();
  await page.getByRole("option", { name: /Qwen3-TTS|千问3-TTS/ }).first().click();
  await waitFor(
    "qwen3 status ready before cancel",
    async () => {
      const text = await page.locator('[data-testid="qwen3-tts-status"]').innerText();
      return /已就绪|is ready/.test(text) ? text : null;
    },
    15000
  );
  await page.locator('[data-testid="kokoro-tts-text"]').fill(
    "这是一段用来测试取消功能的较长文本，它需要较长时间才能完成合成，所以我们在开始后立即点击取消，确认合成进程被停止并且不会产生新的音频资源。"
  );
  await page.locator('[data-testid="kokoro-tts-generate"]').click();
  await page.locator('[data-testid="qwen3-tts-cancel"]').waitFor({ state: "visible", timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.locator('[data-testid="qwen3-tts-cancel"]').click();
  await page
    .locator('[data-testid="kokoro-tts-progress"]')
    .waitFor({ state: "detached", timeout: 30000 });
  await page.waitForTimeout(1500);
  const statusAfterCancel = await page.evaluate(() =>
    window.__ENJOY_APP__.qwen3.getStatus()
  );
  const countAfterCancel = query("select count(*) as n from audios")[0].n;
  check(
    "cancel: worker process exits and returns to ready",
    statusAfterCancel.state === "ready" && statusAfterCancel.available === true,
    JSON.stringify(statusAfterCancel)
  );
  check(
    "cancel: no audio resource created",
    countAfterCancel === countBeforeCancel,
    `${countBeforeCancel} -> ${countAfterCancel}`
  );
  const cacheAfterCancel = fs.existsSync(cancelCache)
    ? fs.readdirSync(cancelCache).filter((f) => f.endsWith(".wav")).length
    : 0;
  check(
    "cancel: no new partial cache wav left behind",
    cacheAfterCancel === cacheBeforeCancel,
    `${cacheBeforeCancel} -> ${cacheAfterCancel} files in ${cancelCache}`
  );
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
