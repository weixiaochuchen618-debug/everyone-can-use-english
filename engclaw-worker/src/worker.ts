/**
 * Engclaw local pronunciation worker for Enjoy Desktop 0.7.9.
 *
 * Runs inside an Electron utilityProcess (packaged) or a Node child process
 * (development tests). It never opens a network port and never uploads audio.
 *
 * Protocol (JSON messages over parentPort / child_process IPC):
 *   in : { type: 'analyze', requestId, audioPath, referenceText, language? }
 *   in : { type: 'cancel', requestId }
 *   in : { type: 'shutdown' }
 *   out: { type: 'state', stage: 'loading-models' }
 *   out: { type: 'ready', engine, workerVersion, initMs }
 *   out: { type: 'progress', requestId, stage }
 *   out: { type: 'result', requestId, result, elapsedMs, engine, workerVersion }
 *   out: { type: 'error', requestId, code, message }
 *   out: { type: 'fatal', code, message }
 */
import { readFileSync, existsSync, createReadStream, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { CachedPhonemizer } from "@engclaw/pronounce";
import { analyzeRecording } from "../vendor/apps/desktop/src/utility/analyze";
import { EspeakProcess } from "../vendor/apps/desktop/src/utility/espeak";
import { DEFAULT_KOKORO_FILES, loadKokoro } from "../vendor/apps/desktop/src/utility/kokoro";
import { loadModelAdapter, ortBackend } from "../vendor/apps/desktop/src/utility/model-adapter";
import { loadMoonshine, MOONSHINE_FILES } from "../vendor/apps/desktop/src/utility/moonshine";
import { loadSwiftF0 } from "../vendor/apps/desktop/src/utility/pitch";
import { loadSileroVad } from "../vendor/apps/desktop/src/utility/vad";
import { createSession } from "../vendor/apps/desktop/src/utility/sessions";
import type { AnalyzeDeps, Control } from "../vendor/apps/desktop/src/utility/analyze";

const WORKER_VERSION = "engclaw-0.8.0-enjoy-worker-1";
const ENGINE = "Engclaw 0.8.0 · CPU";
const ROOT = process.env.ENJOY_ENGCLAW_ROOT || __dirname;

const parentPort = (process as any).parentPort;
const hasParentPort = Boolean(parentPort);

type OutMessage =
  | { type: "state"; stage: string }
  | { type: "ready"; engine: string; workerVersion: string; initMs: number }
  | { type: "progress"; requestId: string; stage: string }
  | { type: "result"; requestId: string; result: any; elapsedMs: number; engine: string; workerVersion: string }
  | { type: "error"; requestId: string; code: string; message: string }
  | { type: "fatal"; code: string; message: string };

function post(msg: OutMessage): void {
  if (hasParentPort) {
    parentPort.postMessage(msg);
  } else if (typeof process.send === "function") {
    process.send(msg);
  }
}

function onMessage(handler: (msg: any) => void): void {
  if (hasParentPort) {
    parentPort.on("message", (event: any) => handler(event?.data ?? event));
  } else {
    process.on("message", handler);
  }
}

const model = (...parts: string[]) => join(ROOT, "models", ...parts);
const asset = (...parts: string[]) => join(ROOT, "assets", ...parts);
const cpu = (path: string) => createSession(path, ["cpu"]);

let espeak: EspeakProcess | null = null;
let deps: AnalyzeDeps | null = null;
let initPromise: Promise<AnalyzeDeps> | null = null;
let initError: Error | null = null;

/**
 * The local audio adapter in main always converts recordings to 16 kHz, mono,
 * signed 16-bit PCM WAV. Parse chunks instead of assuming a fixed header size.
 */
function loadPcm16kMonoWav(path: string): Float32Array {
  if (!existsSync(path)) throw new Error("AUDIO_FILE_MISSING");
  const buf = readFileSync(path);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("INVALID_WAV");
  }
  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "fmt " && size >= 16 && start + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(start);
      channels = buf.readUInt16LE(start + 2);
      sampleRate = buf.readUInt32LE(start + 4);
      bitsPerSample = buf.readUInt16LE(start + 14);
    } else if (id === "data") {
      dataOffset = start;
      dataLength = Math.min(size, buf.length - start);
      break;
    }
    offset = start + size + (size % 2);
  }
  if (audioFormat !== 1 || channels !== 1 || sampleRate !== 16000 || bitsPerSample !== 16 || dataOffset < 0) {
    throw new Error("UNSUPPORTED_AUDIO_FORMAT");
  }
  const sampleCount = Math.floor(dataLength / 2);
  if (sampleCount === 0) throw new Error("EMPTY_AUDIO");
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = buf.readInt16LE(dataOffset + i * 2) / 32768;
  }
  return out;
}

