/**
 * Kokoro local TTS worker for Enjoy.
 *
 * Runs inside an Electron utilityProcess (or plain Node for self-tests).
 *
 * Protocol (JSON messages over parentPort):
 *   in:  { type: "synthesize", requestId, text, voice?, speed?, outputPath }
 *   in:  { type: "ping", requestId }
 *   out: { type: "ready", engine, workerVersion, voices, initMs, samplingRate, ort }
 *   out: { type: "fatal", code, message }
 *   out: { type: "progress", requestId, chunks }
 *   out: { type: "result", requestId, outputPath, samplingRate, durationMs, sizeBytes, chunks, voice, characters }
 *   out: { type: "error", requestId, code, message }
 */
import { KokoroTTS } from "@uzen/kokoro-js";
import { env } from "@huggingface/transformers";
import fs from "node:fs";
import path from "node:path";
import { ortVersion } from "onnxruntime-node";

const ROOT =
  process.env.ENJOY_KOKORO_ROOT || path.resolve(__dirname, "..");
const MODELS_ROOT = path.join(ROOT, "models");
const MODEL_ID = "onnx-community/Kokoro-82M-v1.1-zh-ONNX";
const MODEL_DIR = path.join(MODELS_ROOT, MODEL_ID);
const VOICES_DIR = path.join(MODEL_DIR, "voices");
const MODEL_FILE = path.join(MODEL_DIR, "onnx", "model_quantized.onnx");
const SAMPLING_RATE = 24000;
const MAX_TEXT_LENGTH = 5000;
const CHUNK_GAP_SECONDS = 0.15;
const WORKER_VERSION = "kokoro-1.1-zh-enjoy-worker-1";
const ENGINE_NAME = "Kokoro-82M v1.1-zh · 本地";

const parentPort = (process as any).parentPort;
const hasParentPort = Boolean(parentPort);
const post = (msg: any) => {
  if (hasParentPort) {
    try {
      parentPort.postMessage(msg);
    } catch {}
  }
};

function logErr(...args: any[]) {
  if (!hasParentPort) console.error(...args);
}

class KokoroWorkerError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "KokoroWorkerError";
    this.code = code;
  }
}

let tts: any = null;
let initPromise: Promise<void> | null = null;
let ready = false;

async function init(): Promise<void> {
  if (tts) return;
  const required = [
    MODEL_FILE,
    path.join(MODEL_DIR, "tokenizer.json"),
    path.join(MODEL_DIR, "tokenizer_config.json"),
    VOICES_DIR,
  ];
  for (const file of required) {
    if (!fs.existsSync(file)) {
      throw new KokoroWorkerError(
        "MODEL_MISSING",
        `Kokoro 模型资源缺失: ${path.relative(ROOT, file)}`
      );
    }
  }
  const modelStat = fs.statSync(MODEL_FILE);
  if (modelStat.size < 50 * 1024 * 1024) {
    throw new KokoroWorkerError(
      "MODEL_INVALID",
      `Kokoro 模型文件不完整: ${MODEL_FILE}`
    );
  }

  env.localModelPath = MODELS_ROOT;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;

  const started = Date.now();
  tts = await KokoroTTS.from_pretrained(MODEL_ID, {
    dtype: "q8",
    device: "cpu",
    voicePath: VOICES_DIR,
  } as any);
  const voices = Object.keys((tts as any).voices || {});
  if (!voices.length) {
    throw new KokoroWorkerError("MODEL_INVALID", "Kokoro 音色资源为空");
  }
  ready = true;
  post({
    type: "ready",
    engine: ENGINE_NAME,
    workerVersion: WORKER_VERSION,
    voices,
    initMs: Date.now() - started,
    samplingRate: SAMPLING_RATE,
    ort: ortVersion,
  });
}

