import { useContext, useEffect, useReducer } from "react";
import { AppSettingsProviderContext } from "@renderer/context";

export type EngclawEngine = "azure" | "engclaw-local";
export type EngclawWorkerState =
  | "stopped"
  | "starting"
  | "loading-models"
  | "ready"
  | "busy"
  | "error";

export type EngclawStatusType = {
  engine: EngclawEngine;
  enabled: boolean;
  workerState: EngclawWorkerState;
  stage: string | null;
  ready: boolean;
  error: string | null;
  engineName: string | null;
  workerVersion: string | null;
  initMs: number | null;
  modelVersion: string;
};

export type EngclawAssessmentResultType = {
  score: number;
  pace?: number;
  transcribe?: string;
  differences?: {
    word_error_rate?: number;
    phoneme_error_rate?: number;
    words_with_errors?: string[];
    transcribe?: string;
    feedback?: { code?: string; words?: string[] };
    errors?: Array<{
      position?: number;
      word?: string;
      expected?: string;
      actual?: string;
      actual_word?: string;
      phone_distance?: number;
      confidence?: number;
      phones?: Array<{
        expected?: string;
        heard?: string;
        confidence?: number;
      }>;
    }>;
  };
  prosody?: { f0?: number[]; energy?: number[] };
  [key: string]: any;
};

export type EngclawAssessmentType = {
  id: string;
  recordingId: string;
  referenceText: string;
  referenceHash: string;
  engine: string;
  engineVersion: string;
  workerVersion: string;
  modelVersion: string;
  score: number;
  pace: number;
  wordErrorRate: number;
  phonemeErrorRate: number;
  elapsedMs: number;
  durationMs: number;
  result: EngclawAssessmentResultType;
  stale?: boolean;
  createdAt: string;
  updatedAt: string;
};

let cachedStatus: EngclawStatusType | null = null;
let started = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch {}
  }
}

function ensureSubscribed(EnjoyApp: EnjoyAppType) {
  if (started || !EnjoyApp?.engclaw) return;
  started = true;
  EnjoyApp.engclaw.onState((status: EngclawStatusType) => {
    cachedStatus = status;
    notify();
  });
  Promise.resolve(EnjoyApp.engclaw.getStatus())
    .then((status: EngclawStatusType) => {
      if (status) {
        cachedStatus = status;
        notify();
      }
    })
    .catch((err: any) => {
      if (!cachedStatus) {
        cachedStatus = {
          engine: "azure",
          enabled: false,
          workerState: "error",
          stage: null,
          ready: false,
          error: err?.message || "无法读取本地评估状态",
          engineName: null,
          workerVersion: null,
          initMs: null,
          modelVersion: "",
        };
        notify();
      }
    });
}

export const useEngclawStatus = (): EngclawStatusType | null => {
  const { EnjoyApp } = useContext(AppSettingsProviderContext);
  const [, forceUpdate] = useReducer((x: number) => x + 1, 0);

  useEffect(() => {
    ensureSubscribed(EnjoyApp);
    const listener = () => forceUpdate();
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [EnjoyApp]);

  return cachedStatus;
};

export const newEngclawRequestId = (): string => {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
      return crypto.randomUUID();
    }
  } catch {}
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

export const engclawStageLabel = (
  stage: string | null | undefined,
  zh: boolean
): string => {
  const labels: Record<string, [string, string]> = {
    starting: ["正在启动本地评估…", "Starting local engine…"],
    "loading-models": ["正在加载本地模型…", "Loading local models…"],
    "preparing-audio": ["正在准备录音…", "Preparing audio…"],
    queued: ["排队中…", "Queued…"],
    synthesizing: ["生成参考音…", "Synthesizing reference voice…"],
    "recognizing-phones": ["识别音素…", "Recognizing phonemes…"],
    transcribing: ["转写中…", "Transcribing…"],
    scoring: ["正在评分…", "Scoring…"],
  };
  if (!stage) return zh ? "处理中…" : "Working…";
  const label = labels[stage];
  return label ? label[zh ? 0 : 1] : stage;
};

export const engclawErrorMessage = (err: any, zh: boolean): string => {
  const raw = String(err?.message || err || "");
  const map: Record<string, [string, string]> = {
    ENGINE_DISABLED: ["本地评估引擎未启用", "Local engine is disabled"],
    WORKER_NOT_FOUND: [
      "本地评估组件缺失，请重新安装此自定义版或切换回 Azure",
      "Local engine files are missing; reinstall or switch back to Azure",
    ],
    WORKER_SPAWN_FAILED: [
      "无法启动本地评估进程，请重试或切换回 Azure",
      "Could not start local engine; retry or switch back to Azure",
    ],
    WORKER_READY_TIMEOUT: [
      "本地模型加载超时，请重试或切换回 Azure",
      "Local model loading timed out; retry or switch back to Azure",
    ],
    MODEL_LOAD_FAILED: [
      "本地模型加载失败，请检查安装文件或切换回 Azure",
      "Local model failed to load; check installation or switch back to Azure",
    ],
    WORKER_EXITED: [
      "本地评估进程异常退出，请重试或切换回 Azure",
      "Local engine exited unexpectedly; retry or switch back to Azure",
    ],
    ANALYSIS_TIMEOUT: [
      "本地分析超时，请重试或改用 Azure",
      "Local analysis timed out; retry or use Azure",
    ],
    AUDIO_TOO_LONG: [
      "本地分析仅支持 60 秒以内的录音，请改用 Azure 评估",
      "Local analysis supports recordings up to 60 seconds; use Azure instead",
    ],
    AUDIO_TOO_SHORT: [
      "录音太短，无法进行本地分析",
      "Recording is too short for local analysis",
    ],
    UNSUPPORTED_LANGUAGE: [
      "Engclaw 本地评估目前仅支持英语录音",
      "Engclaw local evaluation currently supports English recordings only",
    ],
    EMPTY_REFERENCE_TEXT: [
      "当前录音没有参考文本，无法进行本地评估",
      "No reference text is available for this recording",
    ],
    RECORDING_FILE_MISSING: [
      "录音文件不存在，无法进行本地评估",
      "Recording file is missing",
    ],
    NO_SPEAKABLE_WORDS: [
      "参考文本中没有可评估的英文单词",
      "The reference text has no speakable English words",
    ],
    AUDIO_CONVERT_FAILED: [
      "录音转码失败，请重试或改用 Azure",
      "Audio conversion failed; retry or use Azure",
    ],
    CANCELLED: ["已取消本地分析", "Local analysis cancelled"],
    SAVE_FAILED: [
      "保存本地评估结果失败",
      "Could not save the local result",
    ],
  };
  const key = err?.code && map[err.code] ? err.code : null;
  if (key) return map[key][zh ? 0 : 1];
  if (raw.includes("Error invoking remote method")) {
    const cleaned = raw.replace(/^.*Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
    return cleaned || (zh ? "本地评估失败" : "Local analysis failed");
  }
  return raw || (zh ? "本地评估失败" : "Local analysis failed");
};
