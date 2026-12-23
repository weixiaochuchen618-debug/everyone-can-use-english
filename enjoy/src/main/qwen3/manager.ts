import { BrowserWindow, ipcMain, app } from "electron";
import { spawn, ChildProcess } from "node:child_process";
import path from "node:path";
import os from "node:os";
import fs from "fs-extra";
import crypto from "node:crypto";
import settings from "@main/settings";
import log from "@main/logger";
import echogarden from "@main/echogarden";
import {
  QWEN3_ENGINE,
  QWEN3_MAX_TEXT_LENGTH,
  QWEN3_MODEL,
  QWEN3_MODEL_ID,
  QWEN3_SAMPLING_RATE,
  normalizeQwen3Language,
  qwen3LanguageName,
  resolveQwen3Voice,
} from "@/shared/qwen3";

const logger = log.scope("qwen3");

const MODEL_VERSION = "qwen3-tts-12hz-0.6b-customvoice";
const WORKER_VERSION = "qwen3-enjoy-sidecar-1";
const ENGINE_NAME = "Qwen3-TTS 0.6B CustomVoice · 本地";
const MAX_TIMEOUT_MS = 60 * 60_000;
const MIN_TIMEOUT_MS = 10 * 60_000;

export type Qwen3Status = {
  available: boolean;
  state: "ready" | "unavailable" | "busy";
  engineName: string;
  modelVersion: string;
  workerVersion: string;
  error: string | null;
  runtimeDir: string;
  pythonPath: string;
  modelDir: string;
  workerPath: string;
  missing: string[];
};

export type Qwen3SynthesizeParams = {
  text: string;
  voice?: string;
  language?: string;
  model?: string;
};

export type Qwen3Segment = {
  text: string;
  startTime: number;
  endTime: number;
};

export type Qwen3SynthesisResult = {
  audio?: Uint8Array;
  filePath?: string;
  samplingRate: number;
  durationMs: number;
  sizeBytes: number;
  chunks: number;
  voice: string;
  model: string;
  language: string;
  characters: number;
  engine: string;
  segments: Qwen3Segment[];
  /** true when segments were refined to per-sentence timestamps via alignment */
  sentenceAligned?: boolean;
  device?: string;
  dtype?: string;
  loadMs?: number;
  synthMs?: number;
};

export class Qwen3Error extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "Qwen3Error";
    this.code = code;
  }
}

const qwen3Error = (code: string, message: string) =>
  new Qwen3Error(code, message);

type ActiveJob = {
  requestId: string;
  child: ChildProcess;
  outputPath: string;
  textPath: string;
  wantFile: boolean;
  voice: string;
  language: string;
  cancelled: boolean;
  resultMsg: any | null;
  errorMsg: any | null;
  stderr: string;
  timer: NodeJS.Timeout;
  resolve: (value: Qwen3SynthesisResult) => void;
  reject: (err: Error) => void;
};

class Qwen3Manager {
  private active: ActiveJob | null = null;
  private handlersRegistered = false;

  runtimeRoot(): string {
    if (process.env.ENJOY_QWEN3_ROOT) return process.env.ENJOY_QWEN3_ROOT;
    return path.join(app.getPath("appData"), "Enjoy", "qwen3-tts");
  }

  pythonPath(): string {
    const root = this.runtimeRoot();
    return process.platform === "win32"
      ? path.join(root, "venv", "Scripts", "python.exe")
      : path.join(root, "venv", "bin", "python");
  }

  modelDir(): string {
    return path.join(
      this.runtimeRoot(),
      "models",
      QWEN3_MODEL_ID
    );
  }

  workerScriptPath(): string {
    const envPath = process.env.ENJOY_QWEN3_WORKER;
    if (envPath && fs.existsSync(envPath)) return envPath;
    const candidates: string[] = [];
    if (app.isPackaged) {
      candidates.push(
        path.join(process.resourcesPath, "qwen3-worker", "qwen3_worker.py")
      );
    }
    candidates.push(
      path.resolve(app.getAppPath(), "..", "qwen3-worker", "qwen3_worker.py"),
      path.resolve(process.cwd(), "..", "qwen3-worker", "qwen3_worker.py"),
      path.resolve(process.cwd(), "qwen3-worker", "qwen3_worker.py")
    );
    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return candidates[0];
  }

