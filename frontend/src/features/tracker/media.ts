import type { AudioTrack, SubtitleTrack, TitleKind, TrackedItem, TrackedMedia } from "./api";
import { CHAPTER_KINDS, EPISODIC_KINDS } from "./options";

/**
 * Что можно прикрепить: видео, аудио и книги. Совпадает с services/tracker/media_formats.py;
 * у MKV и FB2 браузеры не всегда знают MIME-тип, поэтому указаны и расширения
 */
export const MEDIA_ACCEPT = [
  "video/mp4",
  "video/quicktime",
  "video/webm",
  "video/x-matroska",
  "video/x-msvideo",
  "video/mp2t",
  ".mp4",
  ".m4v",
  ".mov",
  ".mkv",
  ".webm",
  ".avi",
  ".ts",
  "audio/mpeg",
  "audio/mp4",
  "audio/ogg",
  "audio/flac",
  "audio/wav",
  "audio/aac",
  ".mp3",
  ".m4a",
  ".m4b",
  ".ogg",
  ".opus",
  ".flac",
  ".wav",
  ".aac",
  ".pdf",
  ".epub",
  ".fb2",
  ".djvu",
  ".mobi",
  ".azw",
  ".azw3",
].join(",");

/** Документы, которые браузер показывает сам */
const VIEWABLE_DOCUMENTS = new Set(["application/pdf"]);

/** Коды ISO 639-2/B из видеофайлов, которых нет в BCP 47 */
const BIBLIOGRAPHIC_LANGUAGES: Readonly<Record<string, string>> = {
  fre: "fr",
  ger: "de",
  chi: "zh",
  cze: "cs",
  dut: "nl",
  gre: "el",
  per: "fa",
  rum: "ro",
  slo: "sk",
  arm: "hy",
  geo: "ka",
  ice: "is",
  mac: "mk",
  may: "ms",
  bur: "my",
  tib: "bo",
  wel: "cy",
  alb: "sq",
  baq: "eu",
};

const languageNames = new Intl.DisplayNames(["ru"], { type: "language", fallback: "none" });

/** Название языка дорожки по-русски: «русский», «японский»; неизвестный код как есть */
export function languageName(code: string | null): string | null {
  if (!code || code === "und") {
    return null;
  }
  const normalized = BIBLIOGRAPHIC_LANGUAGES[code.toLowerCase()] ?? code;
  try {
    return languageNames.of(normalized) ?? code;
  } catch {
    return code;
  }
}

const CHANNEL_LAYOUTS: Readonly<Record<number, string>> = {
  1: "моно",
  2: "стерео",
  6: "5.1",
  8: "7.1",
};

function joinParts(parts: ReadonlyArray<string | null | undefined>): string {
  return parts.filter(Boolean).join(" · ");
}

/** Подпись звуковой дорожки: язык, название, кодек и каналы */
export function audioLabel(track: AudioTrack, position: number): string {
  const channels = track.channels
    ? (CHANNEL_LAYOUTS[track.channels] ?? `${track.channels} кан.`)
    : null;
  const label = joinParts([
    languageName(track.language),
    track.title,
    track.codec?.toUpperCase(),
    channels,
  ]);
  return label || `Дорожка ${position + 1}`;
}

/** Подпись субтитров: язык, название и пометки */
export function subtitleLabel(track: SubtitleTrack, position: number): string {
  const label = joinParts([
    languageName(track.language),
    track.title,
    track.forced ? "только надписи" : null,
    track.text ? null : "картинками, браузер не покажет",
  ]);
  return label || `Субтитры ${position + 1}`;
}

/** Глава аудиокниги: «Том 2 · Глава 5 · фрагмент 3»; нулевая глава — предисловие */
function chapterLabel(media: TrackedMedia): string | null {
  if (media.episode === null) {
    return media.season === null ? null : `Том ${media.season}`;
  }
  return joinParts([
    media.season === null ? null : `Том ${media.season}`,
    media.episode ? `Глава ${media.episode}` : "Вступление",
    media.part === null ? null : `фрагмент ${media.part}`,
  ]);
}

/** Номер файла в списке: «S2 · E5», «Серия 3» или ничего у фильма */
function episodeLabel(media: TrackedMedia): string | null {
  if (isAudio(media)) {
    return chapterLabel(media);
  }
  if (media.episode === null) {
    return media.season === null ? null : `Сезон ${media.season}`;
  }
  return media.season === null ? `Серия ${media.episode}` : `S${media.season} · E${media.episode}`;
}

