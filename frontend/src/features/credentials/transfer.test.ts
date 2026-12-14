import { describe, expect, it } from "vitest";

import { exportFileName, ImportFileError, readSecretsFile } from "./transfer";

const blob = (text: string) => new Blob([text], { type: "application/json" });

describe("файл экспорта", () => {
  it("называет файл датой выгрузки", () => {
    expect(exportFileName(new Date(2026, 11, 14))).toBe("credentials-2026-12-14.json");
  });

  it("читает файл экспорта", async () => {
    const file = { format: "conductor.credentials", version: 1, items: [] };

    await expect(readSecretsFile(blob(JSON.stringify(file)))).resolves.toEqual(file);
  });

  it("отклоняет не JSON", async () => {
    await expect(readSecretsFile(blob("{oops"))).rejects.toThrow(
      new ImportFileError("Файл не похож на JSON"),
    );
  });

  it("отклоняет чужой формат", async () => {
    await expect(readSecretsFile(blob('{"items": []}'))).rejects.toThrow(
      "Это не файл экспорта учётных данных Conductor",
    );
  });
});
