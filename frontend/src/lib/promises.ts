/**
 * Не ждать промис, ошибку которого уже показали пользователю: уведомлением мутации
 * (useSectionMutation или свой onError) или подписью «Не сохранено» у автосохранения.
 * Отказ гасится только для того, чтобы он не ушёл в unhandledrejection
 */
export function ignoreHandled(promise: Promise<unknown>): void {
  void promise.catch(() => undefined);
}

/**
 * Необязательный шаг, сбой которого не мешает основному сценарию: например, чтение тела
 * ошибки или запоминание папки. При сбое результата нет
 */
export function optional<T>(promise: Promise<T>): Promise<T | undefined> {
  return promise.catch(() => undefined);
}
