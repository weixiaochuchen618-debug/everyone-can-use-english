import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

/**
 * Load onnxruntime-node from the host app instead of the worker's build-time
 * node_modules, so the dev app and the packaged app use the same runtime
 * (1.20.1) and the worker bundle does not have to ship ORT itself.
 */
function resolveOrt(): any {
  const candidates: string[] = [];
  if (process.env.ENJOY_KOKORO_ORT_DIR) {
    candidates.push(process.env.ENJOY_KOKORO_ORT_DIR);
  }
  const root = process.env.ENJOY_KOKORO_ROOT;
  if (root) {
    // dev: <repo>/kokoro-worker -> <repo>/node_modules/onnxruntime-node
    // packaged: resources/kokoro-worker -> resources/node_modules/onnxruntime-node
    candidates.push(path.resolve(root, "..", "node_modules", "onnxruntime-node"));
  }
  candidates.push(
    path.resolve(__dirname, "..", "node_modules", "onnxruntime-node")
  );
  candidates.push(
    path.resolve(process.cwd(), "node_modules", "onnxruntime-node"),
    path.resolve(process.cwd(), "..", "node_modules", "onnxruntime-node")
  );

  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, "package.json"))) {
        const req = createRequire(path.join(dir, "package.json"));
        return req(dir);
      }
    } catch {
      // try next candidate
    }
  }

  // Fallback to the normal module resolution relative to the bundled worker.
  const fallbackReq = createRequire(__filename);
  return fallbackReq("onnxruntime-node");
}

const ort = resolveOrt();

export const InferenceSession = ort.InferenceSession;
export const Tensor = ort.Tensor;
export const ortVersion: string = (() => {
  try {
    const req = createRequire(__filename);
    return req("onnxruntime-node/package.json").version;
  } catch {
    return "unknown";
  }
})();
