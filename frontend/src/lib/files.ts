import { toast } from "sonner";

/** Файлы из буфера обмена: скриншот, скопированная картинка или файлы из проводника */
export function clipboardFiles(data: DataTransfer | null): File[] {
  if (!data) {
    return [];
  }
  const files = Array.from(data.files);
  if (files.length) {
    return files;
  }
  // Некоторые браузеры кладут скопированную картинку только в items
  return Array.from(data.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
}

/** Оставить только картинки; про остальные файлы сообщить, чтобы они не пропали молча */
export function imagesOnly(files: ReadonlyArray<File>, types?: ReadonlyArray<string>): File[] {
  const images = files.filter((file) =>
    types ? types.includes(file.type) : file.type.startsWith("image/"),
  );
  const skipped = files.length - images.length;
  if (skipped) {
    toast.error(`Не картинки, пропущено файлов: ${skipped}`);
  }
  return images;
}
