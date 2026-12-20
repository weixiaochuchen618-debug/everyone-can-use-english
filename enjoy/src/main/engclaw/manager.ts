import { BrowserWindow, ipcMain, utilityProcess } from "electron";
import { app } from "electron";
import path from "node:path";
import fs from "fs-extra";
import crypto from "node:crypto";
import settings from "@main/settings";
import log from "@main/logger";
import FfmpegWrapper from "@main/ffmpeg";
import { EngclawAssessment, Recording, UserSetting } from "@main/db/models";
import { UserSettingKeyEnum } from "@/types/enums";

const logger = log.scope("engclaw");

const ENGINE_SETTING_KEY = "pronunciation_engine";
const ENGCLAW_LOCAL = "engclaw-local";
const ENGINE_NAME = "Engclaw 0.8.0 · CPU";
const MODEL_VERSION = "engclaw-0.8.0-models-1";
const WORKER_VERSION = "engclaw-0.8.0-enjoy-worker-1";
const MAX_LOCAL_DURATION_MS = 5 * 60_000;
const READY_TIMEOUT_MS = 60_000;

export type PronunciationEngine = "azure" | "engclaw-local";
export type WorkerState =
  | "stopped"
  | "starting"
  | "loading-models"
  | "ready"
  | "busy"
  | "error";

export type EngclawStatus = {
  engine: PronunciationEngine;
  enabled: boolean;
  workerState: WorkerState;
  stage: string | null;
  ready: boolean;
  error: string | null;
  engineName: string | null;
  workerVersion: string | null;
  initMs: number | null;
  modelVersion: string;
};

class EngclawError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EngclawError";
    this.code = code;
  }
}

const engError = (code: string, message: string) => new EngclawError(code, message);

type Job = {
  requestId: string;
  recordingId: string;
  recording: Recording;
  referenceText: string;
  tempWav?: string;
  cancelled: boolean;
  settled: boolean;
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer?: NodeJS.Timeout;
  cancelKillTimer?: NodeJS.Timeout;
};

class EngclawManager {
  private child: any = null;
  private readyPromise: Promise<void> | null = null;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((err: Error) => void) | null = null;
  private readyTimer: NodeJS.Timeout | null = null;
  private queue: Job[] = [];
  private currentJob: Job | null = null;
  private stopping = false;
  private handlersRegistered = false;

  private status: EngclawStatus = {
    engine: "azure",
    enabled: false,
    workerState: "stopped",
    stage: null,
    ready: false,
    error: null,
    engineName: null,
    workerVersion: null,
    initMs: null,
    modelVersion: MODEL_VERSION,
  };

  private publicStatus(): EngclawStatus {
    return { ...this.status };
  }

