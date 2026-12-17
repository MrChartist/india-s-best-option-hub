/**
 * Module Web Worker for the backtester (single runs and parameter sweeps).
 * Created with: new Worker(new URL("./worker.ts", import.meta.url), { type: "module" })
 */
import type { WorkerInMessage, WorkerOutMessage } from "./protocol";
import { runSteps } from "./run";
import { sweepSteps } from "./sweep";
import type { BacktestProgress } from "./types";

interface WorkerScope {
  postMessage(message: WorkerOutMessage): void;
  addEventListener(type: "message", listener: (e: MessageEvent<WorkerInMessage>) => void): void;
}

const scope = self as unknown as WorkerScope;

function drive<T>(id: number, it: Generator<BacktestProgress, T, void>): T {
  let last = 0;
  for (;;) {
    const step = it.next();
    if (step.done) return step.value;
    const t = Date.now();
    if (t - last > 50 || step.value.done === step.value.total) {
      last = t;
      scope.postMessage({ type: "progress", id, progress: step.value });
    }
  }
}

scope.addEventListener("message", (e) => {
  const msg = e.data;
  if (!msg) return;
  try {
    if (msg.type === "run") scope.postMessage({ type: "result", id: msg.id, output: drive(msg.id, runSteps(msg.input)) });
    else if (msg.type === "sweep") scope.postMessage({ type: "sweep-result", id: msg.id, output: drive(msg.id, sweepSteps(msg.input)) });
  } catch (err) {
    scope.postMessage({ type: "error", id: msg.id, message: err instanceof Error ? err.message : "Backtest failed" });
  }
});
