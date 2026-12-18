import { useSectionMutation } from "@/api/mutations";
import { downloadJson } from "@/lib/download";

import {
  credentialsApi,
  type EncryptedSecretsFile,
  type ImportResult,
  type SecretsFile,
} from "./api";
import { encryptedExportFileName, exportFileName, readTransferFile } from "./transfer";

/** Корень ключей кэша раздела: после импорта перечитываются списки, группы и карточки */
const CREDENTIALS_QUERIES = ["credentials"] as const;

/** Открытые значения и пароль не держим в кэше мутаций после того, как компонент их отпустил */
const NO_CACHE = { gcTime: 0 } as const;

const IMPORT_OPTIONS = {
  ...NO_CACHE,
  invalidate: CREDENTIALS_QUERIES,
  success: (_: unknown, { created, updated }: ImportResult) =>
    `Импорт завершён: создано ${created}, обновлено ${updated}`,
} as const;

/** Выгружает все записи файлом, зашифрованным паролем на сервере */
export function useEncryptedExport() {
  return useSectionMutation(
    async (passphrase: string) => {
      downloadJson(encryptedExportFileName(), await credentialsApi.exportEncrypted(passphrase));
    },
    { ...NO_CACHE, success: "Записи выгружены в зашифрованный файл" },
  );
}

/** Выгружает все записи открытым JSON: только по явному выбору пользователя */
export function usePlainExport() {
  return useSectionMutation(
    async () => {
      const file = await credentialsApi.exportAll();
      downloadJson(exportFileName(), file);
      return file.items.length;
    },
    { ...NO_CACHE, success: (_, count) => `Выгружено записей: ${count}` },
  );
}

/** Читает выбранный файл и определяет формат; ошибку формата показывает уведомление */
export function useReadTransferFile() {
  return useSectionMutation((file: Blob) => readTransferFile(file), NO_CACHE);
}

/** Загружает открытый файл экспорта прежнего формата */
export function usePlainImport() {
  return useSectionMutation((file: SecretsFile) => credentialsApi.importFile(file), IMPORT_OPTIONS);
}

interface EncryptedImport {
  readonly file: EncryptedSecretsFile;
  readonly passphrase: string;
}

/** Загружает зашифрованный файл: сервер расшифровывает его паролем и импортирует записи */
export function useEncryptedImport() {
  return useSectionMutation(
    ({ file, passphrase }: EncryptedImport) => credentialsApi.importEncrypted(file, passphrase),
    IMPORT_OPTIONS,
  );
}
