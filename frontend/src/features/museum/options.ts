import type { SharedPicture } from "@/app/slotRegistry";

import { imageSrc, type Work, type WorkKind } from "./api";

/** Форматы изображений, которые принимает Museum; совпадают с services/common/files.py */
export const IMAGE_TYPES: ReadonlyArray<string> = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
];

/** Названия видов работ: в форме и в навигации коллекции */
export const KIND_LABELS: Readonly<Record<WorkKind, string>> = {
  painting: "Картина",
  photo: "Фотография",
  drawing: "Рисунок",
  sculpture: "Скульптура",
  other: "Другое",
};

const ROMAN: ReadonlyArray<readonly [number, string]> = [
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

/** Римская запись числа до 89, как пишут века: 19 → XIX */
export function toRoman(value: number): string {
  let rest = value;
  return ROMAN.reduce((result, [step, letters]) => {
    const times = Math.floor(rest / step);
    rest -= times * step;
    return result + letters.repeat(times);
  }, "");
}

/** Подпись века: «XIX век», для отрицательных — «V век до н. э.» */
export function centuryLabel(century: number): string {
  const label = `${toRoman(Math.abs(century))} век`;
  return century < 0 ? `${label} до н. э.` : label;
}

/** Строка «автор, год» под названием работы; пустые части пропускаются */
export function workByline(work: Pick<Work, "author" | "era">): string {
  return [work.author, work.era].filter(Boolean).join(", ");
}

/**
 * Работа для других разделов: изображения с адресами и подпись «название, автор».
 * Ключ источника не даёт повторному переносу той же работы дублировать изображения
 */
export function sharedPicture(work: Work): SharedPicture {
  return {
    title: work.title,
    caption: [work.title, workByline(work)].filter(Boolean).join(", "),
    images: work.images.map((image) => ({
      id: image.id,
      src: imageSrc(image.id),
      contentType: image.contentType,
      caption: image.caption ?? "",
      sourceKey: `museum:${image.id}`,
    })),
  };
}

/** Обложка работы — изображение с наименьшим местом */
export function coverOf(work: Pick<Work, "images">): string | null {
  return work.images[0]?.id ?? null;
}

/** Дата «где увидела» коротко: 2 мая 2025 */
export function formatSeenOn(isoDate: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${isoDate}T00:00:00`));
}

/** «работа», «работы», «работ» по числу */
export function worksWord(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) {
    return "работ";
  }
  if (last === 1) {
    return "работа";
  }
  return last >= 2 && last <= 4 ? "работы" : "работ";
}
