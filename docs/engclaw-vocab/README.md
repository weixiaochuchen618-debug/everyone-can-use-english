# Enjoy 0.7.9 — Engclaw Local + Vocabulary Cards (Fork)

This repository is a community fork of
[ZuodaoTech/everyone-can-use-english](https://github.com/ZuodaoTech/everyone-can-use-english)
based on upstream tag `v0.7.9`, adding two local-first features:

1. **Engclaw local pronunciation assessment** (optional, default engine remains Azure):
   an offline CPU worker (`engclaw-worker/`) with a manager, database model, IPC, settings
   UI and an assessment result view. Audio analysis runs locally; no new network upload.
2. **Local vocabulary cards** (replaces the cloud-dependent vocabulary page):
   - flip-card review with 3-grade spacing (`again` / `hard` / `good`) and SM-2-style
     scheduling;
   - spelling check mode (`translation` / `definition` / masked example prompts,
     normalized exact comparison, character diff, no raw wrong spelling stored);
   - offline local dictionary enrichment: merges built-in Cambridge `camdict` with
     installed bilingual preset dictionaries (LDOCE5++ etc.) to prefill phonetics,
     POS-grouped Chinese meanings, translated examples, collocations, derivatives and
     synonyms;
   - lookup popup / media translation panel / review-card cards support adding words with
     context; review-card examples and English definitions are clickable for lookup.
3. **Bundled local Kokoro text-to-speech** (offline, no API key):
   - two Kokoro-82M ONNX (q8) models running in an Electron utility process (`kokoro-worker/`)
     on the app's `onnxruntime-node`: Chinese `kokoro/v1.1-zh` (100 Mandarin voices) and
     English `kokoro/v1.0` (20 American English voices: 11 female `af_*`, 9 male `am_*`);
   - audios page "Text to Speech" dialog synthesizes locally and saves the result directly
     as an audio resource (compressed MP3 + original text + sentence/word timeline);
   - `Kokoro (本地)` is selectable as the global TTS engine in settings for document and
     chat read-aloud via `useSpeech` / `Speech.generate`, with 0.5×–2.0× speed control;
   - voice lists stay scoped to the selected language/model (English US 20, Mandarin 100).

4. **Optional local Qwen3-TTS 0.6B engine** (not bundled; runtime + model provisioned per user under `%APPDATA%\Enjoy\qwen3-tts`):
   - audio page "Text to Speech" dialog adds a **local engine** selector: `Kokoro (fast · lightweight)`
     (default) or `Qwen3-TTS 0.6B (high quality · slow)`;
   - a one-shot Python sidecar (`qwen3-worker/qwen3_worker.py`) starts only when you click
     generate: it loads Qwen3-TTS 0.6B CustomVoice, splits text into sentence chunks, writes a
     24 kHz WAV with per-chunk timestamps and exits — no daemon or idle GPU/RAM usage;
   - 9 preset voices (Vivian/Serena/Uncle_Fu/Dylan/Eric in Chinese incl. Beijing/Sichuan
     accents, Ryan/Aiden English, Ono_Anna Japanese, Sohee Korean) scoped by language;
     generated audio + `engine=qwen3` transcription timeline are saved to the audio library;
     progress and cancel are supported, and the last selected engine is remembered.
5. **Text file import in the audio TTS dialog** (2026-12-22e):
   - the "Text to Speech (local)" dialog accepts pasted text as before, and now also accepts
     plain-text files dragged onto the text box or picked via the "Choose file…" button;
   - a dashed highlight overlay ("Drop to import the text file") marks the drop target; file
     drops elsewhere in the dialog/window are intercepted so Electron never navigates away;
   - supported: `.txt/.text/.md/.markdown/.log/.csv/.tsv/.srt/.vtt/.json` (or `text/*`),
     max 2 MB per file, UTF-8/UTF-16/GBK/Big5 decoding, multiple files joined in order;
   - imported text is never silently truncated: over-limit content is filled as-is with the
     existing limit warning and disabled generate button; unsupported/empty/too-large files
     show a toast and keep the current text; language/voice auto-detection works as typing.
6. **Sentence-level timeline for Qwen3-TTS** (2026-12-22f):
   - Qwen3 synthesis keeps the original multi-sentence chunking (consecutive sentences packed
     up to 60 CJK / 200 Latin chars per pass with 150 ms gaps) so prosody stays natural;
   - after synthesis the main process aligns the rendered WAV with the sentence list via the
     bundled echogarden DTW aligner (local eSpeak reference, no model downloads) and returns
     per-sentence timeline segments for the transcription / audio training view;
   - falls back to chunk-level timestamps when alignment times out, fails or the sentence
     count mismatches; single-sentence single-chunk requests skip alignment; Kokoro unchanged.

All vocabulary cards and review logs are stored locally in each user's SQLite database
(`Documents/EnjoyLibrary/<userId>/enjoy_database.sqlite`). No `localStorage` vocabulary
data and no cloud sync are used. Downloaded dictionaries, audio files and user data are
never bundled in this repository.

## Update highlights (2026-12-22f)

- Qwen3-TTS audio keeps the original multi-sentence context chunking (natural prosody), while
  the transcription timeline is refined to per-sentence entries by aligning the rendered WAV
  with the sentence list using echogarden (`engine: "dtw"`, local eSpeak reference, offline).
- Robust sentence splitting (missing spaces after `.`/`!`/`?`, quotes, decimals, abbreviations)
  produces the `sentences` list returned by the Python sidecar; alignment returns sentence
  start/end times (first/last word), falling back to chunk timestamps on timeout/mismatch/failure.
- E2E `enjoy/tests/qwen3/e2e-qwen3-tts.mjs`: 33/33 packaged and installed (adds: 4-sentence
  paragraph → 4 per-sentence segments with `chunks=1`, `sentenceAligned=true`); Kokoro + text
  import E2E stays 62/62 (Kokoro worker untouched, `worker.cjs` hash unchanged).

## Update highlights (2026-12-22e)

- Audio page "Text to Speech" dialog: the text box now supports importing plain-text files
  by drag-and-drop (dashed highlight overlay) or via the "Choose file…" button, in addition
  to pasting text directly.
- Formats `.txt/.text/.md/.markdown/.log/.csv/.tsv/.srt/.vtt/.json` (or `text/*`, `application/json`),
  up to 2 MB per file; UTF-8 with GBK/Big5 fallback and UTF-16 BOM support; multiple files
  are joined in order; file drops outside the dropzone are neutralised at window level.
- Over-limit files are not trimmed silently (existing red limit warning + disabled generate);
  unsupported/empty/oversize files keep the current text and show an error toast; imported
  text goes through the same auto language/voice detection as typing.
- E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`: 62/62 on packaged and installed builds
  (adds 12 import checks: highlight, UTF-8 drop, GBK decode, unsupported rejection, over-long
  handling, file picker); Qwen3 E2E regression 31/31 unchanged.

## Update highlights (2026-12-22d)

- Added optional **Qwen3-TTS 0.6B CustomVoice** local engine for the audio page "Text to
  Speech" dialog. Runtime (Python 3.11 venv with torch 2.7.1+cu126, qwen-tts 0.1.1, ~5.1GB)
  and model weights (2.33GB) live under `%APPDATA%\Enjoy\qwen3-tts` and are **not** part of
  the installer; Kokoro remains the bundled default and the existing global TTS engine.
- One-shot execution: each request spawns `qwen3_worker.py`, synthesizes sentence chunks
  (<=60 CJK chars / <=200 Latin chars, 150ms gaps) on CUDA bfloat16 (CPU float32 fallback),
  returns a 24 kHz PCM16 WAV + per-chunk segment timestamps, then exits and frees GPU memory.
  `qwen3-get-status` is a pure filesystem check; cancel and app quit kill the child and clean
  temp files. Status returns to `ready` after each synthesis.
- Audio dialog UX: local engine select, readiness banner (`Qwen3 local engine is ready`),
  language-scoped voices (4 languages, 9 voices), no speed control for Qwen3, loading/chunk
  progress text, cancel button while generating, and persistent last-engine choice.
- E2E `enjoy/tests/qwen3/e2e-qwen3-tts.mjs`: 31/31 on packaged builds (runtime status, IPC
  WAV/24 kHz/segments, one-shot release, dialog defaults/status/voice count, generation +
  audio/transcription `engine=qwen3`, cancel cleanup); Kokoro regression E2E 50/50 unchanged.

## Update highlights (2026-12-22c)

- Document settings popover is now scrollable and constrained to the viewport
  (`w-80 max-h-[calc(100vh-6rem)] overflow-y-auto`); the Save button sits in a
  sticky footer so it is always visible instead of being clipped below the window.
- `DocumentConfigForm` merges stored document TTS values over the global TTS
  config without mutating props, covering older documents with no `tts` block.
- “Refresh speech” (`DocumentPlayer.refreshSpeech`) now reads the latest persisted
  document config, deletes the old Speech row and regenerates with the saved
  engine/model/voice/speed (1.5×) instead of a stale in-memory config.
- E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`: 50/50 (adds document flow: save
  button visible inside the window, `af_bella` + speed 1.5 persisted, refresh
  replaces old speech, new audio shorter at 1.5×).

## Update highlights (2026-12-22b)

- Added **Kokoro-82M v1.0** ONNX (q8, 92,361,116 bytes) with **20 American English voices**
  (`af_heart`, `af_bella`, ... `am_santa`) alongside Chinese v1.1-zh; English now routes to
  `kokoro/v1.0` (`af_heart` default) and Chinese stays on `kokoro/v1.1-zh` (`zf_001`).
  `kokoro-worker` keeps one active model at a time (the library's voice directory is
  module-global), overrides its hardcoded v1.1 voice catalog and accepts a `model` field.
- Voice selection stays scoped to model + language: English (US) lists the 20 v1.0 voices,
  Mandarin lists the 100 v1.1-zh voices; model/language/voice stay coupled in TTS settings,
  conversation TTS and document config. The old 3 English voices (Maple/Sol/Vale) and
  English (UK) are no longer listed.
- TTS speed control (0.5×–2.0×, default 1.0×) in TTS settings, conversation TTS and
  document config, persisted in `tts_config.speed` and passed through `useSpeech`,
  `Speech.generate` and the audio Text-to-Speech dialog to the worker.
- Legacy Kokoro configs (`kokoro/v1.1-zh` + `en-US` + `af_maple`) are normalized on load
  to `kokoro/v1.0` + `en-US` + `af_heart` + speed 1.0, so existing installs use the new
  American English voices without manual reconfiguration.
- E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`: 41/41 on packaged and installed builds
  (Chinese/English IPC models, speed halving duration, 20 English voices, 100 Chinese
  voices, model/language coupling, legacy config migration).

## Update highlights (2026-12-22)

- Bundled **Kokoro-82M v1.1-zh** local TTS engine (`kokoro-worker/`, ~177MB with model +
  103 voices) shipped as an electron-forge extra resource; synthesized 24 kHz WAV in a
  utility process, ~1× realtime on CPU, works offline without any API key.
- Audios page **Text to Speech** dialog: text (up to 5000 chars, auto chunked), automatic
  Chinese/English voice selection, 0.5×–2.0× speed, per-chunk progress; generated audio is
  saved directly to the audio library and gets a finished transcription with sentence/word
  timeline, so the detail page is ready without the manual "Preparing audio" step.
- Global TTS engine integration: `Kokoro (本地)` in TTS settings / conversation TTS form /
  `useSpeech` / `Speech.generate`; default model/voice/language normalization moved into an
  effect to avoid Radix Select clearing values, and explicit `SelectValue` labels.
- E2E `enjoy/tests/kokoro/e2e-kokoro-tts.mjs`: 25/25 on packaged and installed builds.

## Update highlights (2026-12-20)

- Playback-mode driven recording & assessment: Play Single/Loop records and assesses only the selected sentence; Play All rewinds to the first sentence, records the full text and assesses against the complete transcription. Full-text recordings are listed under "Full text" in My Recordings.
- Local dictionary lookup audio race fix and `enjoy://` HTTP Range support (fixes seeking for "my pronunciation").
- Community section removed, sidebar/entry cleanup and "Go to AI Assistant" empty-conversation shortcut.
- Versioned AI provider/model catalog with capability-gated parameters, reasoning effort and context-window (tokens) settings.

## Repository layout (changed/added files)

- `enjoy/src/shared/vocabulary/` — shared pure functions: normalization, masking, SRS,
  spelling diff, error types.
- `enjoy/src/main/vocabulary/` — local dictionary enrichment (`enrich.ts`), validation,
  service with transactional CRUD/SRS/spelling/undo and idempotent review logs.
- `enjoy/src/main/db/models/`, `enjoy/src/main/db/migrations/` — `vocabulary_cards`,
  `vocabulary_review_logs`, and `1733000000001-add-vocabulary-card-details.js`.
- `enjoy/src/renderer/components/vocabulary/` — review/flip card, spelling card,
  add/edit dialog, list, lookup text, add-to-vocabulary button.
- `enjoy/src/renderer/pages/vocabulary.tsx` — local vocabulary page.
- `enjoy/src/main/engclaw/` + `enjoy/src/renderer/lib/engclaw-view-model.ts` +
  `enjoy/src/renderer/hooks/use-engclaw.tsx` — Engclaw manager/UI integration.
- `enjoy/tests/vocabulary/` — unit tests and local acceptance harness (fixture paths
  are environment-specific; see the implementation report).
- `enjoy/src/main/kokoro/` + `enjoy/src/shared/kokoro.ts` +
  `enjoy/src/renderer/components/audios/audio-tts-dialog.tsx` — Kokoro manager, shared
  voice constants and the audios page TTS dialog.
- `enjoy/tests/kokoro/` — Kokoro TTS packaged/installed E2E script (includes text-file
  import checks since 2026-12-22e).
- `enjoy/src/main/qwen3/` + `enjoy/src/shared/qwen3.ts` +
  `qwen3-worker/qwen3_worker.py` — optional Qwen3-TTS 0.6B manager, shared voice constants
  and one-shot Python sidecar (runtime/model under `%APPDATA%\Enjoy\qwen3-tts`, not tracked);
  the manager refines chunk timestamps into per-sentence timeline segments via echogarden
  alignment (with chunk-level fallback).
- `enjoy/tests/qwen3/` — Qwen3-TTS packaged/installed E2E script.
- `engclaw-worker/` — Engclaw worker source, vendored packages, licenses and manifest.
- `kokoro-worker/` — Kokoro runtime source/bundled `worker.cjs` (models and `worker.cjs`
  are not tracked); `kokoro-worker-deps/` holds build-only dependencies.
- `docs/engclaw-vocab/` — design plan, technical spec, implementation report,
  release notes and acceptance records.

## Current release baseline

- Version: `0.7.9-engclaw-vocab.20261222f` (previous frozen baselines: `0.7.9-engclaw-vocab.20261222e`, `0.7.9-engclaw-vocab.20261222d`, `0.7.9-engclaw-vocab.20261222c`, `0.7.9-engclaw-vocab.20261222b`, `0.7.9-engclaw-vocab.20261222`, `0.7.9-engclaw-vocab.20261220`)
- Source baseline: upstream `v0.7.9` plus this fork's changes.
- Latest update (2026-12-22f):
  - Qwen3-TTS keeps multi-sentence context chunking for natural prosody; sentence-level transcription timeline is produced by local echogarden DTW alignment (with chunk fallback).
- Update (2026-12-22e):
  - Audio TTS dialog text box accepts pasted text plus dragged plain-text files or "Choose file…" picker (highlight overlay, 2 MB limit, UTF-8/GBK/Big5/UTF-16, multi-file join).
  - Unsupported/empty/oversize files keep existing text with a toast; over-limit text is not truncated silently; imported text auto-detects language/voice as typing; whole-window drop guard prevents navigation.
- Update (2026-12-22d):
  - Optional local Qwen3-TTS 0.6B engine in the audio "Text to Speech" dialog (Kokoro stays default).
  - One-shot Python sidecar per request: no background process and no idle GPU/RAM usage; status/loading/chunk progress and cancel supported.
  - Runtime + model under `%APPDATA%\Enjoy\qwen3-tts` (~7.4GB, not in installer); audio saved with `engine=qwen3` transcription timeline.
- Update (2026-12-22c):
  - Document settings popover scrolls within the window with a sticky Save button.
  - Refresh speech reloads the persisted document config before regenerating, so new voice/model/speed applies.
- Update (2026-12-22b):
  - Kokoro v1.0 English model + 20 American English voices (Chinese stays on v1.1-zh, 100 voices).
  - TTS speed control (0.5×–2.0×) in settings/conversation/document TTS; legacy config auto-migration.
  - Voice dropdown remains scoped to language/model; English (US) = 20 v1.0 voices, 普通话 = 100 voices.
- Previous update (2026-12-22):
  - Bundled offline Kokoro-82M v1.1-zh local TTS (audio page generation + global TTS engine).
  - Audio page "Text to Speech" dialog saves generated audio with sentence/word timeline.
- Accepted results:
  - 2026-12-22f: Qwen3-TTS E2E 33/33 packaged / 33/33 installed (old multi-sentence chunking + aligned per-sentence segments); Kokoro + text import E2E 62/62 packaged / 62/62 installed; typecheck unchanged (13 pre-existing errors, no new); all older baselines 7/7 OK.
  - 2026-12-22e: Kokoro TTS + text-file import E2E 62/62 packaged / 62/62 installed; Qwen3 E2E 31/31; typecheck unchanged (13 pre-existing errors, no new); all older baselines 7/7 OK.
  - 2026-12-22d: Qwen3-TTS E2E 31/31 packaged / 31/31 installed; Kokoro regression 50/50; typecheck unchanged (13 pre-existing errors, no new); all older baselines 7/7 OK.
  - 2026-12-22c: Kokoro TTS + document E2E 50/50 packaged / 50/50 installed; typecheck unchanged (13 pre-existing errors, no new); all older baselines 7/7 OK.
  - 2026-12-22b: Kokoro TTS E2E 41/41 packaged / 41/41 installed; typecheck unchanged (13 pre-existing errors, no new); vocabulary unit 7/7.
  - 2026-12-22: Kokoro TTS E2E 25/25 packaged / 25/25 installed; typecheck unchanged (13 pre-existing errors, no new).
  - 2026-12-20: play-mode recording & full-text assessment E2E 14/14 packaged / 14/14 installed.
  - 2026-12-19 rounds: dictionary audio 19/19, Range regression 21/21, no-community/navigation 23/23, AI channels 32/32, context window 27/27.
  - 2026-12-16 vocabulary baseline: unit 7/7, migration 90/90, API 118/118, offline vocabulary E2E 75/75, media panel 6/6, review-card lookup 11/11, Engclaw regression 7/7.

## Build / run

Prerequisites: Node.js >= 20, Yarn 4 (`.yarn/releases/yarn-4.6.0.cjs`), Windows for the
Engclaw worker binaries (the Electron app itself follows upstream cross-platform setup).

```bash
# 1) Install JS dependencies and build/run the desktop app (upstream workflow)
yarn install
yarn enjoy:package

# 2) Engclaw worker (optional local pronunciation engine)
cd engclaw-worker
npm install
npm run build
# models/ and assets/ are not in git; restore them per engclaw-worker/manifest.json
# and MODEL_LICENSES.md before using local pronunciation assessment.
```

Packaging with `enjoy/forge.config.js` copies `../engclaw-worker` and `../kokoro-worker`
as extra resources; if the worker binaries/models are absent, the app still runs (Azure
remains the default pronunciation engine and online/Kokoro paths report a clear error
when the local worker/model is missing).

Kokoro local TTS worker (runtime copied into the installer, ~280MB with both models + voices):

```bash
# build tooling (not copied into the app): @uzen/kokoro-js, phonemizer, pinyin-pro, esbuild
cd kokoro-worker-deps
npm install --ignore-scripts
cd ../kokoro-worker
node build-worker.mjs    # writes worker.cjs; models/ and worker.cjs are gitignored

# stage the Chinese model (Apache-2.0) at:
# kokoro-worker/models/onnx-community/Kokoro-82M-v1.1-zh-ONNX/
#   onnx/model_quantized.onnx  (127,356,597 bytes)
#   tokenizer.json, tokenizer_config.json, config.json
#   voices/*.bin               (100 Mandarin voices; the folder also may keep the 3 legacy
#                               English packs af_maple/af_sol/bf_vale for old configs)
# source: hexgrad/Kokoro-82M-v1.1-zh -> onnx-community/Kokoro-82M-v1.1-zh-ONNX
#
# stage the English model (Apache-2.0) at:
# kokoro-worker/models/onnx-community/Kokoro-82M-v1.0-ONNX/
#   onnx/model_quantized.onnx  (92,361,116 bytes)
#   tokenizer.json, tokenizer_config.json, config.json
#   voices/*.bin               (20 American English voices: 11 af_* + 9 am_*, 522,240 bytes each)
# source: hexgrad/Kokoro-82M -> onnx-community/Kokoro-82M-v1.0-ONNX
```

Build-machine note: `node_modules/ffmpeg-static/ffmpeg.exe` and
`node_modules/@andrkrn/ffprobe-static/ffprobe.exe` must be about 81MB each; an incomplete
download breaks audio compression/import in the packaged app.

Local dictionary enrichment at runtime looks for installed preset dictionaries under
`<EnjoyLibrary>/dictionaries/<presetName>/<presetName>.sqlite` (for example `ldoce5`).
Those dictionaries are third-party downloads and are not included in this repository;
without them the app falls back to the built-in Cambridge English dictionary and leaves
Chinese glosses empty rather than fabricating or fetching them online.

## Tests

Pure shared unit tests are runnable without user fixtures:

```bash
cd enjoy
node tests/vocabulary/build-unit.mjs
node --test tests/vocabulary/unit.test.mjs

# Kokoro TTS E2E (isolated settings/library under C:/e079-test; no real user data)
KOKORO_E2E_EXE="C:/.../Enjoy-win32-x64/enjoy.exe" node tests/kokoro/e2e-kokoro-tts.mjs
```

The API/E2E/migration scripts under `enjoy/tests/vocabulary/` document the acceptance
harness used for the Windows release; they expect local fixture copies and configurable
paths described in `docs/engclaw-vocab/vocabulary-cards-implementation-report.md`.

## Data, privacy and safety

- Vocabulary tables and Engclaw assessments live in the local SQLite database.
- No new cloud sync or `localStorage` storage for vocabulary cards.
- Spelling answers are normalized for grading and raw wrong answers are not persisted.
- Do not commit `Documents/EnjoyLibrary`, API keys, model weights, downloaded dictionaries,
  or built installers to this repository.

## Known limitations

- Installers are not code-signed; Windows SmartScreen may warn.
- Rich dictionary extraction (POS-grouped Chinese meanings, collocations, derivatives,
  synonyms) is tuned to the LDOCE5++ HTML layout; other presets fall back to flatter
  glosses and user-imported MDict (`.mdx/.mdd`) files are not parsed.
- Engclaw gate 2 accuracy acceptance from upstream integration remains open; local
  assessment stays opt-in and Azure remains the default engine.
- E2E harness scripts contain Windows-local fixture defaults for the original acceptance
  environment; adapt paths/fixtures for your machine.
- Kokoro Mandarin phonemization is a community JS port (approximation of misaki v1.1);
  rare polyphonic characters/proper nouns may be read incorrectly. English uses Kokoro v1.0
  with the 20 American English voices (no English UK or other v1.0 languages exposed; v1.0
  official grades note some voices have small training data). Switching models reloads the
  worker (~1–2s) and synthesis speed depends on CPU (~1× realtime on the release machine).

## License and credits

- Upstream Enjoy is licensed under GPL-3.0 (see `LICENSE`).
- Engclaw worker third-party/model licenses are documented in
  `engclaw-worker/THIRD_PARTY_LICENSES.md` and `engclaw-worker/MODEL_LICENSES.md`.
- Kokoro-82M v1.1-zh / v1.0 model weights are Apache-2.0 (see `kokoro-worker/README.md`
  for attribution); `phonemizer` bundles eSpeak NG data (GPLv3) — review obligations before
  redistributing installers publicly.
- Model weights, espeak-ng assets, preset dictionaries and user audio/data are not part of
  this source repository.
