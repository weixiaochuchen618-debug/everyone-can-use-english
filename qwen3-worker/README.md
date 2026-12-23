# qwen3-worker (optional local Qwen3-TTS 0.6B engine for Enjoy)

This directory contains the small Python sidecar script that Enjoy's main process spawns
per synthesis request. It only ships the script; the Python/CUDA runtime and model weights
are provisioned separately into:

- `%APPDATA%\Enjoy\qwen3-tts\venv` — Python 3.11 venv with `torch==2.7.1+cu126`,
  `torchaudio==2.7.1+cu126`, `transformers==4.57.3`, `accelerate==1.12.0` and
  `qwen-tts==0.1.1` (plus soundfile/einops/librosa).
- `%APPDATA%\Enjoy\qwen3-tts\models\Qwen3-TTS-12Hz-0.6B-CustomVoice` — official
  `Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice` (Apache-2.0), 2.33 GB.

The runtime directory (about 7.4 GB total) is **not** bundled in the installer; Kokoro remains
the default lightweight engine. Override the runtime location with `ENJOY_QWEN3_ROOT`
(useful for tests).

## Protocol

Invoked as:

```bash
venv/Scripts/python.exe qwen3_worker.py \
  --text-file <utf8 text> --voice Vivian --language zh-CN \
  --output <wav> --model-dir <Qwen3-TTS-12Hz-0.6B-CustomVoice>
```

stdout emits JSON lines (`status`/`progress`/`result`/`error`), stderr carries diagnostics.
The text is split into sentences, then consecutive sentences are packed into context-sized
chunks (Chinese <= 60 chars, Latin <= 200 chars) so the model keeps multi-sentence context
for natural prosody. Each chunk is synthesized with `generate_custom_voice`, and chunks are
concatenated with 150 ms silence into a 24 kHz mono PCM16 WAV. Chunk timestamps are returned
in `segments`, and the sentence-split source text is returned in `sentences`; the Electron
main process then aligns the rendered WAV with `sentences` via echogarden (DTW) to produce
the per-sentence transcription timeline (falling back to chunk segments if alignment fails).

## Notes

- GPU path uses `bfloat16` (Qwen3-TTS 0.6B currently fails with fp16 on Turing + torch 2.7.1);
  CPU fallback uses `float32` (slow but works).
- On RTX 2070 SUPER 8GB expect roughly 4–5× realtime synthesis time; one process per request
  releases GPU memory immediately after finishing.
