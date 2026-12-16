import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.join(root, "vendor");

await build({
  entryPoints: [path.join(root, "src", "worker.ts")],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: path.join(root, "worker.cjs"),
  external: ["onnxruntime-node"],
  alias: {
    "@engclaw/pronounce": path.join(vendor, "packages", "pronounce", "src", "index.ts"),
    "@engclaw/prosody": path.join(vendor, "packages", "prosody", "src", "index.ts"),
    "@engclaw/ipc-contract": path.join(vendor, "packages", "ipc-contract", "src", "index.ts"),
  },
  logLevel: "info",
});
