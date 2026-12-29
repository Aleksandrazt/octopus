/**
 * Обновление открытой вкладки после пересборки стенда: файлы чанков прежней сборки удалены,
 * и раздел, который ещё не открывали, загрузить неоткуда
 */

/** Так Chrome, Firefox и Safari сообщают, что чанк не загрузился */
const CHUNK_ERRORS = [
  "Failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "Importing a module script failed",
  "Unable to preload CSS",
];

const RELOADED_AT = "octopus.staleBuild.reloadedAt";
/** Повторный сбой в этот срок означает, что перезагрузка не помогла */
const RETRY_AFTER_MS = 60_000;

/** Не загрузился чанк раздела, а не упал его код */
export function isChunkError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERRORS.some((text) => error.message.includes(text));
}

/** Помогла ли бы перезагрузка: сразу после предыдущей она только зациклит страницу */
export function canReload(now = Date.now()): boolean {
  return now - Number(sessionStorage.getItem(RELOADED_AT) ?? 0) > RETRY_AFTER_MS;
}

/** Открывает текущий адрес заново, уже из новой сборки */
export function reloadBuild(now = Date.now()): void {
  sessionStorage.setItem(RELOADED_AT, String(now));
  window.location.reload();
}
