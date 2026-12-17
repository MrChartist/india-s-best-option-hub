/** Messages between the backtest client and its module Web Worker. */
import type { SweepInput, SweepOutput } from "./sweep";
import type { BacktestInput, BacktestOutput, BacktestProgress } from "./types";

export type WorkerInMessage = { type: "run"; id: number; input: BacktestInput } | { type: "sweep"; id: number; input: SweepInput };

export type WorkerOutMessage =
  | { type: "progress"; id: number; progress: BacktestProgress }
  | { type: "result"; id: number; output: BacktestOutput }
  | { type: "sweep-result"; id: number; output: SweepOutput }
  | { type: "error"; id: number; message: string };
