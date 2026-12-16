/** Форматы сохранения фото */
export const EXPORT_FORMATS = [
  { value: "image/jpeg", label: "JPEG", extension: "jpg" },
  { value: "image/png", label: "PNG", extension: "png" },
  { value: "image/webp", label: "WebP", extension: "webp" },
] as const;

export type ExportFormat = (typeof EXPORT_FORMATS)[number]["value"];

/** Качество сжатия JPEG и WebP: на глаз неотличимо от исходника и в разы легче PNG */
export const EXPORT_QUALITY = 0.92;

export function extensionOf(format: ExportFormat): string {
  return EXPORT_FORMATS.find((option) => option.value === format)?.extension ?? "jpg";
}

/** Имя файла правки: «Отпуск.jpg» → «Отпуск — обработано.jpg» */
export function editedName(
  original: string | null,
  format: ExportFormat,
  fallback: string,
): string {
  const base = original?.replace(/\.[^.]+$/, "").trim();
  return `${base ? `${base} — обработано` : fallback}.${extensionOf(format)}`;
}
