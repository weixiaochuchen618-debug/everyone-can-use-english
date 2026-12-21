/**
 * Minimal compatibility layer for the small subset of @huggingface/transformers
 * that @uzen/kokoro-js relies on.
 *
 * It runs the Kokoro-82M ONNX model through onnxruntime-node directly and
 * implements the Kokoro character-level phoneme tokenizer from tokenizer.json.
 * This avoids bundling transformers.js (and its onnxruntime-web / sharp deps).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InferenceSession, Tensor as OrtTensor } from "onnxruntime-node";

export const env: any = {
  allowRemoteModels: false,
  allowLocalModels: true,
  localModelPath: "",
  cacheDir: "",
  backends: { onnx: { wasm: { wasmPaths: "" } } },
};

export class Tensor {
  type: string;
  data: any;
  dims: number[];

  constructor(type: string, data: any, dims: number[]) {
    this.type = type;
    this.dims = dims;
    if (data instanceof Float32Array || data instanceof BigInt64Array) {
      this.data = data;
    } else if (type === "float32") {
      this.data = Float32Array.from(data as ArrayLike<number>);
    } else {
      this.data = BigInt64Array.from(Array.from(data as ArrayLike<any>), (v) =>
        BigInt(v)
      );
    }
  }
}

function encodeWav(samples: Float32Array, sampleRate: number): Buffer {
  const numSamples = samples.length;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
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
  buf.writeUInt32LE(numSamples * 2, 40);
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

export class RawAudio {
  audio: Float32Array;
  sampling_rate: number;

  constructor(audio: Float32Array, sampling_rate: number) {
    this.audio = audio;
    this.sampling_rate = sampling_rate;
  }

  toWav(): Buffer {
    return encodeWav(this.audio, this.sampling_rate);
  }

  save(filePath: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, this.toWav());
  }
}

const MODEL_FILES: Record<string, string> = {
  fp32: "model.onnx",
  fp16: "model_fp16.onnx",
  q8: "model_quantized.onnx",
  int8: "model_int8.onnx",
  uint8: "model_uint8.onnx",
  q4: "model_q4.onnx",
  q4f16: "model_q4f16.onnx",
};

function resolveModelDir(modelId: string): string {
  if (path.isAbsolute(modelId) && fs.existsSync(modelId)) return modelId;
  const base = env.localModelPath || process.cwd();
  const dir = path.join(base, modelId);
  if (fs.existsSync(dir)) return dir;
  throw new Error(`Kokoro model directory not found: ${dir}`);
}

function readOptionalJson(file: string): any {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export class StyleTextToSpeech2Model {
  static async from_pretrained(modelId: string, options: any = {}) {
    const dir = resolveModelDir(modelId);
    const dtype = options?.dtype || "fp32";
    const explicit = options?.model_file_name;
    const fileName = explicit
      ? String(explicit).endsWith(".onnx")
        ? String(explicit)
        : `${explicit}.onnx`
      : MODEL_FILES[dtype] || MODEL_FILES.q8;
    let modelPath = path.join(dir, "onnx", fileName);
    if (!fs.existsSync(modelPath)) modelPath = path.join(dir, fileName);
    if (!fs.existsSync(modelPath)) {
      throw new Error(`Kokoro model file not found: ${modelPath}`);
    }

    const cores =
      typeof (os as any).availableParallelism === "function"
        ? (os as any).availableParallelism()
        : os.cpus().length;
    const threads = Math.max(
      1,
      Math.min(
        Number(process.env.ENJOY_KOKORO_THREADS) || 4,
        Math.max(1, cores)
      )
    );

    const session = await InferenceSession.create(modelPath, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
      intraOpNumThreads: threads,
      interOpNumThreads: 1,
    });

    const run = async (inputs: any) => {
      const ids = inputs.input_ids;
      const style = inputs.style;
      const speed = inputs.speed;
      const inputIds =
        ids.data instanceof BigInt64Array
          ? ids.data
          : BigInt64Array.from(Array.from(ids.data as ArrayLike<any>), (v) =>
              BigInt(v)
            );
      const feeds: Record<string, any> = {
        input_ids: new OrtTensor("int64", inputIds, ids.dims),
        style: new OrtTensor("float32", style.data, style.dims),
        speed: new OrtTensor("float32", speed.data, speed.dims),
      };
      const out = await session.run(feeds);
      const waveform = out.waveform || out[Object.keys(out)[0]];
      return { waveform };
    };
    return run;
  }
}

export class AutoTokenizer {
  static async from_pretrained(modelId: string, _options: any = {}) {
    const dir = resolveModelDir(modelId);
    const rawPath = path.join(dir, "tokenizer.json");
    const raw = readOptionalJson(rawPath) || readOptionalJson(path.join(dir, "onnx", "tokenizer.json"));
    if (!raw) throw new Error(`Kokoro tokenizer.json not found under: ${dir}`);
    const cfg =
      readOptionalJson(path.join(dir, "tokenizer_config.json")) || {};
    const maxLength = Number(cfg.model_max_length) || 512;
    const regexSrc = raw?.normalizer?.pattern?.Regex;
    let normalizer: RegExp | null = null;
    if (regexSrc) {
      try {
        normalizer = new RegExp(regexSrc, "gu");
      } catch {
        normalizer = new RegExp(regexSrc, "g");
      }
    }
    const vocab: Record<string, number> = raw.model?.vocab || {};
    const unkId = Number(vocab[cfg.unk_token || "$"] ?? vocab["$"] ?? 0);
    const padId = Number(vocab[cfg.pad_token || "$"] ?? vocab["$"] ?? 0);

    const tokenize = (text: string, opts: any = {}) => {
      let cleaned = String(text ?? "");
      if (normalizer) cleaned = cleaned.replace(normalizer, "");
      const ids: number[] = [];
      for (const ch of Array.from(cleaned)) {
        ids.push(
          Object.prototype.hasOwnProperty.call(vocab, ch) ? vocab[ch] : unkId
        );
      }
      const limit = Math.max(1, maxLength - 2);
      const truncated = opts?.truncation === false ? ids : ids.slice(0, limit);
      const all = [padId, ...truncated, padId];
      return {
        input_ids: new Tensor(
          "int64",
          BigInt64Array.from(all, (v) => BigInt(v)),
          [1, all.length]
        ),
      };
    };
    return tokenize;
  }
}
