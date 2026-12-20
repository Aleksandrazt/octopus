import type { SharedImage } from "@/app/slotRegistry";

import { IMAGE_TYPES } from "./images";

/** Расширение файла по типу картинки, которую инструменты умеют открыть */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};
const FALLBACK_EXTENSION = "img";
/** Знаки, недопустимые в имени файла Windows, и переводы строк многострочной подписи */
const UNSAFE_NAME_CHARS = /[\\/:*?"<>|\r\n\t]+/g;
/** Подпись записи бывает длинной: имя файла берёт только её начало */
const MAX_NAME_LENGTH = 80;

/** Картинки, которые инструменты раздела умеют открыть: без SVG, GIF и других форматов */
export function editableImages(images: ReadonlyArray<SharedImage>): SharedImage[] {
  const types: ReadonlyArray<string> = IMAGE_TYPES;
  return images.filter((image) => types.includes(image.contentType));
}

/** Отбор картинок раздела: метка и строка поиска по подписи и записи */
export interface SharedImageFilter {
  readonly label?: string;
  readonly search?: string;
}

/** Метки картинок раздела: частые первыми, при равенстве по алфавиту */
export function imageLabels(images: ReadonlyArray<SharedImage>): string[] {
  const counts = new Map<string, number>();
  images.forEach(({ labels = [] }) =>
    new Set(labels).forEach((label) => counts.set(label, (counts.get(label) ?? 0) + 1)),
  );
  return [...counts]
    .sort(([left, leftCount], [right, rightCount]) =>
      rightCount === leftCount ? left.localeCompare(right, "ru") : rightCount - leftCount,
    )
    .map(([label]) => label);
}

/** Картинки с выбранной меткой, в подписи или записи которых есть строка поиска */
export function filterImages(
  images: ReadonlyArray<SharedImage>,
  { label, search }: SharedImageFilter,
): SharedImage[] {
  const needle = search?.trim().toLocaleLowerCase("ru") ?? "";
  return images.filter(
    (image) =>
      (!label || (image.labels ?? []).includes(label)) &&
      (!needle ||
        [image.caption, image.group ?? ""].some((text) =>
          text.toLocaleLowerCase("ru").includes(needle),
        )),
  );
}

/**
 * Имя файла для картинки из приложения: начало подписи без запрещённых знаков, а без
 * подписи — ключ источника. Расширение по типу всегда в конце: точка в самой подписи
 * не принимается за него при сохранении результата
 */
export function sharedImageName({ caption, sourceKey, contentType }: SharedImage): string {
  const cleaned = caption.replace(UNSAFE_NAME_CHARS, " ").replace(/\s+/g, " ").trim();
  const base =
    cleaned.slice(0, MAX_NAME_LENGTH).trim() || sourceKey.replace(UNSAFE_NAME_CHARS, "-");
  return `${base}.${EXTENSIONS[contentType] ?? FALLBACK_EXTENSION}`;
}

/** Скачать картинку другого раздела и отдать её инструменту как обычный файл */
export async function sharedImageFile(image: SharedImage, signal?: AbortSignal): Promise<File> {
  const name = sharedImageName(image);
  const response = await fetch(new URL(image.src, globalThis.location.origin), { signal });
  if (!response.ok) {
    throw new Error(`Не удалось загрузить «${name}»`);
  }
  const blob = await response.blob();
  return new File([blob], name, { type: image.contentType });
}

/** Итог загрузки выбранных картинок: что скачалось и что нет */
export interface SharedImageFiles {
  readonly files: File[];
  readonly failed: SharedImage[];
}

/** Скачать выбранные картинки; сбой одной не отменяет остальные */
export async function sharedImageFiles(
  images: ReadonlyArray<SharedImage>,
): Promise<SharedImageFiles> {
  const results = await Promise.allSettled(images.map((image) => sharedImageFile(image)));
  return results.reduce<SharedImageFiles>(
    (outcome, result, index) => {
      const image = images[index];
      if (result.status === "fulfilled") {
        outcome.files.push(result.value);
      } else if (image) {
        outcome.failed.push(image);
      }
      return outcome;
    },
    { files: [], failed: [] },
  );
}
