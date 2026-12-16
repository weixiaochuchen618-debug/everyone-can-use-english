// Development-only Gate 0 spike: verify utilityProcess.fork can run the
// Engclaw worker from Electron (same IPC path as the packaged app).
const { app, utilityProcess } = require("electron");
const path = require("path");

const workerPath = path.join(__dirname, "worker.cjs");
const root = __dirname;
const sample = "D:/English1000/09_学习工具/EnjoyLab/realbench/samples/26028628_00.wav";

app.whenReady().then(() => {
  const t0 = Date.now();
  const child = utilityProcess.fork(workerPath, [], {
    env: { ...process.env, ENJOY_ENGCLAW_ROOT: root },
    stdio: "pipe",
  });
  let done = false;
  const finish = (code) => {
    if (done) return;
    done = true;
    try { child.kill(); } catch {}
    app.exit(code);
  };
  child.on("message", (msg) => {
    if (msg.type === "state") console.log("STATE", msg.stage, Date.now() - t0);
    else if (msg.type === "ready") {
      console.log("READY", msg.initMs, msg.engine, "wall", Date.now() - t0);
      child.postMessage({
        type: "analyze",
        requestId: "gate0",
        audioPath: sample,
        referenceText: "Hi, I'm Melon.",
        language: "en-US",
      });
    } else if (msg.type === "progress") console.log("PROGRESS", msg.requestId, msg.stage);
    else if (msg.type === "result") {
      console.log("RESULT", JSON.stringify({
        score: msg.result.score,
        pace: msg.result.pace,
        errors: msg.result.differences.errors.length,
        transcript: msg.result.transcribe,
        elapsedMs: msg.elapsedMs,
      }));
      finish(0);
    } else if (msg.type === "error" || msg.type === "fatal") {
      console.error("ERROR", msg);
      finish(1);
    }
  });
  child.on("exit", (code) => {
    console.log("CHILD_EXIT", code);
    if (!done) finish(2);
  });
  setTimeout(() => { console.error("TIMEOUT"); finish(3); }, 90000);
});
