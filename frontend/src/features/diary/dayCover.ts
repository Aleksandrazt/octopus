import type { Entry, Photo, Template } from "./api";

/** Фото дня, из которых выбирают обложку, и то, что календарь показывает сейчас */
export interface DayCoverChoice {
  readonly pictures: ReadonlyArray<Photo>;
  readonly currentId: string | undefined;
}

/** Порядок записей дня, в котором их перебирает календарь: по времени создания */
function byCreation(left: Entry, right: Entry): number {
  return left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id);
}

/**
 * Обложка дня как в services/diary: выбранное фото любой записи, иначе первое фото дня.
 * Видео обложкой не бывает, а фото записей типов, скрытых из воспоминаний (замеры),
 * сами обложкой не становятся, хотя выбрать их можно
 */
export function dayCoverChoice(
  entries: ReadonlyArray<Entry>,
  templates: ReadonlyArray<Template>,
): DayCoverChoice {
  const hidden = new Set(templates.filter((t) => !t.showInMemories).map(({ id }) => id));
  const ordered = [...entries].sort(byCreation);
  const pictures = ordered.flatMap((entry) =>
    entry.photos.filter((photo) => photo.kind === "photo"),
  );
  const fallback = ordered
    .filter((entry) => entry.templateId === null || !hidden.has(entry.templateId))
    .flatMap((entry) => entry.photos)
    .find((photo) => photo.kind === "photo");
  const current = pictures.find((photo) => photo.dayCover) ?? fallback;
  return { pictures, currentId: current?.id };
}
