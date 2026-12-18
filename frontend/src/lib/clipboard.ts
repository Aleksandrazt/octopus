/** Ошибка записи в буфер обмена с понятным пользователю текстом */
class ClipboardError extends Error {
  override readonly name = "ClipboardError";

  constructor(cause: unknown) {
    super("Не удалось скопировать: браузер запретил доступ к буферу обмена", { cause });
  }
}

/** Через сколько секрет убирается из буфера обмена, если его не заменили другим текстом */
export const SECRET_CLEAR_MS = 45_000;

/** Права на чтение буфера в Permissions API; в TypeScript этого имени пока нет */
const CLIPBOARD_READ = "clipboard-read" as PermissionName;

export interface CopyOptions {
  /** Очистить буфер через столько миллисекунд, если в нём всё ещё скопированный текст */
  readonly clearAfterMs?: number;
}

/** Номер последнего копирования из приложения: по нему видно, что текст заменили */
let lastCopy = 0;

/** Можно ли прочитать буфер без запроса разрешения у пользователя */
async function canReadSilently(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: CLIPBOARD_READ });
    return status.state === "granted";
  } catch {
    // Firefox и Safari не знают clipboard-read: чтение показало бы запрос «Вставить»
    return false;
  }
}

/**
 * Всё ли ещё в буфере скопированный текст. Если браузер даёт прочитать буфер, сверяется
 * содержимое; иначе считается, что текст на месте, пока приложение не копировало другое.
 * Текст, скопированный в другой программе, во втором случае будет стёрт: это меньшее зло,
 * чем оставить секрет в буфере.
 */
async function stillCopied(text: string, copy: number): Promise<boolean> {
  if (copy !== lastCopy) return false;
  if (!(await canReadSilently())) return true;
  return (await navigator.clipboard.readText()) === text;
}

async function clearIfUnchanged(text: string, copy: number): Promise<void> {
  try {
    if (await stillCopied(text, copy)) await navigator.clipboard.writeText("");
  } catch {
    // Окно без фокуса или запрет браузера: очистка — лучшее усилие, сообщать некому
  }
}

/**
 * Копирует текст в буфер обмена. С clearAfterMs (для секретов) буфер очищается через
 * заданное время, если в нём по-прежнему этот текст.
 */
export async function copyText(text: string, options: CopyOptions = {}): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    throw new ClipboardError(error);
  }
  const copy = ++lastCopy;
  const { clearAfterMs } = options;
  if (clearAfterMs !== undefined) {
    window.setTimeout(() => void clearIfUnchanged(text, copy), clearAfterMs);
  }
}

/** Параметры копирования секрета: значение не остаётся в буфере надолго */
export const SECRET_COPY: CopyOptions = { clearAfterMs: SECRET_CLEAR_MS };
