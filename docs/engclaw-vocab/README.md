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

All vocabulary cards and review logs are stored locally in each user's SQLite database
(`Documents/EnjoyLibrary/<userId>/enjoy_database.sqlite`). No `localStorage` vocabulary
data and no cloud sync are used. Downloaded dictionaries, audio files and user data are
never bundled in this repository.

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
- `engclaw-worker/` — Engclaw worker source, vendored packages, licenses and manifest.
- `docs/engclaw-vocab/` — design plan, technical spec, implementation report and
  acceptance record.

## Current release baseline

- Version: `0.7.9-engclaw-vocab.20261220` (previous frozen baseline: `0.7.9-engclaw-vocab.20261216`)
- Source baseline: upstream `v0.7.9` plus this fork's changes.
- Latest update (2026-12-20):
  - Playback-mode driven recording & assessment (single sentence vs full text), 5-minute local assessment limit, full-text recordings bucket.
  - `enjoy://` Range support and dictionary lookup popup audio race fix.
  - Community removed / navigation streamlined; AI channel + model catalog, reasoning effort and context window (tokens); chat notification race fix.
- Accepted results:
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

Packaging with `enjoy/forge.config.js` copies `../engclaw-worker` as an extra resource;
if the worker binaries/models are absent, the app still runs and keeps the default
engine behavior (Azure remains the default; Engclaw is opt-in in preferences).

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

## License and credits

- Upstream Enjoy is licensed under GPL-3.0 (see `LICENSE`).
- Engclaw worker third-party/model licenses are documented in
  `engclaw-worker/THIRD_PARTY_LICENSES.md` and `engclaw-worker/MODEL_LICENSES.md`.
- Model weights, espeak-ng assets, preset dictionaries and user audio/data are not part of
  this source repository.