function ensureInit(): Promise<void> {
  if (ready) return Promise.resolve();
  if (!initPromise) {
    initPromise = init().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function pickDefaultVoice(text: string): string {
  return /[\u3400-\u9fff]/.test(text) ? "zf_001" : "af_maple";
}

/**
 * Split text into synthesis pieces that stay well below the model's 510
 * phoneme-token limit. The upstream splitter only splits on sentence ends
 * followed by whitespace, which never triggers for normal Chinese text, so
 * we split on sentence punctuation ourselves first.
 */
export function splitTextForTts(text: string): string[] {
  const normalized = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ");
  const sentences: string[] = [];
  let current = "";
  for (const ch of Array.from(normalized)) {
    current += ch;
    if ("。！？!?；;…\n".includes(ch)) {
      const trimmed = current.trim();
      if (trimmed) sentences.push(trimmed);
      current = "";
    }
  }
  if (current.trim()) sentences.push(current.trim());

  const pieces: string[] = [];
  for (const sentence of sentences) {
    const limit = /[\u3400-\u9fff]/.test(sentence) ? 100 : 300;
    let rest = sentence;
    while (rest.length > limit) {
      const window = rest.slice(0, limit + 1);
      let cut = -1;
      for (const mark of ["，", "、", "：", ",", ":", " "]) {
        const idx = window.lastIndexOf(mark);
        if (idx > cut) cut = idx;
      }
      if (cut < Math.floor(limit * 0.35)) cut = limit - 1;
      const head = rest.slice(0, cut + 1).trim();
      if (head) pieces.push(head);
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) pieces.push(rest);
  }
  return pieces;
}

function writeWavHeader(fd: number, dataBytes: number, sampleRate: number) {
  const buf = Buffer.alloc(44);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  fs.writeSync(fd, buf, 0, 44, 0);
}

function samplesToPcm16(samples: Float32Array): Buffer {
  const buf = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), i * 2);
  }
  return buf;
}

