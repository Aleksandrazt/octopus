import type { PauseReason, RunStatus } from "./runsApi";

/** Подпись и цвет состояния запуска */
export const RUN_STATUS_VIEWS = {
  running: { label: "Идёт", tone: "bg-sky-500/15 text-sky-200" },
  waiting_for_input: { label: "Ждёт тебя", tone: "bg-amber-500/15 text-amber-200" },
  succeeded: { label: "Готово", tone: "bg-emerald-500/15 text-emerald-200" },
  recovered: { label: "Завершён с пропуском", tone: "bg-emerald-500/10 text-emerald-100/80" },
  failed: { label: "Ошибка", tone: "bg-red-500/15 text-red-300" },
  cancelled: { label: "Отменён", tone: "bg-zinc-500/15 text-zinc-300" },
} as const satisfies Record<RunStatus, { label: string; tone: string }>;

export const RUN_FILTER_IDS = ["all", "waiting", "running", "finished", "failed"] as const;
export type RunFilterId = (typeof RUN_FILTER_IDS)[number];

/** Запуск дошёл до конца: можно оформлять PR и закрывать задачу */
export const FINISHED_STATUSES: ReadonlyArray<RunStatus> = ["succeeded", "recovered"];

/** Отбор журнала запусков по состоянию */
export const RUN_FILTERS = {
  all: { label: "Все запуски", statuses: undefined },
  waiting: { label: "Ждут меня", statuses: ["waiting_for_input"] },
  running: { label: "Идут", statuses: ["running"] },
  finished: { label: "Завершены", statuses: FINISHED_STATUSES },
  failed: { label: "Ошибка и отмена", statuses: ["failed", "cancelled"] },
} as const satisfies Record<
  RunFilterId,
  { label: string; statuses: ReadonlyArray<RunStatus> | undefined }
>;

export const PAUSE_TITLES = {
  development_review: "Твоя проверка",
  manual_action: "Нужно твоё действие",
  merge_conflict: "Конфликт слияния",
} as const satisfies Record<PauseReason, string>;

/** Шаги сценария разработки в Workflow */
export const STEP_IDS = {
  implementation: "implementation",
  review: "review",
  drafts: "drafts",
} as const;
