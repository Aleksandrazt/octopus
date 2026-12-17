/** Сохранить Blob в файл через временную ссылку */
function downloadBlob(fileName: string, blob: Blob): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(href);
}

/** Сохранить данные в JSON-файл */
export function downloadJson(fileName: string, data: unknown): void {
  downloadBlob(fileName, new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
}

/** Сохранить текст в файл, например выгрузку в Markdown */
export function downloadText(fileName: string, text: string, type = "text/markdown"): void {
  downloadBlob(fileName, new Blob([text], { type: `${type};charset=utf-8` }));
}
