/** Сервисы за Gateway; совпадают с Service в services/common/constant/enums.py */
export const SERVICES = [
  "development",
  "workflow",
  "publications",
  "diary",
  "wishlist",
  "credentials",
  "execution-worker",
  "task-manager",
  "notifications",
  "roadmap",
] as const;

export type ServiceName = (typeof SERVICES)[number];
