/** Сервисы за Gateway; совпадают с Service в services/common/constant/enums.py */
export const SERVICES = [
  "development",
  "workflow",
  "publications",
  "diary",
  "wishlist",
  "notes",
  "museum",
  "moodboards",
  "care",
  "tracker",
  "credentials",
  "execution-worker",
  "task-manager",
  "roadmap",
  "planner",
  "telegram",
  "exporter",
  "achievements",
] as const;

export type ServiceName = (typeof SERVICES)[number];
