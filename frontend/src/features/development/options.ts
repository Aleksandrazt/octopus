import type { TaskRole } from "./api";

/** Статусы задач Битрикс24 по их номерам */
export const STATUS_LABELS: Readonly<Record<number, string>> = {
  1: "Новая",
  2: "Ждёт выполнения",
  3: "Выполняется",
  4: "Ждёт контроля",
  5: "Завершена",
  6: "Отложена",
  7: "Отклонена",
};

export const STATUS_PRESET_IDS = [
  "progress",
  "started",
  "pending",
  "open",
  "review",
  "deferred",
  "done",
  "all",
] as const;
export type StatusPresetId = (typeof STATUS_PRESET_IDS)[number];

interface StatusPreset {
  readonly label: string;
  /** Пустой список — без фильтра по статусу */
  readonly statuses: ReadonlyArray<number>;
}

/** Наборы статусов для фильтра; по умолчанию показываются выполняемые задачи */
export const STATUS_PRESETS = {
  // Как список «В работе» в Битрикс24: и ждущие выполнения, и уже начатые
  progress: { label: "В работе", statuses: [1, 2, 3] },
  started: { label: "Выполняются", statuses: [3] },
  pending: { label: "Ждут выполнения", statuses: [2] },
  open: { label: "Все незавершённые", statuses: [1, 2, 3, 4, 6] },
  review: { label: "Ждут контроля", statuses: [4] },
  deferred: { label: "Отложенные", statuses: [6] },
  done: { label: "Завершённые", statuses: [5] },
  all: { label: "Все статусы", statuses: [] },
} as const satisfies Record<StatusPresetId, StatusPreset>;

export const DEFAULT_STATUS_PRESET: StatusPresetId = "progress";

/** Роль в задаче глазами владельца вебхука */
export const ROLE_LABELS = {
  responsible: "Я исполнитель",
  accomplice: "Я соисполнитель",
  auditor: "Я наблюдатель",
  creator: "Я постановщик",
} as const satisfies Record<TaskRole, string>;

export const DEFAULT_ROLE: TaskRole = "responsible";

/** Приоритет задачи Битрикс24: 0 — низкий, 1 — обычный, 2 — высокий */
export const HIGH_PRIORITY = 2;
export const PRIORITY_LABELS: Readonly<Record<number, string>> = {
  0: "Низкий",
  1: "Обычный",
  2: "Высокий",
};

export const TASK_SORT_IDS = ["priority", "deadline", "changed"] as const;
export type TaskSort = (typeof TASK_SORT_IDS)[number];

export const SORT_LABELS = {
  priority: "По важности",
  deadline: "По сроку",
  changed: "Недавно изменённые",
} as const satisfies Record<TaskSort, string>;

export const DEFAULT_SORT: TaskSort = "priority";
