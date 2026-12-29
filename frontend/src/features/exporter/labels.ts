import type { BlockStatus, ConflictPolicy, JobStatus } from "./api";

/** Названия блоков данных как в меню разделов; блок новой сборки показывается по имени */
const BLOCK_TITLES: Readonly<Record<string, string>> = {
  credentials: "Учётные данные",
  development: "Разработка",
  workflow: "Сценарии разработки",
  diary: "Дневник",
  tracker: "Трекер",
  publications: "Публикации",
  planner: "План дня",
  wishlist: "Покупки",
  notes: "Заметки",
  care: "Здоровье и уход",
  museum: "Личный музей",
  moodboards: "Мудборды",
  roadmap: "Командный центр",
  achievements: "Ачивки",
};

export function blockTitle(name: string): string {
  return BLOCK_TITLES[name] ?? name;
}

interface StatusView {
  readonly label: string;
  readonly tone: string;
}

export const JOB_STATUS_VIEWS: Record<JobStatus, StatusView> = {
  queued: { label: "В очереди", tone: "text-info" },
  running: { label: "Идёт", tone: "text-info" },
  succeeded: { label: "Готово", tone: "text-success" },
  failed: { label: "Ошибка", tone: "text-danger" },
};

export const BLOCK_STATUS_VIEWS: Record<BlockStatus, StatusView> = {
  imported: { label: "перенесён", tone: "text-success" },
  skipped: { label: "пропущен", tone: "text-warning" },
  failed: { label: "ошибка", tone: "text-danger" },
};

/** Статусы блоков при проверке «Что добавится»: ничего ещё не перенесено */
export const DRY_RUN_STATUS_VIEWS: Record<BlockStatus, StatusView> = {
  imported: { label: "можно перенести", tone: "text-info" },
  skipped: { label: "будет пропущен", tone: "text-warning" },
  failed: { label: "не перенесётся", tone: "text-danger" },
};

/** Коды git status в словах, чтобы список изменений читался без git */
const CHANGE_KINDS: Readonly<Record<string, string>> = {
  M: "изменён",
  A: "добавлен",
  D: "удалён",
  R: "переименован",
  C: "скопирован",
  "?": "новый",
};

/** Строка git status --porcelain («XY путь») как «вид — путь» */
export function describeChange(change: string): { readonly kind: string; readonly path: string } {
  const code = change.slice(0, 2).trim().charAt(0);
  return { kind: CHANGE_KINDS[code] ?? "изменён", path: change.slice(3) };
}

/** Минимальная длина пароля нового архива; совпадает с MIN_PASSPHRASE_LENGTH сервиса */
export const MIN_PASSPHRASE_LENGTH = 12;

/** Дата и время задания или файла: «18 декабря, 23:40» */
export const dateTimeFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
});

/** Чья версия записи остаётся при импорте */
export const CONFLICT_POLICY_VIEWS: Record<
  ConflictPolicy,
  { readonly label: string; readonly hint: string }
> = {
  newer: {
    label: "Взять более новую",
    hint: "Останется версия, которую правили позже. Записи без времени правки и файлы не меняются.",
  },
  archive: {
    label: "Взять из архива",
    hint: "Версия архива заменит записи и файлы стенда, даже если здесь их правили позже.",
  },
  keep: {
    label: "Оставить как здесь",
    hint: "Записи и файлы стенда не изменятся, из архива придёт только недостающее.",
  },
};