  getStatus(): Qwen3Status {
    const runtimeDir = this.runtimeRoot();
    const pythonPath = this.pythonPath();
    const modelDir = this.modelDir();
    const workerPath = this.workerScriptPath();
    const missing: string[] = [];
    if (!fs.existsSync(workerPath)) missing.push(`worker 脚本缺失: ${workerPath}`);
    if (!fs.existsSync(pythonPath)) missing.push(`Python 运行环境缺失: ${pythonPath}`);
    if (
      !fs.existsSync(path.join(modelDir, "model.safetensors")) ||
      !fs.existsSync(path.join(modelDir, "speech_tokenizer", "model.safetensors"))
    ) {
      missing.push(`模型权重缺失: ${modelDir}`);
    }
    const available = missing.length === 0;
    return {
      available,
      state: available ? (this.active ? "busy" : "ready") : "unavailable",
      engineName: ENGINE_NAME,
      modelVersion: MODEL_VERSION,
      workerVersion: WORKER_VERSION,
      error: available
        ? null
        : `千问3本地引擎尚未安装或组件缺失：${missing.join("；")}`,
      runtimeDir,
      pythonPath,
      modelDir,
      workerPath,
      missing,
    };
  }

  private emitProgress(payload: {
    requestId?: string;
    phase?: string;
    chunk?: number;
    total?: number;
  }) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("qwen3-progress", payload);
      }
    }
  }

  private registerHandler(
    channel: string,
    fn: (...args: any[]) => Promise<any> | any
  ) {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { ok: true, data: await fn(event, ...args) };
      } catch (err: any) {
        logger.warn(channel, err?.code || "", err?.message || String(err));
        return {
          ok: false,
          error: {
            code: err?.code || "QWEN3_ERROR",
            message: err?.message || String(err),
          },
        };
      }
    });
  }

  registerIpcHandlers() {
    if (this.handlersRegistered) return;
    this.handlersRegistered = true;
    this.registerHandler("qwen3-get-status", () => this.getStatus());
    this.registerHandler(
      "qwen3-synthesize",
      async (_event, params: Qwen3SynthesizeParams) =>
        await this.synthesize(params, { toFile: false })
    );
    this.registerHandler(
      "qwen3-synthesize-to-file",
      async (_event, params: Qwen3SynthesizeParams) =>
        await this.synthesize(params, { toFile: true })
    );
    this.registerHandler("qwen3-cancel", () => this.cancel());
  }

  unregisterIpcHandlers() {
    if (!this.handlersRegistered) return;
    this.handlersRegistered = false;
    for (const channel of [
      "qwen3-get-status",
      "qwen3-synthesize",
      "qwen3-synthesize-to-file",
      "qwen3-cancel",
    ]) {
      ipcMain.removeHandler(channel);
    }
    this.shutdown();
  }

  cancel(): boolean {
    const job = this.active;
    if (!job) return false;
    job.cancelled = true;
    try {
      job.child.kill();
    } catch {}
    return true;
  }

  shutdown() {
    this.cancel();
  }

  private timeoutForText(textLength: number): number {
    // Measured ~4.3x realtime on RTX 2070 SUPER (bf16); keep generous headroom
    // for slower machines / CPU fallback while capping at one hour.
    return Math.min(
      MAX_TIMEOUT_MS,
      Math.max(MIN_TIMEOUT_MS, textLength * 2500)
    );
  }

  /**
   * Refine the chunk-level timestamps returned by the worker into
   * sentence-level segments by aligning the rendered WAV with the sentence
   * list using echogarden (DTW, local eSpeak reference; no model downloads).
   * Returns null when alignment fails or the sentence count does not match,
   * so callers can fall back to the original chunk-level segments.
   */
  private async alignSentenceSegments(
    audioPath: string,
    sentences: string[],
    languageCode: string,
    durationMs: number
  ): Promise<Qwen3Segment[] | null> {
    const cleaned = sentences.map((s) => String(s || "").trim()).filter(Boolean);
    if (!cleaned.length) return null;
    // Insert explicit spaces between sentences so words like "time.To" are
    // tokenized as separate sentence-final words during alignment.
    const transcript = cleaned.join(" ");
    const lang = String(languageCode || "zh-CN")
      .split("-")[0]
      .toLowerCase();
    const timeoutMs = Math.min(
      120000,
      Math.max(30000, Number(durationMs || 0) * 2)
    );
    let timer: NodeJS.Timeout | null = null;
    try {
      logger.debug("qwen3 sentence alignment started", {
        sentences: cleaned.length,
        language: lang,
        durationMs,
      });
      const alignment: any = await Promise.race([
        echogarden.align(audioPath, transcript, {
          engine: "dtw",
          language: lang,
        } as any),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("alignment timeout")),
            timeoutMs
          );
        }),
      ]);
      const entries: any[] = [];
      for (const entry of alignment?.timeline || []) {
        if (entry?.type === "sentence") {
          entries.push(entry);
        } else if (Array.isArray(entry?.timeline)) {
          for (const child of entry.timeline) {
            if (
              child?.type === "sentence" ||
              (!child?.type && typeof child?.text === "string")
            ) {
              entries.push(child);
            }
          }
        }
      }
      if (entries.length !== cleaned.length) {
        logger.warn("qwen3 sentence alignment count mismatch", {
          expected: cleaned.length,
          got: entries.length,
        });
        return null;
      }
      const segments: Qwen3Segment[] = [];
      for (let index = 0; index < entries.length; index++) {
        const start = Number(entries[index]?.startTime);
        const end = Number(entries[index]?.endTime);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
          logger.warn("qwen3 sentence alignment invalid entry", { index });
          return null;
        }
        segments.push({
          text: cleaned[index],
          startTime: Math.round(start * 1000) / 1000,
          endTime: Math.round(end * 1000) / 1000,
        });
      }
      for (let index = 1; index < segments.length; index++) {
        if (segments[index].startTime < segments[index - 1].endTime) {
          logger.warn("qwen3 sentence alignment overlapping entries", { index });
          return null;
        }
      }
      logger.debug("qwen3 sentence alignment finished", {
        segments: segments.length,
        first: segments[0]?.startTime,
        last: segments[segments.length - 1]?.endTime,
      });
      return segments;
    } catch (err: any) {
      logger.warn("qwen3 sentence alignment failed, falling back to chunks", {
        error: err?.message || String(err),
      });
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async synthesize(
    params: Qwen3SynthesizeParams,
    options: { toFile?: boolean } = {}
  ): Promise<Qwen3SynthesisResult> {
    const text = String(params?.text ?? "").trim();
    if (!text) {
      throw qwen3Error("TEXT_EMPTY", "请输入要合成的文本");
    }
    if (text.length > QWEN3_MAX_TEXT_LENGTH) {
      throw qwen3Error(
        "TEXT_TOO_LONG",
        `文本过长，千问3 单次最多支持 ${QWEN3_MAX_TEXT_LENGTH} 个字符`
      );
    }
    if (this.active) {
      throw qwen3Error(
        "QWEN3_BUSY",
        "千问3 正在合成中，请等待当前任务完成或取消后再试"
      );
    }

    const status = this.getStatus();
    if (!status.available) {
      throw qwen3Error(
        "QWEN3_NOT_INSTALLED",
        status.error || "千问3本地引擎尚未安装或组件缺失"
      );
    }

    const language = normalizeQwen3Language(params?.language);
    const voice = resolveQwen3Voice(params?.voice, language);
    const languageName = qwen3LanguageName(language);
    const model =
      params?.model && String(params.model).startsWith(QWEN3_ENGINE)
        ? String(params.model)
        : QWEN3_MODEL;
    const wantFile = Boolean(options.toFile);

    const outDir = path.join(settings.cachePath(), "qwen3");
    await fs.ensureDir(outDir);
    const safeVoice = voice.replace(/[^a-zA-Z0-9_-]/g, "") || "voice";
    const outputPath = path.join(
      outDir,
      `qwen3-${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeVoice}.wav`
    );
    const requestId = crypto.randomUUID();
    const textPath = path.join(
      os.tmpdir(),
      `enjoy-qwen3-${requestId}.txt`
    );
    await fs.writeFile(textPath, text, "utf8");

    return await new Promise<Qwen3SynthesisResult>((resolve, reject) => {
      const timeoutMs = this.timeoutForText(text.length);
      let child: ChildProcess;
      try {
        const env: Record<string, string | undefined> = {
          ...process.env,
          PYTHONIOENCODING: "utf-8",
          PYTHONUTF8: "1",
          HF_HUB_OFFLINE: "1",
          TRANSFORMERS_OFFLINE: "1",
        };
        delete env.ELECTRON_RUN_AS_NODE;
        child = spawn(
          status.pythonPath,
          [
            status.workerPath,
            "--text-file",
            textPath,
            "--voice",
            voice,
            "--language",
            language,
            "--output",
            outputPath,
            "--model-dir",
            status.modelDir,
          ],
          {
            env,
            windowsHide: true,
            stdio: ["ignore", "pipe", "pipe"],
          }
        );
      } catch (err: any) {
        fs.remove(textPath).catch(() => {});
        reject(
          qwen3Error(
            "WORKER_SPAWN_FAILED",
            `无法启动千问3本地合成进程: ${err?.message || err}`
          )
        );
        return;
      }

      const job: ActiveJob = {
        requestId,
        child,
        outputPath,
        textPath,
        wantFile,
        voice,
        language,
        cancelled: false,
        resultMsg: null,
        errorMsg: null,
        stderr: "",
        timer: setTimeout(() => {
          if (this.active !== job) return;
          job.cancelled = true;
          job.errorMsg = {
            code: "SYNTH_TIMEOUT",
            message: "千问3 本地语音合成超时，请缩短文本后重试",
          };
          try {
            child.kill();
          } catch {}
        }, timeoutMs),
        resolve,
        reject,
      };
      this.active = job;
      logger.debug("qwen3 synthesis started", {
        requestId,
        voice,
        language,
        chars: text.length,
      });

      let buffer = "";
      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        if (!trimmed.startsWith("{")) {
          logger.debug("qwen3 worker output:", trimmed.slice(0, 300));
          return;
        }
        let msg: any;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          logger.debug("qwen3 worker non-json line:", trimmed.slice(0, 300));
          return;
        }
        if (msg.type === "status") {
          this.emitProgress({
            requestId,
            phase: msg.phase || "loading",
            chunk: 0,
            total: 0,
          });
        } else if (msg.type === "progress") {
          this.emitProgress({
            requestId,
            phase: "synthesizing",
            chunk: Number(msg.chunk) || 0,
            total: Number(msg.total) || 0,
          });
        } else if (msg.type === "result") {
          job.resultMsg = msg;
        } else if (msg.type === "error") {
          job.errorMsg = msg;
        }
      };

      child.stdout?.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          handleLine(line);
        }
      });
      child.stderr?.on("data", (chunk) => {
        const textChunk = chunk.toString("utf8");
        job.stderr = (job.stderr + textChunk).slice(-8000);
      });
      child.on("error", (err) => {
        if (this.active !== job) return;
        clearTimeout(job.timer);
        this.active = null;
        fs.remove(textPath).catch(() => {});
        fs.remove(outputPath).catch(() => {});
        reject(
          qwen3Error(
            "WORKER_SPAWN_FAILED",
            `无法运行千问3本地合成进程: ${err?.message || err}`
          )
        );
      });
      child.on("close", (code) => {
        if (this.active !== job) return;
        clearTimeout(job.timer);
        this.active = null;
        if (buffer.trim()) handleLine(buffer);
        fs.remove(textPath).catch(() => {});

        if (job.cancelled) {
          fs.remove(outputPath).catch(() => {});
          const cancelledByUser =
            job.errorMsg?.code !== "SYNTH_TIMEOUT";
          reject(
            job.errorMsg
              ? qwen3Error(
                  job.errorMsg.code || "SYNTH_CANCELLED",
                  job.errorMsg.message || "千问3 本地语音合成超时"
                )
              : qwen3Error(
                  "QWEN3_CANCELLED",
                  cancelledByUser ? "已取消千问3语音合成" : "千问3 本地语音合成已停止"
                )
          );
          return;
        }

        if (code !== 0 || !job.resultMsg) {
          fs.remove(outputPath).catch(() => {});
          const message =
            job.errorMsg?.message ||
            (job.stderr || "").trim().slice(-500) ||
            `千问3 本地合成进程异常退出 (${code})`;
          logger.warn("qwen3 synthesis failed", {
            code,
            message,
            stderr: job.stderr.slice(-2000),
          });
          reject(
            qwen3Error(job.errorMsg?.code || "QWEN3_SYNTH_FAILED", message)
          );
          return;
        }

        const msg = job.resultMsg;
        const synthesizedPath = String(msg.outputPath || outputPath);
        const chunkSegments: Qwen3Segment[] = Array.isArray(msg.segments)
          ? msg.segments
          : [];
        const sentences: string[] = Array.isArray(msg.sentences)
          ? msg.sentences
              .map((item: any) => String(item || "").trim())
              .filter(Boolean)
          : [];
        const durationMs = Number(msg.durationMs) || 0;
        const base: Qwen3SynthesisResult = {
          samplingRate: Number(msg.samplingRate) || QWEN3_SAMPLING_RATE,
          durationMs,
          sizeBytes: Number(msg.sizeBytes) || 0,
          chunks: Number(msg.chunks) || 0,
          voice: String(msg.voice || job.voice),
          model,
          language: String(msg.language || languageName),
          characters: Number(msg.characters) || text.length,
          engine: QWEN3_ENGINE,
          segments: chunkSegments,
          device: msg.device,
          dtype: msg.dtype,
          loadMs: Number(msg.loadMs) || 0,
          synthMs: Number(msg.synthMs) || 0,
        };
        const finish = async () => {
          try {
            // The audio is synthesized in multi-sentence chunks (natural
            // prosody); refine chunk-level timestamps into sentence-level ones
            // via audio alignment. Fall back to chunk segments on any failure.
            const shouldAlign =
              sentences.length > 1 || sentences.length !== chunkSegments.length;
            const aligned = shouldAlign
              ? await this.alignSentenceSegments(
                  synthesizedPath,
                  sentences,
                  language,
                  durationMs
                )
              : null;
            const result: Qwen3SynthesisResult = {
              ...base,
              segments: aligned || chunkSegments,
              sentenceAligned: Boolean(aligned),
            };
            if (wantFile) {
              job.resolve({
                ...result,
                filePath: synthesizedPath,
              });
            } else {
              const buf = await fs.readFile(synthesizedPath);
              await fs.remove(synthesizedPath).catch(() => {});
              job.resolve({
                ...result,
                audio: new Uint8Array(
                  buf.buffer,
                  buf.byteOffset,
                  buf.byteLength
                ),
              });
            }
          } catch (err: any) {
            await fs.remove(synthesizedPath).catch(() => {});
            job.reject(
              qwen3Error(
                "RESULT_READ_FAILED",
                `读取合成音频失败: ${err?.message || err}`
              )
            );
          }
        };
        void finish();
      });
    });
  }
}

export const qwen3Manager = new Qwen3Manager();
export default qwen3Manager;
