import { build } from "esbuild";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
// Build-time tooling lives outside kokoro-worker so extraResource copies only
// the worker runtime (worker.cjs + models), not ~470MB of build dependencies.
const depsRequire = createRequire(
  path.join(root, "..", "kokoro-worker-deps", "package.json")
);
const depsNodeModules = path.dirname(
  depsRequire.resolve("esbuild/package.json")
);
const nodeModulesRoot = path.resolve(depsNodeModules, "..");
const esbuild = depsRequire("esbuild");

await esbuild.build({
  entryPoints: [path.join(root, "src", "worker.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: path.join(root, "worker.cjs"),
  nodePaths: [nodeModulesRoot],
  alias: {
    // Use our tiny ONNX Runtime shim instead of @huggingface/transformers.
    "@huggingface/transformers": path.join(root, "src", "transformers-shim.ts"),
    // Resolve onnxruntime-node from the app's node_modules (not from the
    // worker's build-time node_modules) so dev and packaged builds match.
    "onnxruntime-node": path.join(root, "src", "ort-loader.ts"),
  },
  logLevel: "info",
});
