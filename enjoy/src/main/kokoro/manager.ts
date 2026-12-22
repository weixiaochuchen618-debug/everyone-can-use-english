import { BrowserWindow, ipcMain, utilityProcess, app } from "electron";
import path from "node:path";
import fs from "fs-extra";
import crypto from "node:crypto";
import settings from "@main/settings";
import log from "@main/logger";
import { KOKORO_MAX_TEXT_LENGTH } from "@/shared/kokoro";

const logger = log.scope("kokoro");

const MODEL_VERSION = "kokoro-82m-v1.1-zh+v1.0-onnx-q8";
const WORKER_VERSION = "kokoro-multi-enjoy-worker-1";
const ENGINE_NAME = "Kokoro-82M v1.1-zh / v1.0 · 本地";
const READY_TIMEOUT_MS = 60_000;
const MIN_SPEED = 0.5;
const MAX_SPEED = 2.0;

export type KokoroWorkerState =
  | "stopped"
  | "starting"
  | "ready"
  | "busy"
  | "error";

export type KokoroStatus = {
  state: KokoroWorkerState;
  ready: boolean;
  engineName: string;
  modelVersion: string;
  workerVersion: string;
  error: string | null;
  initMs: number | null;
  voices: string[] | null;
};

export type KokoroSynthesizeParams = {
  text: string;
  voice?: string;
  speed?: number;
  /** "kokoro/v1.1-zh" (Chinese) or "kokoro/v1.0" (English). */
  model?: string;
};

export type KokoroSegment = {
  text: string;
  startTime: number;
  endTime: number;
};

export type KokoroSynthesisResult = {
  audio?: Uint8Array;
  filePath?: string;
  samplingRate: number;
  durationMs: number;
  sizeBytes: number;
  chunks: number;
  voice: string;
  model: string;
  characters: number;
  engine: string;
  segments: KokoroSegment[];
};

export class KokoroError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "KokoroError";
    this.code = code;
  }
}

const kokoroError = (code: string, message: string) =>
  new KokoroError(code, message);

