import { format } from "date-fns";

import { secretsFileSchema, type SecretsFile } from "./api";

/** Файл импорта не прочитан: текст ошибки показывается пользователю */
export class ImportFileError extends Error {
  override readonly name = "ImportFileError";
}

/** Имя файла экспорта с датой выгрузки */
export function exportFileName(now: Date = new Date()): string {
  return `credentials-${format(now, "yyyy-MM-dd")}.json`;
}

/** Прочитать файл экспорта и проверить формат до отправки на сервер */
export async function readSecretsFile(file: Blob): Promise<SecretsFile> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch (error) {
    throw new ImportFileError("Файл не похож на JSON", { cause: error });
  }
  const parsed = secretsFileSchema.safeParse(data);
  if (!parsed.success) {
    throw new ImportFileError("Это не файл экспорта учётных данных Conductor", {
      cause: parsed.error,
    });
  }
  return parsed.data;
}