  private emitStatus() {
    const status = this.publicStatus();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send("engclaw-state", status);
      }
    }
  }

  private readSetting(): PronunciationEngine {
    try {
      const value = settings.getSync(ENGINE_SETTING_KEY as any);
      return value === ENGCLAW_LOCAL ? "engclaw-local" : "azure";
    } catch {
      return "azure";
    }
  }

  private workerRoot(): string {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, "engclaw-worker");
    }
    const candidates = [
      process.env.ENJOY_ENGCLAW_ROOT,
      path.resolve(app.getAppPath(), "..", "engclaw-worker"),
      path.resolve(process.cwd(), "..", "engclaw-worker"),
      path.resolve(process.cwd(), "engclaw-worker"),
    ].filter(Boolean) as string[];
    for (const dir of candidates) {
      if (fs.existsSync(path.join(dir, "worker.cjs"))) return dir;
    }
    return candidates[0];
  }

  private registerHandler(channel: string, fn: (...args: any[]) => Promise<any>) {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        return { ok: true, data: await fn(event, ...args) };
      } catch (err: any) {
        logger.warn(channel, err?.code || "", err?.message || String(err));
        return {
          ok: false,
          error: {
            code: err?.code || "ENGCLAW_ERROR",
            message: err?.message || String(err),
          },
        };
      }
    });
  }

  registerIpcHandlers() {
    if (this.handlersRegistered) return;
    this.handlersRegistered = true;
    const engine = this.readSetting();
    this.status.engine = engine;
    this.status.enabled = engine === ENGCLAW_LOCAL;

    this.registerHandler("engclaw-get-status", async () => {
      if (this.status.enabled && !this.child && !this.readyPromise) {
        // Lazy start: only starts for users who opted into the local engine.
        void this.ensureWorker().catch(() => {});
      }
      return this.publicStatus();
    });

    this.registerHandler("engclaw-set-enabled", async (_event, enabled: boolean) => {
      const next = Boolean(enabled);
      settings.setSync(
        ENGINE_SETTING_KEY as any,
        next ? ENGCLAW_LOCAL : "azure"
      );
      this.status.engine = next ? "engclaw-local" : "azure";
      this.status.enabled = next;
      if (next) {
        this.status.error = null;
        void this.ensureWorker().catch(() => {});
      } else {
        this.stopWorker(engError("ENGINE_DISABLED", "Local engine disabled"));
        this.status.workerState = "stopped";
        this.status.stage = null;
        this.status.ready = false;
        this.status.error = null;
        this.status.initMs = null;
      }
      this.emitStatus();
      return this.publicStatus();
    });

    this.registerHandler(
      "engclaw-analyze",
      async (_event, recordingId: string, requestId: string) => {
        return await this.analyze(recordingId, requestId);
      }
    );

    this.registerHandler("engclaw-cancel", async (_event, requestId: string) => {
      this.cancel(requestId);
      return true;
    });

    this.registerHandler(
      "engclaw-assessments-find-one",
      async (_event, recordingId: string) => {
        return await this.findAssessment(recordingId);
      }
    );

    this.registerHandler(
      "engclaw-assessments-destroy",
      async (_event, recordingId: string) => {
        if (!recordingId) return false;
        await EngclawAssessment.destroy({ where: { recordingId } });
        return true;
      }
    );
  }

  unregisterIpcHandlers() {
    if (!this.handlersRegistered) return;
    this.handlersRegistered = false;
    for (const channel of [
      "engclaw-get-status",
      "engclaw-set-enabled",
      "engclaw-analyze",
      "engclaw-cancel",
      "engclaw-assessments-find-one",
      "engclaw-assessments-destroy",
    ]) {
      ipcMain.removeHandler(channel);
    }
    this.shutdown();
  }

  shutdown() {
    this.stopWorker(engError("APP_QUIT", "Application is quitting"));
    this.status.workerState = "stopped";
    this.status.ready = false;
    this.status.stage = null;
    this.emitStatus();
  }

  private ensureWorker(): Promise<void> {
    if (this.child && this.status.ready) return Promise.resolve();
    if (this.readyPromise) return this.readyPromise;

    const root = this.workerRoot();
    const workerPath = path.join(root, "worker.cjs");
    if (!fs.existsSync(workerPath)) {
      const err = engError(
        "WORKER_NOT_FOUND",
        "本地评估 worker 未找到，请检查安装包资源"
      );
      this.status.workerState = "error";
      this.status.ready = false;
      this.status.error = err.message;
      this.emitStatus();
      return Promise.reject(err);
    }

    this.status.error = null;
    this.status.workerState = "starting";
    this.status.stage = "starting";
    this.status.ready = false;
    this.status.engineName = ENGINE_NAME;
    this.status.workerVersion = WORKER_VERSION;
    this.emitStatus();

    let child: any;
    try {
      const env: Record<string, string | undefined> = {
        ...process.env,
        ENJOY_ENGCLAW_ROOT: root,
        ENJOY_ENGCLAW_INDEX_BUNDLE: path.join(root, "worker.cjs"),
      };
      // Do not inherit a global ELECTRON_RUN_AS_NODE from launcher shells.
      delete env.ELECTRON_RUN_AS_NODE;
      child = utilityProcess.fork(workerPath, [], {
        env,
        stdio: "pipe",
        serviceName: "Enjoy Engclaw Local",
      });
    } catch (err: any) {
      const e = engError(
        "WORKER_SPAWN_FAILED",
        `无法启动本地评估进程: ${err?.message || err}`
      );
      this.status.workerState = "error";
      this.status.ready = false;
      this.status.error = e.message;
      this.status.stage = null;
      this.emitStatus();
      return Promise.reject(e);
    }

    this.child = child;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        if (!this.status.ready) {
          const err = engError(
            "WORKER_READY_TIMEOUT",
            "本地模型加载超时，请重试或切换回 Azure"
          );
          this.rejectReady(err);
          this.stopWorker(err);
          this.status.workerState = "error";
          this.status.ready = false;
          this.status.stage = null;
          this.status.error = err.message;
          this.emitStatus();
        }
      }, READY_TIMEOUT_MS);
    });

    child.on("message", (msg: any) => this.onWorkerMessage(msg, child));
    child.on("exit", (code: number) => this.onWorkerExit(code, child));

    return this.readyPromise;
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

  private onWorkerMessage(msg: any, child: any) {
    if (this.child !== child || !msg || typeof msg !== "object") return;
    switch (msg.type) {
      case "state": {
        if (msg.stage === "loading-models") {
          this.status.workerState = "loading-models";
          this.status.stage = "loading-models";
          this.emitStatus();
        }
        break;
      }
      case "ready": {
        this.status.ready = true;
        this.status.workerState = "ready";
        this.status.stage = null;
        this.status.error = null;
        this.status.engineName = msg.engine || ENGINE_NAME;
        this.status.workerVersion = msg.workerVersion || WORKER_VERSION;
        this.status.initMs = typeof msg.initMs === "number" ? msg.initMs : null;
        this.resolveReady();
        this.emitStatus();
        break;
      }
      case "progress": {
        const job = this.currentJob;
        if (!job || job.requestId !== msg.requestId || job.cancelled) break;
        this.status.stage = msg.stage || null;
        this.status.workerState = "busy";
        this.emitStatus();
        break;
      }
      case "result": {
        const job = this.currentJob;
        if (job && job.requestId === msg.requestId) {
          void this.completeJob(job, msg);
        }
        break;
      }
      case "error": {
        const job = this.currentJob;
        if (job && job.requestId === msg.requestId) {
          if (job.cancelled && msg.code === "CANCELLED") {
            this.finishJob(job);
          } else if (!job.cancelled) {
            this.failJob(
              job,
              this.errorFromCode(msg.code, msg.message || "本地分析失败")
            );
          } else {
            this.finishJob(job);
          }
        }
        break;
      }
      case "fatal": {
        const err = engError(
          "MODEL_LOAD_FAILED",
          msg.message || "本地模型加载失败"
        );
        this.rejectReady(err);
        this.status.workerState = "error";
        this.status.ready = false;
        this.status.stage = null;
        this.status.error = err.message;
        this.stopWorker(err);
        this.status.workerState = "error";
        this.status.error = err.message;
        this.emitStatus();
        break;
      }
    }
  }

  private onWorkerExit(code: number, child: any) {
    if (this.child !== child) return;
    this.child = null;
    this.readyPromise = null;
    if (this.readyTimer) {
      clearTimeout(this.readyTimer);
      this.readyTimer = null;
    }
    const err = engError(
      "WORKER_EXITED",
      `本地评估进程异常退出 (${code})，请重试`
    );
    const reject = this.readyReject;
    this.readyReject = null;
    this.readyResolve = null;
    if (reject) reject(err);
    this.status.ready = false;
    this.status.stage = null;
    this.status.workerState = "error";
    this.status.error = err.message;
    this.rejectAllJobs(err, true);
    this.emitStatus();
  }

  private errorFromCode(code: string, message: string): EngclawError {
    return engError(code || "INFERENCE_FAILED", message || "本地分析失败");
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
    if (reject) reject(reason || engError("WORKER_STOPPED", "Worker stopped"));
    if (child) {
      try {
        child.kill();
      } catch {}
    }
    this.status.ready = false;
    this.status.stage = null;
    this.rejectAllJobs(
      reason || engError("WORKER_STOPPED", "本地评估已停止"),
      false
    );
    this.stopping = false;
  }

  private rejectAllJobs(err: Error, includeQueueOnly: boolean) {
    const jobs: Job[] = [];
    if (this.currentJob) jobs.push(this.currentJob);
    jobs.push(...this.queue);
    this.queue = [];
    for (const job of jobs) {
      this.clearJobTimers(job);
      this.removeTempWav(job);
      if (!job.settled) {
        job.settled = true;
        job.reject(err);
      }
    }
    this.currentJob = null;
    if (!includeQueueOnly) {
      // no-op; kept for call-site clarity
    }
  }

  private async analyze(recordingId: string, requestId: string): Promise<any> {
    if (!this.status.enabled) {
      throw engError("ENGINE_DISABLED", "本地评估引擎未启用");
    }
    if (!requestId || typeof requestId !== "string" || requestId.length > 100) {
      throw engError("INVALID_REQUEST", "无效的分析请求");
    }
    if (this.queue.some((j) => j.requestId === requestId) ||
        (this.currentJob && this.currentJob.requestId === requestId)) {
      throw engError("DUPLICATE_REQUEST", "该录音正在分析中");
    }

    const recording = await Recording.scope("withoutDeleted").findOne({
      where: { id: recordingId },
    });
    if (!recording) throw engError("RECORDING_NOT_FOUND", "录音不存在");
    if (!recording.filePath) {
      throw engError("RECORDING_FILE_MISSING", "录音文件不存在");
    }
    if (!recording.duration || recording.duration < 200) {
      throw engError("AUDIO_TOO_SHORT", "录音太短，无法进行本地分析");
    }
    if (recording.duration > MAX_LOCAL_DURATION_MS) {
      throw engError(
        "AUDIO_TOO_LONG",
        "本地分析仅支持 5 分钟以内录音，请改用 Azure 评估"
      );
    }

    const referenceText = (recording.referenceText || "").trim();
    if (!referenceText) {
      throw engError("EMPTY_REFERENCE_TEXT", "当前录音没有参考文本");
    }

    const learningLanguage =
      recording.language ||
      ((await UserSetting.get(UserSettingKeyEnum.LEARNING_LANGUAGE)) as string) ||
      "en-US";
    if (!String(learningLanguage).toLowerCase().startsWith("en")) {
      throw engError(
        "UNSUPPORTED_LANGUAGE",
        "Engclaw 本地评估当前仅支持英语录音"
      );
    }

    return await new Promise((resolve, reject) => {
      const job: Job = {
        requestId,
        recordingId,
        recording,
        referenceText,
        cancelled: false,
        settled: false,
        resolve,
        reject,
      };
      this.queue.push(job);
      void this.pump();
    });
  }

  private async pump(): Promise<void> {
    if (this.currentJob) return;
    const job = this.queue.shift();
    if (!job) return;
    this.currentJob = job;

    try {
      await this.ensureWorker();
      if (job.cancelled) throw engError("CANCELLED", "本地分析已取消");
      this.status.stage = "preparing-audio";
      this.emitStatus();
      job.tempWav = await this.prepareAudio(job);
      if (job.cancelled) throw engError("CANCELLED", "本地分析已取消");
      const timeoutMs = this.timeoutForDuration(
        job.recording.duration || 0,
        job.referenceText
      );
      job.timer = setTimeout(() => this.onJobTimeout(job), timeoutMs);
      this.status.workerState = "busy";
      this.status.stage = "queued";
      this.emitStatus();
      this.child.postMessage({
        type: "analyze",
        requestId: job.requestId,
        audioPath: job.tempWav,
        referenceText: job.referenceText,
        language: "en-US",
      });
    } catch (err: any) {
      if (job.cancelled || err?.code === "CANCELLED") {
        this.finishJob(job);
      } else {
        this.failJob(job, err instanceof Error ? err : new Error(String(err)));
      }
    }
  }

  private timeoutForDuration(durationMs: number, referenceText = ""): number {
    let durationBudget: number;
    if (durationMs <= 10_000) durationBudget = 15_000;
    else if (durationMs <= 30_000) durationBudget = 40_000;
    else if (durationMs <= 60_000) durationBudget = 100_000;
    else durationBudget = Math.min(600_000, Math.round(durationMs * 4));
    // Full-text references take longer to synthesize and align even when the
    // learner's recording is short, so budget by reference length as well.
    const textBudget = 15_000 + referenceText.length * 120;
    return Math.min(600_000, Math.max(durationBudget, textBudget));
  }

  private async prepareAudio(job: Job): Promise<string> {
    const source = job.recording.filePath;
    if (!source || !fs.existsSync(source)) {
      throw engError("RECORDING_FILE_MISSING", "录音文件不存在");
    }
    const cacheDir = settings.cachePath();
    await fs.ensureDir(cacheDir);
    const safeId = job.requestId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const output = path.join(
      cacheDir,
      `engclaw-${safeId}-${Date.now()}.wav`
    );
    try {
      const ffmpeg = new FfmpegWrapper();
      await ffmpeg.convertToWav(source, output);
      if (!fs.existsSync(output) || fs.statSync(output).size <= 44) {
        throw engError("AUDIO_CONVERT_FAILED", "录音转码失败");
      }
      return output;
    } catch (err: any) {
      await fs.remove(output).catch(() => {});
      throw err;
    }
  }

  private onJobTimeout(job: Job) {
    if (this.currentJob !== job || job.settled) return;
    job.cancelled = true;
    const err = engError("ANALYSIS_TIMEOUT", "本地分析超时，请重试或改用 Azure");
    this.settleJobError(job, err);
    try {
      this.child?.postMessage({ type: "cancel", requestId: job.requestId });
    } catch {}
    this.stopWorker(err);
    this.status.workerState = "error";
    this.status.ready = false;
    this.status.stage = null;
    this.status.error = err.message;
    this.currentJob = null;
    this.emitStatus();
  }

  private cancel(requestId: string) {
    if (!requestId) return;
    if (this.currentJob && this.currentJob.requestId === requestId) {
      const job = this.currentJob;
      if (job.settled) return;
      job.cancelled = true;
      this.settleJobError(job, engError("CANCELLED", "本地分析已取消"));
      try {
        this.child?.postMessage({ type: "cancel", requestId });
      } catch {}
      if (job.cancelKillTimer) clearTimeout(job.cancelKillTimer);
      job.cancelKillTimer = setTimeout(() => {
        if (this.currentJob === job) {
          // Worker did not reach a cancellation check in time.
          this.stopWorker(engError("CANCELLED", "本地分析已取消"));
          this.currentJob = null;
          this.status.workerState = "stopped";
          this.status.ready = false;
          this.status.stage = null;
          this.status.error = null;
          this.emitStatus();
        }
      }, 5000);
      return;
    }
    const idx = this.queue.findIndex((j) => j.requestId === requestId);
    if (idx >= 0) {
      const [job] = this.queue.splice(idx, 1);
      this.settleJobError(job, engError("CANCELLED", "本地分析已取消"));
    }
  }

  private async completeJob(job: Job, msg: any) {
    if (job.settled && job.cancelled) {
      this.finishJob(job);
      return;
    }
    try {
      const result = msg.result || {};
      const differences = result.differences || {};
      const referenceHash = crypto
        .createHash("sha256")
        .update(job.referenceText)
        .digest("hex");
      const attrs = {
        recordingId: job.recordingId,
        referenceText: job.referenceText,
        referenceHash,
        engine: "engclaw",
        engineVersion: msg.engine || ENGINE_NAME,
        workerVersion: msg.workerVersion || WORKER_VERSION,
        modelVersion: MODEL_VERSION,
        score: Number(result.score) || 0,
        pace: Number(result.pace) || 0,
        wordErrorRate: Number(differences.word_error_rate) || 0,
        phonemeErrorRate: Number(differences.phoneme_error_rate) || 0,
        elapsedMs: Number(msg.elapsedMs) || 0,
        durationMs: Number(job.recording.duration) || 0,
        result,
      };
      let row = await EngclawAssessment.findOne({
        where: { recordingId: job.recordingId },
      });
      if (row) {
        await row.update(attrs);
      } else {
        row = await EngclawAssessment.create(attrs as any);
      }
      if (!job.settled) {
        job.settled = true;
        job.resolve(row.toJSON());
      }
      this.finishJob(job);
    } catch (err: any) {
      this.failJob(
        job,
        engError("SAVE_FAILED", `保存本地评估结果失败: ${err?.message || err}`)
      );
    }
  }

  private settleJobError(job: Job, err: Error) {
    if (job.settled) return;
    job.settled = true;
    job.reject(err);
  }

  private clearJobTimers(job: Job) {
    if (job.timer) clearTimeout(job.timer);
    job.timer = undefined;
    if (job.cancelKillTimer) clearTimeout(job.cancelKillTimer);
    job.cancelKillTimer = undefined;
  }

  private removeTempWav(job: Job) {
    if (job.tempWav) {
      fs.remove(job.tempWav).catch(() => {});
      job.tempWav = undefined;
    }
  }

  private failJob(job: Job, err: Error) {
    this.settleJobError(job, err);
    this.finishJob(job);
  }

  private finishJob(job: Job) {
    this.clearJobTimers(job);
    this.removeTempWav(job);
    if (this.currentJob === job) {
      this.currentJob = null;
      if (this.status.workerState === "busy") {
        this.status.workerState = this.status.ready ? "ready" : "stopped";
        this.status.stage = null;
        this.emitStatus();
      }
      void this.pump();
    }
  }

  private async findAssessment(recordingId: string) {
    if (!recordingId) return null;
    const row = await EngclawAssessment.findOne({
      where: { recordingId },
    });
    if (!row) return null;
    const json = row.toJSON() as any;
    let stale = false;
    try {
      const recording = await Recording.scope("withoutDeleted").findOne({
        where: { id: recordingId },
      });
      const current = (recording?.referenceText || "").trim();
      stale = current !== (json.referenceText || "").trim();
    } catch {
      stale = true;
    }
    return { ...json, stale };
  }
}

export const engclawManager = new EngclawManager();
export default engclawManager;
