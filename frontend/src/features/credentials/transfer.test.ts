import { describe, expect, it } from "vitest";

import {
  encryptedExportFileName,
  exportFileName,
  ImportFileError,
  readSecretsFile,
  readTransferFile,
} from "./transfer";

const blob = (text: string) => new Blob([text], { type: "application/json" });

describe("файл экспорта", () => {
  it("называет файл датой выгрузки", () => {
    expect(exportFileName(new Date(2026, 11, 14))).toBe("credentials-2026-12-14.json");
  });

  it("читает файл экспорта", async () => {
    const file = { format: "octopus.credentials", version: 1, items: [] };

    await expect(readSecretsFile(blob(JSON.stringify(file)))).resolves.toEqual(file);
  });

  it("отклоняет не JSON", async () => {
    await expect(readSecretsFile(blob("{oops"))).rejects.toThrow(
      new ImportFileError("Файл не похож на JSON"),
    );
  });

  it("отклоняет чужой формат", async () => {
    await expect(readSecretsFile(blob('{"items": []}'))).rejects.toThrow(
      "Это не файл экспорта учётных данных Octopus",
    );
  });

  it("называет зашифрованный файл отдельно", () => {
    expect(encryptedExportFileName(new Date(2026, 11, 14))).toBe(
      "credentials-2026-12-14.encrypted.json",
    );
  });

  it("различает открытый и зашифрованный файл", async () => {
    const plain = { format: "octopus.credentials", version: 1, items: [] };
    const sealed = { format: "octopus.credentials.encrypted", version: 1, data: "QUJD" };

    await expect(readTransferFile(blob(JSON.stringify(plain)))).resolves.toEqual({
      encrypted: false,
      file: plain,
    });
    await expect(readTransferFile(blob(JSON.stringify(sealed)))).resolves.toEqual({
      encrypted: true,
      file: sealed,
    });
    await expect(readTransferFile(blob('{"data": ""}'))).rejects.toThrow(
      "Это не файл экспорта учётных данных Octopus",
    );
  });
});