/** Название файла для людей: своё название, номер серии или имя файла */
export function mediaTitle(media: TrackedMedia): string {
  return joinParts([episodeLabel(media), media.title ?? media.fileName]);
}

export { formatSize } from "@/lib/size";

/** Ролик короче минуты показываем в секундах, иначе выходит «0 мин» */
const SECONDS_IN_MINUTE = 60;

export function formatDuration(seconds: number | null): string | null {
  if (seconds === null) {
    return null;
  }
  const total = Math.round(seconds);
  if (total < SECONDS_IN_MINUTE) {
    return `${total} с`;
  }
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours ? `${hours} ч ${minutes} мин` : `${minutes} мин`;
}

/** Видео можно смотреть: перепаковано или браузер играет его как есть */
export function isWatchable(media: TrackedMedia): boolean {
  return media.kind === "video" && media.playback === "ready";
}

/** Книгу можно читать прямо в трекере: PDF браузер показывает сам */
export function isReadable(media: TrackedMedia): boolean {
  return media.kind === "document" && VIEWABLE_DOCUMENTS.has(media.contentType);
}

/** Аудио браузер играет без подготовки */
export function isAudio(media: TrackedMedia): boolean {
  return media.kind === "audio";
}

/** Глагол кнопки, которая открывает файл */
export const OPEN_VERBS: Readonly<Record<TrackedMedia["kind"], string>> = {
  video: "Смотреть",
  audio: "Слушать",
  document: "Читать",
};

/** Закладка бывает только у аудиокниги: у бумажной книги прогресс в страницах */
export function canBookmark(item: TrackedItem, media: TrackedMedia): boolean {
  return item.kind === "audiobook" && isAudio(media) && media.episode !== null;
}

/** Прослушанные файлы: всё до закладки включительно */
export function heardIds(item: TrackedItem): ReadonlySet<string> {
  const files = item.media.filter(isAudio);
  const last = files.findIndex((media) => media.id === item.lastListenedId);
  return new Set(files.slice(0, last + 1).map((media) => media.id));
}

/**
 * Дослушанный файл двигает закладку сам, только если он дальше неё: переслушанная ранняя
 * глава и уже завершённая книга не должны сбивать место. Назад закладку ставят кнопкой
 */
export function advancesBookmark(item: TrackedItem, media: TrackedMedia): boolean {
  if (!canBookmark(item, media) || item.status === "completed") {
    return false;
  }
  const files = item.media.filter(isAudio);
  const next = files.findIndex((file) => file.id === item.nextListenId);
  return next >= 0 && files.indexOf(media) >= next;
}

/** Порядок имён файлов, в котором «2» идёт раньше «10» */
export function byFileName(a: File, b: File): number {
  return a.name.localeCompare(b.name, "ru", { numeric: true });
}

/** Есть что открыть во встроенном проигрывателе или читалке */
export function isOpenable(media: TrackedMedia): boolean {
  return isWatchable(media) || isAudio(media) || isReadable(media);
}

/** Номера серий показываются у сериалов и у фильмов, к которым прикреплено несколько видео */
export function showsNumbers(kind: TitleKind, media: ReadonlyArray<TrackedMedia>): boolean {
  return EPISODIC_KINDS.has(kind) || media.filter((file) => file.kind === "video").length > 1;
}

/**
 * С чего начать просмотр: у аудиокниги — файл после закладки, у сериала — серия после
 * отмеченного прогресса, иначе первый файл, который можно открыть. Саундтрек фильма или
 * сериала открывается, только если кроме него ничего нет
 */
export function startMedia(item: TrackedItem): TrackedMedia | undefined {
  const files = item.media.filter(isOpenable);
  const main = CHAPTER_KINDS.has(item.kind) ? files : files.filter((media) => !isAudio(media));
  const openable = main.length ? main : files;
  const unheard = openable.find((media) => media.id === item.nextListenId);
  if (unheard) {
    return unheard;
  }
  if (EPISODIC_KINDS.has(item.kind) && item.progress !== null) {
    const next = openable.find(
      (media) =>
        (item.season === null || media.season === null || media.season === item.season) &&
        media.episode !== null &&
        media.episode > (item.progress ?? 0),
    );
    if (next) {
      return next;
    }
  }
  return openable[0];
}
