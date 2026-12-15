/**
 * Правила вложений дневника: какие файлы принимаются и сколько они могут весить.
 * Совпадают с media_rules в services/diary/service.py и лимитами по умолчанию в config.py
 */

const MB = 1024 * 1024;

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"] as const;
export const ACCEPTED_MEDIA_TYPES = [...IMAGE_TYPES, ...VIDEO_TYPES].join(",");

export const MAX_PHOTO_BYTES = 20 * MB;
export const MAX_VIDEO_BYTES = 500 * MB;

export const UNSUPPORTED_MEDIA =
  "Подходят фото JPEG, PNG, GIF, WebP и видео MP4, MOV, WebM. Фото iPhone в HEIC сначала " +
  "сохрани как JPEG или включи «Наиболее совместимый» в Настройки → Камера → Форматы";

export type MediaKind = "photo" | "video";

const LIMITS: Readonly<Record<string, number>> = {
  ...Object.fromEntries(IMAGE_TYPES.map((type) => [type, MAX_PHOTO_BYTES])),
  ...Object.fromEntries(VIDEO_TYPES.map((type) => [type, MAX_VIDEO_BYTES])),
};

/** Файлы, которые можно загрузить, и понятные причины отказа для остальных */
export interface MediaSelection {
  readonly accepted: File[];
  readonly problems: string[];
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / MB)} МБ`;
}

/** Разделить выбранные файлы на подходящие и отклонённые до отправки на сервер */
export function selectMedia(files: Iterable<File>): MediaSelection {
  const accepted: File[] = [];
  const unsupported: File[] = [];
  const tooLarge: string[] = [];
  for (const file of files) {
    const limit = LIMITS[file.type];
    if (limit === undefined) {
      unsupported.push(file);
    } else if (file.size > limit) {
      tooLarge.push(`«${file.name}» больше ${megabytes(limit)}`);
    } else {
      accepted.push(file);
    }
  }
  const problems = [
    ...(unsupported.length ? [`${unsupported.length} не загружено. ${UNSUPPORTED_MEDIA}`] : []),
    ...tooLarge,
  ];
  return { accepted, problems };
}

/** Подпись количества загруженных файлов: «2 фото и 1 видео» */
export function describeUploaded(kinds: ReadonlyArray<MediaKind>): string {
  const photos = kinds.filter((kind) => kind === "photo").length;
  const videos = kinds.length - photos;
  return [photos ? `${photos} фото` : "", videos ? `${videos} видео` : ""]
    .filter(Boolean)
    .join(" и ");
}

export function kindOf(contentType: string): MediaKind {
  return contentType.startsWith("video/") ? "video" : "photo";
}
