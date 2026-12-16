# Engclaw local pronunciation worker

Source for the offline Engclaw 0.8.0 pronunciation-assessment worker used by the Enjoy fork.

- `src/worker.ts`: worker entry (JSON IPC protocol, no network access).
- `vendor/`: vendored pronunciation/prosody packages and runtime helpers (GPL-3.0, see `LICENSE`).
- `build-worker.mjs`: bundles `src/worker.ts` into `worker.cjs` with esbuild.
- `manifest.json`: expected file list and SHA-256 checksums for runtime assets/models.
- `MODEL_LICENSES.md`, `THIRD_PARTY_LICENSES.md`: model and third-party license notes.

## Not committed

`models/`, `assets/`, `node_modules/` and the built `worker.cjs` are intentionally not
included in this repository:

- Model weights (about 1.4 GB) are third-party assets with separate licenses and exceed
  normal Git hosting limits; see `MODEL_LICENSES.md` and `manifest.json`.
- `assets/` contains espeak-ng and small ONNX support assets whose redistribution terms
  are documented in `THIRD_PARTY_LICENSES.md`.
- `node_modules/` contains `onnxruntime-node` native binaries.

## Build

```bash
cd engclaw-worker
npm install          # esbuild (devDependency)
npm run build        # outputs worker.cjs
```

The desktop app resolves the worker from `resources/engclaw-worker` in packaged builds
and from `../engclaw-worker` during local development. Restore `models/` and `assets/`
according to `manifest.json` and the model license notes before running local assessment.
