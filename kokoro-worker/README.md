# Kokoro local TTS worker (bundled with Enjoy)

This directory is the runtime for Enjoy's local text-to-speech engine. It is
copied into the packaged app as an Electron `extraResource` (`resources/kokoro-worker`)
and executed inside an Electron `utilityProcess` by `enjoy/src/main/kokoro/manager.ts`.

## Models

Two Kokoro-82M checkpoints (82M parameters, Apache-2.0) are bundled:

1. **Kokoro-82M v1.1-zh** — Chinese (`kokoro/v1.1-zh`)
   - Upstream weights: `hexgrad/Kokoro-82M-v1.1-zh`
   - ONNX build: `onnx-community/Kokoro-82M-v1.1-zh-ONNX`
   - Runtime file: `models/onnx-community/Kokoro-82M-v1.1-zh-ONNX/onnx/model_quantized.onnx`
     (q8, 127,356,597 bytes)
   - Voices: 103 packs in `models/.../voices/*.bin` (100 Mandarin + the 3 English
     packs af_maple/af_sol/bf_vale); the app UI exposes the 100 Chinese voices.
2. **Kokoro-82M v1.0** — English (`kokoro/v1.0`)
   - Upstream weights: `hexgrad/Kokoro-82M`
   - ONNX build: `onnx-community/Kokoro-82M-v1.0-ONNX`
   - Runtime file: `models/onnx-community/Kokoro-82M-v1.0-ONNX/onnx/model_quantized.onnx`
     (q8, 92,361,116 bytes)
   - Voices: 20 American English packs in `models/.../voices/*.bin`
     (`af_heart`, `af_alloy`, `af_aoede`, `af_bella`, `af_jessica`, `af_kore`,
     `af_nicole`, `af_nova`, `af_river`, `af_sarah`, `af_sky`, `am_adam`,
     `am_echo`, `am_eric`, `am_fenrir`, `am_liam`, `am_michael`, `am_onyx`,
     `am_puck`, `am_santa`), 522,240 bytes each

- Tokenizer: each model directory has its own `config.json`, `tokenizer.json`
  and `tokenizer_config.json` (v1.0 and v1.1-zh phoneme vocabularies differ).
- Output: 24 kHz mono 16-bit PCM WAV
- @uzen/kokoro-js ships a hard-coded voice catalog for v1.1-zh, so the worker
  replaces `tts.voices` / `_validate_voice` with the voice packs present in
  each model's `voices/` directory. Its module-global voice directory means
  only one model is kept loaded at a time; switching models reloads it.

`models/` is not tracked in git and not committed; it is staged on the build
machine so the packaged installer bundles both models for offline use.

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

- in: `{ type: "synthesize", requestId, text, voice?, speed?, model?, outputPath }`
  where `model` is `"kokoro/v1.1-zh"` or `"kokoro/v1.0"` (defaults to v1.1-zh
  for Chinese text, v1.0 for non-Chinese text)
- in: `{ type: "ping", requestId }`
- out: `{ type: "ready", engine, workerVersion, voices, initMs, samplingRate, ort }`
- out: `{ type: "fatal", code, message }`
- out: `{ type: "progress", requestId, chunks, pieces }`
- out: `{ type: "result", requestId, outputPath, samplingRate, durationMs, sizeBytes, chunks, voice, model, characters, segments }`
  where `segments` is `[{ text, startTime, endTime }]` (seconds, source WAV timeline)
- out: `{ type: "error", requestId, code, message }`

Text is split into sentence pieces (≤100 characters for CJK, ≤300 otherwise)
before synthesis, because a single Kokoro inference accepts at most 510
phoneme tokens. Pieces are written to the WAV sequentially with a 150 ms pause.

CLI self-test (plain Node, outside Electron):

```bash
ENJOY_KOKORO_ROOT="<path to kokoro-worker>" node worker.cjs "你好，世界。" zf_001 1 out-zh.wav kokoro/v1.1-zh
ENJOY_KOKORO_ROOT="<path to kokoro-worker>" node worker.cjs "Hello, world." af_heart 1 out-en.wav kokoro/v1.0
```

## Licenses / attribution

- Kokoro-82M model weights: Apache-2.0 (© hexgrad / Kokoro contributors)
- `@uzen/kokoro-js`: Apache-2.0 (phonemization rules derived from `misaki` v1.1 zh, MIT)
- `phonemizer` (Xenova/phonemizer.js): Apache-2.0 (bundles eSpeak NG data; eSpeak NG itself is GPLv3)
- `pinyin-pro`: MIT
- `esbuild` (build only): MIT

See `models/onnx-community/Kokoro-82M-v1.1-zh-ONNX/README.md` and
`models/onnx-community/Kokoro-82M-v1.0-ONNX/README.md` for the model cards.
