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
const DOC_SOURCE = path.join(BASE, "doc-source.md");
fs.writeFileSync(
  DOC_SOURCE,
  "Hello world. This is a document speech refresh test.\n\nThis is a second paragraph for the document player.\n"
);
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
      model: "kokoro/v1.1-zh",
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
    };
  });
  console.log("zh synth", JSON.stringify(zh));
  check("ipc zh: wav RIFF header", zh.header === "RIFF", zh.header);
  check("ipc zh: model is v1.1-zh", zh.model === "kokoro/v1.1-zh", zh.model);
  check("ipc zh: sampling rate 24000", zh.samplingRate === 24000, `${zh.samplingRate}`);
  check("ipc zh: duration > 1.5s", zh.durationMs > 1500, `${zh.durationMs}`);
  check("ipc zh: voice resolved", zh.voice === "zf_001", zh.voice);
  check("ipc zh: wav size matches duration", Math.abs(zh.size - (44 + (zh.durationMs / 1000) * 24000 * 2)) < 4000, `${zh.size}`);

  const en = await page.evaluate(async () => {
    const res = await window.__ENJOY_APP__.kokoro.synthesize({
      text: "Hello, this is a local Kokoro voice test.",
      voice: "af_heart",
      speed: 1.1,
      model: "kokoro/v1.0",
    });
    const bytes = res.audio instanceof Uint8Array ? res.audio : new Uint8Array(res.audio);
    return {
      header: String.fromCharCode(...bytes.slice(0, 4)),
      size: bytes.length,
      voice: res.voice,
      model: res.model,
      durationMs: res.durationMs,
    };
  });
  console.log("en synth", JSON.stringify(en));
  check("ipc en: wav RIFF header", en.header === "RIFF", en.header);
  check("ipc en: duration > 1.2s", en.durationMs > 1200, `${en.durationMs}`);
  check("ipc en: voice resolved", en.voice === "af_heart", en.voice);
  check("ipc en: model is v1.0", en.model === "kokoro/v1.0", en.model);

  const speedTest = await page.evaluate(async () => {
    const text = "Hello, this is a local speed test.";
    const normal = await window.__ENJOY_APP__.kokoro.synthesize({
      text,
      voice: "af_heart",
      speed: 1,
      model: "kokoro/v1.0",
    });
    const fast = await window.__ENJOY_APP__.kokoro.synthesize({
      text,
      voice: "af_heart",
      speed: 2,
      model: "kokoro/v1.0",
    });
    return { normal: normal.durationMs, fast: fast.durationMs };
  });
  console.log("speed synth", JSON.stringify(speedTest));
  check(
    "ipc: speed=2 shortens audio to about half",
    speedTest.normal > 800 &&
      speedTest.fast < speedTest.normal * 0.65 &&
      speedTest.fast > speedTest.normal * 0.4,
    JSON.stringify(speedTest)
  );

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

  // ---------- 2b) Document settings: save visible + refresh speech uses latest config ----------
  const parseJson = (value) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  };
  const doc = await page.evaluate(async (uri) => {
    return await window.__ENJOY_APP__.documents.create({
      uri,
      title: "Kokoro Document Test",
      config: {
        autoTranslate: false,
        autoNextSpeech: false,
        layout: "horizontal",
        tts: {
          engine: "kokoro",
          model: "kokoro/v1.0",
          language: "en-US",
          voice: "af_heart",
          speed: 1,
        },
      },
    });
  }, DOC_SOURCE.replace(/\\/g, "/"));
  check("document: created in isolated library", Boolean(doc?.id), JSON.stringify(doc));

  await page.evaluate((id) => {
    window.location.hash = `#/documents/${id}`;
  }, doc.id);
  await page.locator(".segment").first().waitFor({ state: "visible", timeout: 30000 });
  await page.locator(".segment button").first().click();
  const oldSpeech = await waitFor(
    "document speech generated with initial config",
    () => {
      const rows = query(
        "select * from speeches where source_id = ? and source_type = 'Document'",
        doc.id
      );
      return rows[0] || null;
    },
    120000
  );
  const oldSpeechConfig = parseJson(oldSpeech.configuration) || {};
  check(
    "document: initial speech uses af_heart",
    oldSpeechConfig.voice === "af_heart" && oldSpeechConfig.engine === "kokoro",
    JSON.stringify(oldSpeechConfig)
  );

  // Open the document settings popover; the Save button must be visible
  // inside the window even with the five-field TTS form.
  await page.locator('[data-testid="document-config-button"]').first().click();
  const saveButton = page.locator('[data-testid="document-config-save"]');
  await saveButton.waitFor({ state: "visible", timeout: 10000 });
  const saveBox = await saveButton.boundingBox();
  const viewport = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  console.log("document save button box", JSON.stringify({ saveBox, viewport }));
  check(
    "document settings: Save button visible inside the window",
    Boolean(
      saveBox &&
        saveBox.y >= 0 &&
        saveBox.y + saveBox.height <= viewport.height + 1
    ),
    JSON.stringify({ saveBox, viewport })
  );

  const dialog = page.locator('[role="dialog"]:has([data-testid="document-config-save"])');
  const docCombos = dialog.locator('[role="combobox"]');
  check(
    "document settings: layout + 4 TTS selects present",
    (await docCombos.count()) >= 5,
    String(await docCombos.count())
  );
  await docCombos.nth(4).click();
  await page
    .getByRole("option", { name: /English \(US\) · Bella/ })
    .first()
    .click();
  await page.waitForTimeout(300);
  const docSpeed = dialog.locator('[data-testid="tts-speed-input"]');
  await docSpeed.fill("1.5");
  await docSpeed.blur();
  await page.waitForTimeout(200);
  await saveButton.click();
  const savedDocConfig = await waitFor(
    "document config saved with af_bella and speed 1.5",
    () => {
      const rows = query("select config from documents where id = ?", doc.id);
      if (!rows.length) return null;
      const cfg = parseJson(rows[0].config);
      return cfg?.tts?.voice === "af_bella" &&
        Math.abs(Number(cfg.tts.speed) - 1.5) < 0.001
        ? cfg
        : null;
    },
    15000
  );
  console.log("document saved config", JSON.stringify(savedDocConfig.tts));
  check(
    "document settings: saved model/language/voice/speed persisted",
    savedDocConfig.tts.engine === "kokoro" &&
      savedDocConfig.tts.model === "kokoro/v1.0" &&
      savedDocConfig.tts.language === "en-US" &&
      savedDocConfig.tts.voice === "af_bella" &&
      Math.abs(Number(savedDocConfig.tts.speed) - 1.5) < 0.001,
    JSON.stringify(savedDocConfig.tts)
  );

  // Refresh speech must regenerate with the just-saved config (af_bella/1.5x),
  // not reuse the previous af_heart/1.0x speech.
  await page.locator('[data-testid="refresh-speech-button"]').click();
  const newSpeech = await waitFor(
    "document speech regenerated from saved config",
    () => {
      const rows = query(
        "select * from speeches where source_id = ? and source_type = 'Document'",
        doc.id
      );
      const row = rows.find((item) => item.id !== oldSpeech.id);
      if (!row) return null;
      const cfg = parseJson(row.configuration) || {};
      return cfg.voice === "af_bella" ? row : null;
    },
    120000
  );
  const newSpeechConfig = parseJson(newSpeech.configuration) || {};
  console.log("document refreshed speech", JSON.stringify({
    old: { id: oldSpeech.id, md5: oldSpeech.md5, cfg: oldSpeechConfig },
    next: { id: newSpeech.id, md5: newSpeech.md5, cfg: newSpeechConfig },
  }));
  check(
    "document refresh: old speech replaced",
    newSpeech.id !== oldSpeech.id &&
      query("select id from speeches where id = ?", oldSpeech.id).length === 0
  );
  check(
    "document refresh: uses saved model/voice",
    newSpeechConfig.engine === "kokoro" &&
      newSpeechConfig.model === "kokoro/v1.0" &&
      newSpeechConfig.voice === "af_bella",
    JSON.stringify(newSpeechConfig)
  );
  check(
    "document refresh: audio changed",
    newSpeech.md5 !== oldSpeech.md5,
    `${oldSpeech.md5} -> ${newSpeech.md5}`
  );
  const wavDuration = (row) => {
    const file = path.join(
      LIB,
      USER_ID,
      "speeches",
      `${row.md5}${row.extname}`
    );
    return (fs.statSync(file).size - 44) / 2 / 24000;
  };
  const oldDuration = wavDuration(oldSpeech);
  const newDuration = wavDuration(newSpeech);
  check(
    "document refresh: 1.5x speed produces shorter audio",
    newDuration > 0.3 && newDuration < oldDuration * 0.85,
    `${oldDuration.toFixed(2)}s -> ${newDuration.toFixed(2)}s`
  );

  // ---------- 2c) TTS dialog: import text via drag & drop / file picker ----------
  await page.evaluate(() => {
    window.location.hash = "#/audios";
  });
  const ttsButton2 = page.locator('[data-testid="audios-kokoro-tts-button"]');
  await ttsButton2.waitFor({ state: "visible", timeout: 30000 });
  await ttsButton2.click();
  const textarea2 = page.locator('[data-testid="kokoro-tts-text"]');
  await textarea2.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(300);

  check(
    "import: drop hint and choose-file button visible",
    (await page.locator('[data-testid="kokoro-tts-drop-hint"]').isVisible()) &&
      (await page
        .locator('[data-testid="kokoro-tts-choose-file"]')
        .isVisible())
  );

  // 1) drag a UTF-8 .txt file: highlight -> drop -> text + auto language/voice
  const droppedText =
    "Dropped English text for the local text to speech dialog.\nSecond line of the dropped file.";
  await page.evaluate((content) => {
    const zone = document.querySelector('[data-testid="kokoro-tts-dropzone"]');
    const dt = new DataTransfer();
    dt.items.add(
      new File([content], "dropped-note.txt", { type: "text/plain" })
    );
    window.__enjoyE2eDrop = dt;
    zone.dispatchEvent(
      new DragEvent("dragenter", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      })
    );
    zone.dispatchEvent(
      new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      })
    );
  }, droppedText);
  await page.waitForTimeout(250);
  check(
    "import: drag highlight overlay shown on dragenter",
    await page.locator('[data-testid="kokoro-tts-drop-active"]').isVisible()
  );
  await page.evaluate(() => {
    const zone = document.querySelector('[data-testid="kokoro-tts-dropzone"]');
    zone.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: window.__enjoyE2eDrop,
      })
    );
    delete window.__enjoyE2eDrop;
  });
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="kokoro-tts-text"]')?.value ===
      expected,
    droppedText,
    { timeout: 5000 }
  );
  check("import: dropped UTF-8 txt fills the textarea", true);
  check(
    "import: highlight cleared after drop",
    !(await page.locator('[data-testid="kokoro-tts-drop-active"]').isVisible())
  );
  const droppedLanguage = await page
    .locator('[data-testid="kokoro-tts-language"]')
    .innerText();
  check(
    "import: dropped English file switches language to English (US)",
    /English \(US\)/.test(droppedLanguage),
    droppedLanguage
  );

  // 2) GBK-encoded Chinese .txt is decoded without mojibake
  const gbkText = "中文测试文件导入";
  const gbkBytes = [
    214, 208, 206, 196, 178, 226, 202, 212, 206, 196, 188, 254, 181, 188, 200,
    235,
  ];
  await page.evaluate((bytes) => {
    const zone = document.querySelector('[data-testid="kokoro-tts-dropzone"]');
    const dt = new DataTransfer();
    dt.items.add(
      new File([new Uint8Array(bytes)], "gbk-note.txt", { type: "text/plain" })
    );
    zone.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      })
    );
  }, gbkBytes);
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="kokoro-tts-text"]')?.value ===
      expected,
    gbkText,
    { timeout: 5000 }
  );
  check("import: GBK-encoded txt decodes to Chinese text", true);
  const gbkLanguage = await page
    .locator('[data-testid="kokoro-tts-language"]')
    .innerText();
  check(
    "import: dropped Chinese file switches language to Chinese",
    gbkLanguage.includes("中文"),
    gbkLanguage
  );

  // 3) unsupported file type is rejected and keeps the existing text
  await page.evaluate(() => {
    const zone = document.querySelector('[data-testid="kokoro-tts-dropzone"]');
    const dt = new DataTransfer();
    dt.items.add(
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "photo.png", {
        type: "image/png",
      })
    );
    zone.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      })
    );
  });
  await page.waitForTimeout(600);
  const afterUnsupported = await textarea2.inputValue();
  check(
    "import: unsupported file rejected and existing text kept",
    afterUnsupported === gbkText,
    afterUnsupported.slice(0, 40)
  );
  const toastTexts = await page
    .locator("[data-sonner-toast]")
    .allInnerTexts()
    .catch(() => []);
  check(
    "import: unsupported file shows error toast",
    toastTexts.some((text) =>
      /不支持的文件类型|Unsupported file type/.test(text)
    ),
    JSON.stringify(toastTexts)
  );

  // 4) over-long text file fills the box but blocks generation (no silent trim)
  await page.evaluate(() => {
    const zone = document.querySelector('[data-testid="kokoro-tts-dropzone"]');
    const dt = new DataTransfer();
    dt.items.add(
      new File(["a".repeat(5100)], "long-note.txt", { type: "text/plain" })
    );
    zone.dispatchEvent(
      new DragEvent("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      })
    );
  });
  await page.waitForFunction(
    () =>
      (document.querySelector('[data-testid="kokoro-tts-text"]')?.value || "")
        .length === 5100,
    null,
    { timeout: 5000 }
  );
  const tooLongState = await page.evaluate(() => {
    const btn = document.querySelector('[data-testid="kokoro-tts-generate"]');
    return {
      disabled: Boolean(btn?.disabled),
      body: document.body.innerText,
    };
  });
  check(
    "import: over-long file fills textarea, shows limit warning and disables generate",
    tooLongState.disabled &&
      /5000/.test(tooLongState.body) &&
      /超过单次上限|max 5000|exceeding/.test(tooLongState.body),
    JSON.stringify({ disabled: tooLongState.disabled })
  );

  // 5) choose-file input (hidden <input type=file>) imports a .md file
  const pickedText =
    "Picked markdown text file content for the local TTS dialog.";
  await page.locator('[data-testid="kokoro-tts-file-input"]').setInputFiles({
    name: "picked-note.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(pickedText, "utf8"),
  });
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-testid="kokoro-tts-text"]')?.value ===
      expected,
    pickedText,
    { timeout: 5000 }
  );
  check("import: choose-file input imports .md content", true);
  const pickedState = await page.evaluate(() => ({
    disabled: Boolean(
      document.querySelector('[data-testid="kokoro-tts-generate"]')?.disabled
    ),
    value: document.querySelector('[data-testid="kokoro-tts-text"]')?.value,
  }));
  check(
    "import: generate re-enabled after a valid file replaces over-long text",
    !pickedState.disabled && pickedState.value === pickedText,
    JSON.stringify(pickedState)
  );

  // close the dialog before the remaining settings checks
  await page.keyboard.press("Escape");
  await textarea2
    .waitFor({ state: "detached", timeout: 10000 })
    .catch(() => {});
  await page.waitForTimeout(400);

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
  check("settings: English (US) auto-selects Kokoro v1.0 model", selectedModel.includes("kokoro/v1.0"), selectedModel);
  check("settings: voice auto-set to a Kokoro voice", /Heart|Maple|Vale|Sol|中文/.test(selectedVoice), selectedVoice);

  // Voice list stays scoped to the selected model/language (v1.0: 20 US voices).
  await comboboxes.nth(3).click();
  await page.waitForTimeout(400);
  const voiceOptionCount = await page.getByRole("option").count();
  const voiceOptionLabels = await page.getByRole("option").allInnerTexts();
  check(
    "settings: English (US) lists the 20 v1.0 American English voices",
    voiceOptionCount === 20 &&
      voiceOptionLabels.every((label) => /English \(US\)/.test(label)),
    `${voiceOptionCount} ${JSON.stringify(voiceOptionLabels)}`
  );
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // Switching language switches to that language's model/default voice and
  // scopes the voice list accordingly (普通话 -> v1.1-zh, 100 Chinese voices).
  await comboboxes.nth(2).click();
  await page.getByRole("option", { name: "普通话" }).first().click();
  await page.waitForTimeout(600);
  const zhModel = await comboboxes.nth(1).innerText();
  const zhVoice = await comboboxes.nth(3).innerText();
  check("settings: 普通话 switches model to kokoro/v1.1-zh", zhModel.includes("kokoro/v1.1-zh"), zhModel);
  check("settings: 普通话 switches to default Chinese voice", /中文女声 001/.test(zhVoice), zhVoice);
  await comboboxes.nth(3).click();
  await page.waitForTimeout(400);
  const zhOptionCount = await page.getByRole("option").count();
  check("settings: 普通话 lists the 100 Chinese Kokoro voices", zhOptionCount === 100, String(zhOptionCount));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  await comboboxes.nth(2).click();
  await page
    .getByRole("option", { name: "English (United States)" })
    .first()
    .click();
  await page.waitForTimeout(600);
  const backToEnModel = await comboboxes.nth(1).innerText();
  const backToEnVoice = await comboboxes.nth(3).innerText();
  check("settings: switching back to English (US) restores v1.0 model", backToEnModel.includes("kokoro/v1.0"), backToEnModel);
  check("settings: switching back to English (US) restores default voice", /English \(US\) · Heart/.test(backToEnVoice), backToEnVoice);

  // Selecting the v1.1-zh model explicitly switches language + default voice.
  await comboboxes.nth(1).click();
  await page.getByRole("option", { name: /kokoro\/v1\.1-zh/ }).first().click();
  await page.waitForTimeout(600);
  const modelSwitchLang = await comboboxes.nth(2).innerText();
  const modelSwitchVoice = await comboboxes.nth(3).innerText();
  check(
    "settings: choosing v1.1-zh model switches language/voice to Chinese",
    /普通话/.test(modelSwitchLang) && /中文女声 001/.test(modelSwitchVoice),
    `${modelSwitchLang} / ${modelSwitchVoice}`
  );
  await comboboxes.nth(1).click();
  await page.getByRole("option", { name: /kokoro\/v1\.0/ }).first().click();
  await page.waitForTimeout(600);
  const modelBackLang = await comboboxes.nth(2).innerText();
  const modelBackVoice = await comboboxes.nth(3).innerText();
  check(
    "settings: choosing v1.0 model switches language/voice to English (US)",
    /English \(United States\)/.test(modelBackLang) &&
      /English \(US\) · Heart/.test(modelBackVoice),
    `${modelBackLang} / ${modelBackVoice}`
  );

  const speedInput = row.locator('[data-testid="tts-speed-input"]');
  await speedInput.waitFor({ state: "visible", timeout: 10000 });
  const defaultSpeed = await speedInput.inputValue();
  check("settings: speed input defaults to 1", Number(defaultSpeed) === 1, defaultSpeed);
  await speedInput.fill("1.4");
  await speedInput.blur();
  await page.waitForTimeout(200);
  const filledSpeed = await speedInput.inputValue();
  check("settings: speed input accepts 1.4", Number(filledSpeed) === 1.4, filledSpeed);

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
  check("settings: kokoro config persisted as v1.0", savedConfig.engine === "kokoro" && savedConfig.model === "kokoro/v1.0", JSON.stringify(savedConfig));
  check("settings: persisted voice is a Kokoro voice", ["af_heart", "af_bella", "zf_001"].includes(savedConfig.voice) || /^(zf|zm)_\d{3}$/.test(savedConfig.voice), savedConfig.voice);
  check("settings: persisted voice matches English (US) default", savedConfig.voice === "af_heart", savedConfig.voice);
  check("settings: speed persisted as 1.4", Math.abs(Number(savedConfig.speed) - 1.4) < 0.001, JSON.stringify(savedConfig));

  // A stored legacy Kokoro config (v1.1-zh + en-US + old English voice) must
  // auto-migrate to v1.0 / 20 American English voices on the next app load.
  await page.evaluate(async () => {
    await window.__ENJOY_APP__.userSettings.set("tts_config", {
      engine: "kokoro",
      model: "kokoro/v1.1-zh",
      language: "en-US",
      voice: "af_maple",
    });
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => Boolean(window.__ENJOY_APP__), null, {
    timeout: 30000,
  });
  const migratedConfig = await waitFor(
    "legacy kokoro tts_config migrated",
    async () => {
      const cfg = await page.evaluate(() =>
        window.__ENJOY_APP__.userSettings.get("tts_config")
      );
      return cfg && cfg.model === "kokoro/v1.0" ? cfg : null;
    },
    15000
  );
  console.log("migrated tts_config", JSON.stringify(migratedConfig));
  check(
    "settings: legacy kokoro config migrates to v1.0 / af_heart",
    migratedConfig.language === "en-US" &&
      migratedConfig.voice === "af_heart" &&
      Number(migratedConfig.speed) === 1,
    JSON.stringify(migratedConfig)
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