type Job = {
  requestId: string;
  outputPath: string;
  wantFile: boolean;
  resolve: (value: KokoroSynthesisResult) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

class KokoroManager {
  private child: any = null;
  private readyPromise: Promise<void> | null = null;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;
  private readyTimer: NodeJS.Timeout | null = null;
  private jobs = new Map<string, Job>();
  private stopping = false;
  private handlersRegistered = false;

  private status: KokoroStatus = {
    state: "stopped",
    ready: false,
    engineName: ENGINE_NAME,
    modelVersion: MODEL_VERSION,
    workerVersion: WORKER_VERSION,
    error: null,
    initMs: null,
    voices: null,
  };

  private publicStatus(): KokoroStatus {
    return { ...this.status };
  }

  private emitState() {
    const status = this.publicStatus();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("kokoro-state", status);
      }
    }
  }

  private emitProgress(msg: any) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("kokoro-progress", {
          requestId: msg.requestId,
          chunks: msg.chunks || 0,
          pieces: msg.pieces || 0,
        });
      }
    }
  }

  workerRoot(): string {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, "kokoro-worker");
    }
    const candidates = [
      process.env.ENJOY_KOKORO_ROOT,
      path.resolve(app.getAppPath(), "..", "kokoro-worker"),
      path.resolve(process.cwd(), "..", "kokoro-worker"),
      path.resolve(process.cwd(), "kokoro-worker"),
    ].filter(Boolean) as string[];
    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, "worker.cjs"))) return dir;
    }
    return candidates[0];
  }

  private ortDir(root: string): string {
    const candidates: string[] = [];
    if (app.isPackaged) {
      candidates.push(
        path.join(process.resourcesPath, "node_modules", "onnxruntime-node")
      );
    }
    candidates.push(
      path.resolve(root, "..", "node_modules", "onnxruntime-node"),
      path.resolve(app.getAppPath(), "..", "node_modules", "onnxruntime-node"),
      path.resolve(app.getAppPath(), "node_modules", "onnxruntime-node")
    );
    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    }
    return "";
  }

  private registerHandler(
    channel: string,
    fn: (...args: any[]) => Promise<any>
  ) {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { ok: true, data: await fn(event, ...args) };
      } catch (err: any) {
        logger.warn(channel, err?.code || "", err?.message || String(err));
        return {
          ok: false,
          error: {
            code: err?.code || "KOKORO_ERROR",
            message: err?.message || String(err),
          },
        };
      }
    });
  }

  registerIpcHandlers() {
    if (this.handlersRegistered) return;
    this.handlersRegistered = true;
    this.registerHandler("kokoro-get-status", async () => this.publicStatus());
    this.registerHandler(
      "kokoro-synthesize",
      async (_event, params: KokoroSynthesizeParams) =>
        await this.synthesize(params, { toFile: false })
    );
    this.registerHandler(
      "kokoro-synthesize-to-file",
      async (_event, params: KokoroSynthesizeParams) =>
        await this.synthesize(params, { toFile: true })
    );
  }

  unregisterIpcHandlers() {
    if (!this.handlersRegistered) return;
    this.handlersRegistered = false;
    for (const channel of [
      "kokoro-get-status",
      "kokoro-synthesize",
      "kokoro-synthesize-to-file",
    ]) {
      ipcMain.removeHandler(channel);
    }
    this.shutdown();
  }

  shutdown() {
    this.stopWorker(kokoroError("APP_QUIT", "Application is quitting"));
    this.status.state = "stopped";
    this.status.ready = false;
    this.emitState();
  }

  private ensureWorker(): Promise<void> {
    if (this.child && this.status.ready) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;

    const root = this.workerRoot();
    const workerPath = path.join(root, "worker.cjs");
    if (!fs.existsSync(workerPath)) {
      const err = kokoroError(
        "WORKER_NOT_FOUND",
        "本地语音合成组件未找到，请确认应用安装完整或重新构建 kokoro-worker"
      );
      this.status.state = "error";
      this.status.ready = false;
      this.status.error = err.message;
      this.emitState();
      return Promise.reject(err);
    }

    this.status.error = null;
    this.status.state = "starting";
    this.status.ready = false;
    this.emitState();

    let child: any;
    try {
      const env: Record<string, string | undefined> = {
        ...process.env,
        ENJOY_KOKORO_ROOT: root,
      };
      // Do not inherit a global ELECTRON_RUN_AS_NODE from launcher shells.
      delete env.ELECTRON_RUN_AS_NODE;
      const ortDir = this.ortDir(root);
      if (ortDir) env.ENJOY_KOKORO_ORT_DIR = ortDir;
      child = utilityProcess.fork(workerPath, [], {
        env,
        stdio: "pipe",
        serviceName: "Enjoy Kokoro TTS",
      });
    } catch (err: any) {
      const e = kokoroError(
        "WORKER_SPAWN_FAILED",
        `无法启动本地语音合成进程: ${err?.message || err}`
      );
      this.status.state = "error";
      this.status.ready = false;
      this.status.error = e.message;
      this.emitState();
      return Promise.reject(e);
    }

    this.child = child;
    try {
      child.stdout?.on("data", (chunk: any) => {
        const text = String(chunk || "").trim();
        if (text) logger.debug(text);
      });
      child.stderr?.on("data", (chunk: any) => {
        const text = String(chunk || "").trim();
        if (text) logger.warn(text);
      });
    } catch {}

    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        if (!this.status.ready) {
          const err = kokoroError(
            "WORKER_READY_TIMEOUT",
            "本地语音合成模型加载超时，请重试"
          );
          this.rejectReady(err);
          this.stopWorker(err);
          this.status.state = "error";
          this.status.ready = false;
          this.status.error = err.message;
          this.emitState();
        }
      }, READY_TIMEOUT_MS);
    });

    child.on("message", (msg: any) => this.onWorkerMessage(msg, child));
    child.on("exit", (code: number) => this.onWorkerExit(code, child));

    return this.readyPromise;
  }

  private resolveReady() {
    if (this.readyTimer) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    const resolve = this.readyResolve;
    this.readyResolve = null;
    this.readyReject = null;
    if (resolve) resolve();
  }

  private rejectReady(err: Error) {
    if (this.readyTimer) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    const reject = this.readyReject;
    this.readyReject = null;
    this.readyResolve = null;
    this.readyPromise = null;
    if (reject) reject(err);
  }

  private onWorkerMessage(msg: any, child: any) {
    if (this.child !== child || !msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "ready": {
        this.status.state = "ready";
        this.status.ready = true;
        this.status.error = null;
        this.status.engineName = msg.engine || ENGINE_NAME;
        this.status.workerVersion = msg.workerVersion || WORKER_VERSION;
        this.status.initMs =
          typeof msg.initMs === "number" ? msg.initMs : null;
        this.status.voices = Array.isArray(msg.voices) ? msg.voices : null;
        this.resolveReady();
        this.emitState();
        break;
      }
      case "progress": {
        this.emitProgress(msg);
        break;
      }
      case "result": {
        const job = this.jobs.get(msg.requestId);
        if (!job) break;
        this.jobs.delete(msg.requestId);
        clearTimeout(job.timer);
        void this.completeJob(job, msg);
        break;
      }
      case "error": {
        const job = this.jobs.get(msg.requestId);
        if (!job) break;
        this.jobs.delete(msg.requestId);
        clearTimeout(job.timer);
        fs.remove(job.outputPath).catch(() => {});
        job.reject(
          kokoroError(
            msg.code || "SYNTH_FAILED",
            msg.message || "本地语音合成失败"
          )
        );
        this.refreshIdleState();
        break;
      }
      case "fatal": {
        const err = kokoroError(
          msg.code || "MODEL_LOAD_FAILED",
          msg.message || "Kokoro 本地模型加载失败"
        );
        this.rejectReady(err);
        this.status.state = "error";
        this.status.ready = false;
        this.status.error = err.message;
        this.stopWorker(err);
        this.status.state = "error";
        this.status.ready = false;
        this.status.error = err.message;
        this.emitState();
        break;
      }
    }
  }

  private async completeJob(job: Job, msg: any) {
    const base = {
      samplingRate: Number(msg.samplingRate) || 24000,
      durationMs: Number(msg.durationMs) || 0,
      sizeBytes: Number(msg.sizeBytes) || 0,
      chunks: Number(msg.chunks) || 0,
      voice: String(msg.voice || ""),
      model: String(msg.model || ""),
      characters: Number(msg.characters) || 0,
      engine: "kokoro",
      segments: Array.isArray(msg.segments) ? msg.segments : [],
    };
    try {
      if (job.wantFile) {
        job.resolve({ ...base, filePath: String(msg.outputPath) });
      } else {
        const buf = await fs.readFile(msg.outputPath);
        await fs.remove(msg.outputPath).catch(() => {});
        job.resolve({
          ...base,
          audio: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
        });
      }
    } catch (err: any) {
      await fs.remove(msg.outputPath).catch(() => {});
      job.reject(
        kokoroError(
          "RESULT_READ_FAILED",
          `读取合成音频失败: ${err?.message || err}`
        )
      );
    } finally {
      this.refreshIdleState();
    }
  }

  private refreshIdleState() {
    if (this.status.ready && !this.stopping) {
      this.status.state = this.jobs.size > 0 ? "busy" : "ready";
      this.emitState();
    }
  }

  private onWorkerExit(code: number, child: any) {
    if (this.child !== child) return;
    this.child = null;
    const wasStopping = this.stopping;
    const err = kokoroError(
      "WORKER_EXITED",
      `本地语音合成进程异常退出 (${code})，请重试`
    );
    this.rejectReady(err);
    this.status.ready = false;
    this.status.state = wasStopping ? "stopped" : "error";
    this.status.error = wasStopping ? null : err.message;
    this.rejectAllJobs(err);
    this.emitState();
  }

  private rejectAllJobs(err: Error) {
    for (const job of this.jobs.values()) {
      clearTimeout(job.timer);
      fs.remove(job.outputPath).catch(() => {});
      job.reject(err);
    }
    this.jobs.clear();
    this.readyPromise = null;
  }

  private stopWorker(reason?: Error) {
    const child = this.child;
    this.child = null;
    this.stopping = true;
    if (this.readyTimer) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    const reject = this.readyReject;
    this.readyReject = null;
    this.readyResolve = null;
    this.readyPromise = null;
    if (reject) reject(reason || kokoroError("WORKER_STOPPED", "Worker stopped"));
    if (child) {
      try {
        child.kill();
      } catch {}
    }
    this.status.ready = false;
    this.status.state = "stopped";
    this.rejectAllJobs(
      reason || kokoroError("WORKER_STOPPED", "本地语音合成已停止")
    );
    this.stopping = false;
  }

  private timeoutForText(textLength: number): number {
    // 1x realtime is typical on CPU; allow generous headroom for slower machines.
    return Math.min(45 * 60_000, 120_000 + textLength * 500);
  }

  async synthesize(
    params: KokoroSynthesizeParams,
    options: { toFile?: boolean } = {}
  ): Promise<KokoroSynthesisResult> {
    const text = String(params?.text ?? "").trim();
    if (!text) {
      throw kokoroError("TEXT_EMPTY", "请输入要合成的文本");
    }
    if (text.length > KOKORO_MAX_TEXT_LENGTH) {
      throw kokoroError(
        "TEXT_TOO_LONG",
        `文本过长，单次最多支持 ${KOKORO_MAX_TEXT_LENGTH} 个字符`
      );
    }
    const voice =
      typeof params?.voice === "string" ? params.voice.trim() : "";
    const model =
      typeof params?.model === "string" ? params.model.trim() : "";
    let speed = Number(params?.speed);
    if (!Number.isFinite(speed)) speed = 1;
    speed = Math.max(MIN_SPEED, Math.min(MAX_SPEED, speed));
    const wantFile = Boolean(options.toFile);

    await this.ensureWorker();

    const outDir = path.join(settings.cachePath(), "kokoro");
    await fs.ensureDir(outDir);
    const safeVoice = (voice || "auto").replace(/[^a-zA-Z0-9_-]/g, "");
    const outputPath = path.join(
      outDir,
      `kokoro-${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeVoice}.wav`
    );

    return new Promise<KokoroSynthesisResult>((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timer = setTimeout(() => {
        const job = this.jobs.get(requestId);
        if (!job) return;
        this.jobs.delete(requestId);
        reject(
          kokoroError(
            "SYNTH_TIMEOUT",
            "本地语音合成超时，请缩短文本或稍后重试"
          )
        );
        this.stopWorker(kokoroError("SYNTH_TIMEOUT", "本地语音合成超时"));
        this.status.state = "error";
        this.status.error = "本地语音合成超时，请缩短文本或稍后重试";
        this.emitState();
      }, this.timeoutForText(text.length));

      const job: Job = {
        requestId,
        outputPath,
        wantFile,
        resolve,
        reject,
        timer,
      };
      this.jobs.set(requestId, job);

      if (!this.child) {
        clearTimeout(timer);
        this.jobs.delete(requestId);
        reject(kokoroError("WORKER_UNAVAILABLE", "本地语音合成进程不可用"));
        return;
      }
      try {
        this.child.postMessage({
          type: "synthesize",
          requestId,
          text,
          voice,
          speed,
          model,
          outputPath,
          progress: true,
        });
        this.status.state = "busy";
        this.emitState();
      } catch (err: any) {
        clearTimeout(timer);
        this.jobs.delete(requestId);
        reject(
          kokoroError(
            "WORKER_MESSAGE_FAILED",
            `无法发送合成任务: ${err?.message || err}`
          )
        );
      }
    });
  }
}

export const kokoroManager = new KokoroManager();
export default kokoroManager;
