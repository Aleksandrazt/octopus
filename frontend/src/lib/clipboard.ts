/** Ошибка записи в буфер обмена с понятным пользователю текстом */
export class ClipboardError extends Error {
  override readonly name = "ClipboardError";

  constructor(cause: unknown) {
    super("Не удалось скопировать: браузер запретил доступ к буферу обмена", { cause });
  }
}

export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    throw new ClipboardError(error);
  }
}