async function solidify(
  text: string,
  voice: string,
  speed: number,
  outputPath: string,
  requestId: string,
  emitProgress: boolean
) {
  const cleanText = String(text ?? "").trim();
  if (!cleanText) {
    throw new KokoroWorkerError("TEXT_EMPTY", "请输入要合成的文本");
  }
  if (cleanText.length > MAX_TEXT_LENGTH) {
    throw new KokoroWorkerError(
      "TEXT_TOO_LONG",
      `文本过长，单次最多支持 ${MAX_TEXT_LENGTH} 个字符`
    );
  }

  await ensureInit();

  const voices: Record<string, any> = (tts as any).voices || {};
  let chosenVoice = String(voice || "").trim();
  if (!chosenVoice) chosenVoice = pickDefaultVoice(cleanText);
  if (!Object.prototype.hasOwnProperty.call(voices, chosenVoice)) {
    throw new KokoroWorkerError(
      "VOICE_NOT_FOUND",
      `未找到音色 "${chosenVoice}"`
    );
  }

  const parsedSpeed = Number(speed);
  const useSpeed = Number.isFinite(parsedSpeed)
    ? Math.max(0.5, Math.min(2.0, parsedSpeed))
    : 1.0;

  if (!outputPath) {
    throw new KokoroWorkerError("OUTPUT_MISSING", "缺少音频输出路径");
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const fd = fs.openSync(outputPath, "w");
  let totalSamples = 0;
  let chunks = 0;
  const segments: { text: string; startTime: number; endTime: number }[] = [];
  let closed = false;
  const closeFd = () => {
    if (!closed) {
      closed = true;
      try {
        fs.closeSync(fd);
      } catch {}
    }
  };

  try {
    // Reserve 44-byte WAV header; overwrite it after synthesis completes.
    fs.writeSync(fd, Buffer.alloc(44), 0, 44, 0);
    let position = 44;
    const silenceSamples = Math.round(SAMPLING_RATE * CHUNK_GAP_SECONDS);
    const silencePcm = Buffer.alloc(silenceSamples * 2);

    const pieces = splitTextForTts(cleanText);
    if (!pieces.length) {
      throw new KokoroWorkerError("TEXT_EMPTY", "请输入要合成的文本");
    }
    for (let i = 0; i < pieces.length; i++) {
      const piece = pieces[i];
      const audio: any = await (tts as any).generate(piece, {
        voice: chosenVoice,
        speed: useSpeed,
      });
      const samples: Float32Array | undefined = audio?.audio;
      if (!samples || !samples.length) continue;
      if (chunks > 0 && silenceSamples > 0) {
        fs.writeSync(fd, silencePcm, 0, silencePcm.length, position);
        position += silencePcm.length;
        totalSamples += silenceSamples;
      }
      const pieceStart = totalSamples;
      const pcm = samplesToPcm16(samples);
      fs.writeSync(fd, pcm, 0, pcm.length, position);
      position += pcm.length;
      totalSamples += samples.length;
      segments.push({
        text: piece,
        startTime: pieceStart / SAMPLING_RATE,
        endTime: totalSamples / SAMPLING_RATE,
      });
      chunks += 1;
      if (emitProgress) {
        post({
          type: "progress",
          requestId,
          stage: "synthesizing",
          chunks,
          pieces: pieces.length,
        });
      }
    }

    if (!totalSamples) {
      throw new KokoroWorkerError("SYNTH_EMPTY", "语音合成未产生音频");
    }

    const dataBytes = totalSamples * 2;
    writeWavHeader(fd, dataBytes, SAMPLING_RATE);
    closeFd();
    const stat = fs.statSync(outputPath);
    return {
      outputPath,
      samplingRate: SAMPLING_RATE,
      durationMs: Math.round((totalSamples / SAMPLING_RATE) * 1000),
      sizeBytes: stat.size,
      chunks,
      voice: chosenVoice,
      characters: cleanText.length,
      segments,
    };
  } catch (err) {
    closeFd();
    try {
      fs.rmSync(outputPath, { force: true });
    } catch {}
    throw err;
  }
}

let queue: Promise<void> = Promise.resolve();

async function handleSynthesize(msg: any) {
  const requestId = String(msg.requestId || "");
  try {
    const result = await solidify(
      msg.text,
      msg.voice,
      msg.speed,
      msg.outputPath,
      requestId,
      msg.progress !== false
    );
    post({ type: "result", requestId, ...result });
  } catch (err: any) {
    const code = err?.code || "SYNTH_FAILED";
    const message = String(err?.message || err || "语音合成失败");
    logErr(`[kokoro] synthesize failed (${code}): ${message}`);
    post({ type: "error", requestId, code, message });
  }
}

if (hasParentPort) {
  parentPort.on("message", (event: any) => {
    const msg = event?.data ?? event;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "ping") {
      post({ type: "pong", requestId: msg.requestId });
      return;
    }
    if (msg.type === "synthesize") {
      queue = queue.then(() => handleSynthesize(msg)).catch(() => {});
    }
  });
  process.on("disconnect", () => process.exit(0));

  ensureInit().catch((err: any) => {
    post({
      type: "fatal",
      code: err?.code || "MODEL_LOAD_FAILED",
      message: String(err?.message || err || "Kokoro 模型加载失败"),
    });
  });
} else {
  // CLI self-test: node worker.cjs <text> <voice> <speed> <outputPath>
  const [text, voice, speed, outputPath] = process.argv.slice(2);
  if (!text || !outputPath) {
    console.error(
      "usage: node worker.cjs <text> <voice> <speed> <outputPath>"
    );
    process.exit(1);
  }
  (async () => {
    try {
      await ensureInit();
      const result = await solidify(
        text,
        voice || "",
        Number(speed || 1),
        outputPath,
        "cli",
        false
      );
      console.log(JSON.stringify({ ok: true, ...result }));
    } catch (err: any) {
      console.error(JSON.stringify({ ok: false, code: err?.code, message: err?.message }));
      process.exit(1);
    }
  })();
}
