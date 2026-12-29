/** Названия сервисов в сводке; ключи — имена из Gateway, незнакомый показывается как есть */
const SERVICE_TITLES: Readonly<Record<string, string>> = {
  gateway: "Gateway",
  development: "Разработка",
  workflow: "Сценарии",
  publications: "Публикации",
  diary: "Дневник",
  wishlist: "Покупки",
  notes: "Заметки",
  museum: "Личный музей",
  moodboards: "Мудборды",
  care: "Здоровье и уход",
  tracker: "Трекер",
  credentials: "Учётные данные",
  "execution-worker": "Исполнитель задач",
  "task-manager": "Очередь задач",
  roadmap: "Командный центр",
  planner: "План дня",
  telegram: "Telegram",
  exporter: "Перенос данных",
  achievements: "Ачивки",
};

export function serviceTitle(service: string): string {
  return SERVICE_TITLES[service] ?? service;
}

/** Подряд идущие %XX: одна такая цепочка — один или несколько символов UTF-8 */
const PERCENT_RUN = /(?:%[0-9A-Fa-f]{2})+/g;

/** Длина одного %XX в символах */
const ESCAPE_LENGTH = 3;
/** Самый длинный символ UTF-8 — четыре байта */
const MAX_UTF8_BYTES = 4;

/** Раскодировать цепочку %XX по символам: битый байт остаётся как был, соседи — нет */
function decodeRun(run: string): string {
  let result = "";
  let at = 0;
  while (at < run.length) {
    let decoded: string | null = null;
    let used = ESCAPE_LENGTH;
    for (let bytes = 1; bytes <= MAX_UTF8_BYTES && decoded === null; bytes += 1) {
      used = bytes * ESCAPE_LENGTH;
      if (at + used > run.length) break;
      try {
        decoded = decodeURIComponent(run.slice(at, at + used));
      } catch {
        // Не хватает байтов символа или они битые: пробуем длиннее
      }
    }
    if (decoded === null) {
      result += run.slice(at, at + ESCAPE_LENGTH);
      at += ESCAPE_LENGTH;
    } else {
      result += decoded;
      at += used;
    }
  }
  return result;
}

/**
 * Адрес запроса в журнале для чтения человеком: %D0%9C… → «М…». Байты, которые не
 * складываются в UTF-8, остаются как есть, чтобы битый адрес не ломал строку журнала
 */
export function decodeLogText(text: string): string {
  return text.replace(PERCENT_RUN, decodeRun);
}

const MEBIBYTE = 1024 * 1024;

export function formatMemory(bytes: number | null): string {
  return bytes === null ? "—" : `${Math.round(bytes / MEBIBYTE)} МБ`;
}

export function formatMs(value: number | null): string {
  return value === null ? "—" : `${Math.round(value)} мс`;
}

export function formatUptime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days) return `${days} д ${hours % 24} ч`;
  if (hours) return `${hours} ч ${minutes % 60} мин`;
  return `${minutes} мин`;
}

/** Сервис из журнала → сервис в планах и багах; прочие служебные относятся к разработке */
const SERVICE_AREAS: Readonly<Record<string, string>> = {
  gateway: "general",
  workflow: "development",
  "execution-worker": "development",
  "task-manager": "development",
  roadmap: "center",
};

/** Первая часть пути запроса → сервис в планах, например /tracker/... → tracker */
const PATH_AREAS: Readonly<Record<string, string>> = {
  roadmap: "center",
  monitoring: "center",
  export: "exporter",
};

/**
 * Куда записать баг по записи журнала: для запроса через Gateway — сервис из пути,
 * иначе сервис, чей это журнал
 */
export function bugArea(service: string, path: string | null, areas: ReadonlySet<string>): string {
  const segment = path?.split(/[/?]/).find(Boolean) ?? "";
  const fromPath = PATH_AREAS[segment] ?? segment;
  if (service === "gateway" && areas.has(fromPath)) return fromPath;
  const own = SERVICE_AREAS[service] ?? service;
  return areas.has(own) ? own : "general";
}
