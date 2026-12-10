/** Текст ошибки для уведомления: свой у известных ошибок, запасной у неожиданных */
export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}
