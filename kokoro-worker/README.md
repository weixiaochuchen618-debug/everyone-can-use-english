# Kokoro local TTS worker (bundled with Enjoy)

This directory is the runtime for Enjoy's local text-to-speech engine. It is
copied into the packaged app as an Electron `extraResource` (`resources/kokoro-worker`)
and executed inside an Electron `utilityProcess` by `enjoy/src/main/kokoro/manager.ts`.

## Model

- Model: **Kokoro-82M v1.1-zh** (82M parameters, Apache-2.0)
  - Upstream weights: `hexgrad/Kokoro-82M-v1.1-zh`
  - ONNX build: `onnx-community/Kokoro-82M-v1.1-zh-ONNX`
- Runtime file: `models/onnx-community/Kokoro-82M-v1.1-zh-ONNX/onnx/model_quantized.onnx`
  (q8 quantization, 127,356,597 bytes)
- Voices: 103 voice packs in `models/.../voices/*.bin` (100 Mandarin + 3 English:
  `af_maple`, `af_sol`, `bf_vale`), 522,240 bytes each
- Tokenizer: `tokenizer.json` / `tokenizer_config.json` (Kokoro v1.1-zh phoneme vocabulary)
- Output: 24 kHz mono 16-bit PCM WAV

`models/` is not tracked in git and not committed; it is staged on the build
machine so the packaged installer bundles the model for offline use.

## Build

Build tooling lives in `../kokoro-worker-deps` (sibling directory, so the
`kokoro-worker` runtime copied by electron-forge does not include build
dependencies such as transformers.js).

```bash
cd kokoro-worker-deps && npm install --ignore-scripts   # once
cd ../kokoro-worker && node build-worker.mjs            # writes worker.cjs (~3.5 MB)
```

`worker.cjs` bundles `@uzen/kokoro-js`'s Mandarin/English phonemization,
`pinyin-pro`, `phonemizer` and a small compatibility shim
(`src/transformers-shim.ts`) that runs the ONNX model directly on the app's
`onnxruntime-node` (1.20.1). `onnxruntime-node` is provided by the app's
`node_modules` / `resources/node_modules`, not bundled here.

## Runtime protocol

Messages over Electron `utilityProcess` `parentPort`:

- in: `{ type: "synthesize", requestId, text, voice?, speed?, outputPath }`
- in: `{ type: "ping", requestId }`
- out: `{ type: "ready", engine, workerVersion, voices, initMs, samplingRate, ort }`
- out: `{ type: "fatal", code, message }`
- out: `{ type: "progress", requestId, chunks, pieces }`
- out: `{ type: "result", requestId, outputPath, samplingRate, durationMs, sizeBytes, chunks, voice, characters, segments }`
  where `segments` is `[{ text, startTime, endTime }]` (seconds, source WAV timeline)
- out: `{ type: "error", requestId, code, message }`

Text is split into sentence pieces (≤100 characters for CJK, ≤300 otherwise)
before synthesis, because a single Kokoro inference accepts at most 510
phoneme tokens. Pieces are written to the WAV sequentially with a 150 ms pause.

CLI self-test (plain Node, outside Electron):

```bash
ENJOY_KOKORO_ROOT="<path to kokoro-worker>" node worker.cjs "你好，世界。" zf_001 1 out.wav
```

## Licenses / attribution

- Kokoro-82M model weights: Apache-2.0 (© hexgrad / Kokoro contributors)
- `@uzen/kokoro-js`: Apache-2.0 (phonemization rules derived from `misaki` v1.1 zh, MIT)
- `phonemizer` (Xenova/phonemizer.js): Apache-2.0 (bundles eSpeak NG data; eSpeak NG itself is GPLv3)
- `pinyin-pro`: MIT
- `esbuild` (build only): MIT

See `models/onnx-community/Kokoro-82M-v1.1-zh-ONNX/README.md` for the model card.
