import { STEP_IDS } from "./runOptions";
import type { Run } from "./runsApi";

/** Отметка этапа на шкале хода запуска */
export type StageState = "done" | "active" | "waiting" | "failed" | "pending";

/** Состояние шага сценария по ходу запуска */
export function stepState(run: Run, step: string): StageState {
  if (step in run.completed) return "done";
  if (run.step !== step) return "pending";
  if (run.status === "running") return "active";
  if (run.status === "waiting_for_input") return "waiting";
  return run.status === "failed" ? "failed" : "pending";
}

/** Состояние этапа ручной проверки: между ревью и черновиками */
export function reviewGateState(run: Run): StageState {
  if (run.pause === "development_review") return "waiting";
  if (STEP_IDS.drafts in run.completed || run.step === STEP_IDS.drafts) return "done";
  return run.status === "cancelled" && STEP_IDS.review in run.completed ? "failed" : "pending";
}