type ManifestEntry = { path: string; size: number; sha256: string };
type ModelManifest = { version: string; algorithm: string; files: ManifestEntry[] };

function hashFile(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(path);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * Verifies the bundled model/assets manifest. File sizes are always checked;
 * SHA256 hashing runs when ENJOY_ENGCLAW_VERIFY_FULL=1 (or during release
 * verification) to avoid adding several seconds to every cold start.
 */
async function verifyBundledAssets(): Promise<{ version: string; files: number }> {
  const manifestPath = join(ROOT, "manifest.json");
  if (!existsSync(manifestPath)) throw new Error("MODEL_MANIFEST_MISSING");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ModelManifest;
  if (!manifest?.files || !Array.isArray(manifest.files)) {
    throw new Error("MODEL_MANIFEST_INVALID");
  }
  const full = /^(1|true|yes)$/i.test(process.env.ENJOY_ENGCLAW_VERIFY_FULL || "");
  for (const entry of manifest.files) {
    const file = join(ROOT, entry.path);
    if (!existsSync(file)) throw new Error(`MODEL_FILE_MISSING:${entry.path}`);
    const st = statSync(file);
    if (!st.isFile() || st.size !== entry.size) {
      throw new Error(`MODEL_INTEGRITY_FAILED:${entry.path}`);
    }
    if (full) {
      const digest = await hashFile(file);
      if (digest !== entry.sha256) {
        throw new Error(`MODEL_CHECKSUM_MISMATCH:${entry.path}`);
      }
    }
  }
  return { version: manifest.version || "engclaw-0.8.0-models-1", files: manifest.files.length };
}

async function loadDeps(): Promise<AnalyzeDeps> {
  if (deps) return deps;
  if (initError) throw initError;
  if (!initPromise) {
    initPromise = (async () => {
      const t0 = performance.now();
      post({ type: "state", stage: "loading-models" });
      try {
        await verifyBundledAssets();
        espeak = new EspeakProcess({
          binary: asset("espeak-ng", "espeak-ng.exe"),
          dataPath: asset("espeak-ng"),
        });
        const phonemizer = new CachedPhonemizer(espeak);
        const stt = await loadMoonshine(model("stt-en", MOONSHINE_FILES), cpu);
        const vad = await loadSileroVad(asset("vad", "silero_vad_16k_op15.onnx"), cpu);
        const transcribe = async (audio: Float32Array) =>
          (await stt.transcribe(audio, vad, () => {})).text;
        const pitch = await loadSwiftF0(asset("pitch", "swiftf0.onnx"), cpu);
        const kokoro = await loadKokoro(
          { dir: model("tts-ref"), ...DEFAULT_KOKORO_FILES },
          (lines) => espeak!.phonemize(lines),
          ["cpu"],
        );
        const phone = await loadModelAdapter(model("phone"), (p) => ortBackend(p, cpu));
        const built: AnalyzeDeps = {
          phone,
          transcribe,
          phonemizer,
          reference: (text: string) => kokoro.synthesize(text),
          pitch,
        };
        // Warm the heavy ONNX sessions / TTS once during worker startup so the
        // user's first real analysis is not hit by lazy kernel compilation.
        const warmAudio = new Float32Array(16000);
        const warmers: Array<() => Promise<unknown>> = [
          () => phone.run(warmAudio),
          () => built.reference("Hello."),
          () => built.transcribe(warmAudio),
        ];
        for (const warm of warmers) {
          try {
            await warm();
          } catch {}
        }
        deps = built;
        const initMs = Math.round(performance.now() - t0);
        post({ type: "ready", engine: ENGINE, workerVersion: WORKER_VERSION, initMs });
        return deps;
      } catch (err: any) {
        initError = err instanceof Error ? err : new Error(String(err));
        throw initError;
      }
    })();
  }
  return initPromise;
}

type AnalyzeRequest = {
  type: "analyze";
  requestId: string;
  audioPath: string;
  referenceText: string;
  language?: string;
};

type CurrentJob = {
  requestId: string;
  cancelled: boolean;
};

let currentJob: CurrentJob | null = null;
let busy = false;
const queue: AnalyzeRequest[] = [];

function errorCode(err: any, cancelled: boolean): string {
  if (cancelled) return "CANCELLED";
  const msg = String(err?.message || err || "");
  if (msg.includes("AUDIO_FILE_MISSING")) return "AUDIO_FILE_MISSING";
  if (msg.includes("INVALID_WAV") || msg.includes("UNSUPPORTED_AUDIO_FORMAT")) return "UNSUPPORTED_AUDIO_FORMAT";
  if (msg.includes("EMPTY_AUDIO")) return "EMPTY_AUDIO";
  if (msg.includes("has no speakable words")) return "NO_SPEAKABLE_WORDS";
  if (msg.includes("CANCELLED")) return "CANCELLED";
  if (err?.code) return String(err.code);
  return "INFERENCE_FAILED";
}

function fail(requestId: string, code: string, message: string): void {
  post({ type: "error", requestId, code, message });
}

async function drain(): Promise<void> {
  if (busy) return;
  const req = queue.shift();
  if (!req) return;
  busy = true;
  currentJob = { requestId: req.requestId, cancelled: false };
  const job = currentJob;
  const t0 = performance.now();
  try {
    const reference = (req.referenceText || "").trim();
    if (!reference) throw new Error("NO_SPEAKABLE_WORDS");
    if (req.language && !req.language.toLowerCase().startsWith("en")) {
      const err: any = new Error("Unsupported language");
      err.code = "UNSUPPORTED_LANGUAGE";
      throw err;
    }
    const audio = loadPcm16kMonoWav(req.audioPath);
    const d = await loadDeps();
    const ctl: Control = {
      stage: (stage) => {
        if (!job.cancelled) post({ type: "progress", requestId: req.requestId, stage });
      },
      check: () => {
        if (job.cancelled) {
          const err: any = new Error("CANCELLED");
          err.code = "CANCELLED";
          throw err;
        }
      },
    };
    ctl.stage("scoring");
    const result = await analyzeRecording(d, audio, reference, "en", ctl);
    if (job.cancelled || currentJob !== job) {
      fail(req.requestId, "CANCELLED", "Local analysis was cancelled");
      return;
    }
    post({
      type: "result",
      requestId: req.requestId,
      result,
      elapsedMs: Math.round(performance.now() - t0),
      engine: ENGINE,
      workerVersion: WORKER_VERSION,
    });
  } catch (err: any) {
    fail(req.requestId, errorCode(err, job.cancelled), job.cancelled ? "Local analysis was cancelled" : String(err?.message || err || "Local analysis failed"));
  } finally {
    if (currentJob === job) currentJob = null;
    busy = false;
    void drain();
  }
}

function cancel(requestId: string): void {
  if (currentJob && currentJob.requestId === requestId) {
    currentJob.cancelled = true;
    return;
  }
  const idx = queue.findIndex((item) => item.requestId === requestId);
  if (idx >= 0) {
    queue.splice(idx, 1);
    fail(requestId, "CANCELLED", "Local analysis was cancelled");
  }
}

function handleMessage(msg: any): void {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "analyze") {
    if (!msg.requestId || !msg.audioPath || typeof msg.referenceText !== "string") {
      fail(String(msg.requestId || "unknown"), "INVALID_INPUT", "Invalid analyze request");
      return;
    }
    queue.push({ type: "analyze", requestId: msg.requestId, audioPath: msg.audioPath, referenceText: msg.referenceText, language: msg.language });
    void drain();
    return;
  }
  if (msg.type === "cancel") {
    cancel(String(msg.requestId || ""));
    return;
  }
  if (msg.type === "shutdown") {
    process.exit(0);
  }
}

function shutdown(): void {
  try {
    espeak?.dispose();
  } catch {}
  if (!hasParentPort) process.exit(0);
}

onMessage(handleMessage);
process.on("disconnect", shutdown);

// Start loading immediately. The main process only forks this worker after the
// user opts into the experimental local engine (or requests preload).
void loadDeps().catch((err: any) => {
  post({ type: "fatal", code: "MODEL_LOAD_FAILED", message: String(err?.message || err) });
});
