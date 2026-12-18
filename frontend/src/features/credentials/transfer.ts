import { format } from "date-fns";

import {
  encryptedSecretsFileSchema,
  secretsFileSchema,
  type EncryptedSecretsFile,
  type SecretsFile,
} from "./api";

/** Файл импорта не прочитан: текст ошибки показывается пользователю */
export class ImportFileError extends Error {
  override readonly name = "ImportFileError";
}

/** Файл импорта: открытая выгрузка прежнего формата или зашифрованная паролем */
export type TransferFile =
  | { readonly encrypted: false; readonly file: SecretsFile }
  | { readonly encrypted: true; readonly file: EncryptedSecretsFile };

const FOREIGN_FILE = "Это не файл экспорта учётных данных Octopus";

/** Имя файла экспорта с датой выгрузки */
export function exportFileName(now: Date = new Date()): string {
  return `credentials-${format(now, "yyyy-MM-dd")}.json`;
}

/** Имя зашифрованного файла экспорта: по нему видно, что без пароля его не открыть */
export function encryptedExportFileName(now: Date = new Date()): string {
  return `credentials-${format(now, "yyyy-MM-dd")}.encrypted.json`;
}

async function readJson(file: Blob): Promise<unknown> {
  try {
    return JSON.parse(await file.text());
  } catch (error) {
    throw new ImportFileError("Файл не похож на JSON", { cause: error });
  }
}

/** Прочитать файл импорта любого из двух форматов и проверить его до отправки на сервер */
export async function readTransferFile(file: Blob): Promise<TransferFile> {
  const data = await readJson(file);
  const encrypted = encryptedSecretsFileSchema.safeParse(data);
  if (encrypted.success) {
    return { encrypted: true, file: encrypted.data };
  }
  const plain = secretsFileSchema.safeParse(data);
  if (plain.success) {
    return { encrypted: false, file: plain.data };
  }
  throw new ImportFileError(FOREIGN_FILE, { cause: plain.error });
}

/** Прочитать файл экспорта и проверить формат до отправки на сервер */
export async function readSecretsFile(file: Blob): Promise<SecretsFile> {
  const data = await readJson(file);
  const parsed = secretsFileSchema.safeParse(data);
  if (!parsed.success) {
    throw new ImportFileError(FOREIGN_FILE, {
      cause: parsed.error,
    });
  }
  return parsed.data;
}
