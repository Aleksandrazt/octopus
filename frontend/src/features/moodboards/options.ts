/** Ограничения совпадают с services/moodboards/models/board.py */
export const BOARD_TITLE_MAX = 300;
export const BOARD_NOTES_MAX = 20_000;
export const FOLDER_TITLE_MAX = 200;
export const FOLDER_DESCRIPTION_MAX = 5000;

/** Типы картинок, которые принимает сервис */
export const IMAGE_TYPE_LIST = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export const IMAGE_TYPES = IMAGE_TYPE_LIST.join(",");

/** Адрес папки мудбордов; мудборды без папки лежат на главной */
export function folderPath(folderId: string | null): string {
  return folderId ? `/moodboards/${folderId}` : "/moodboards";
}

/** «мудборд», «мудборда», «мудбордов» по числу */
export function boardsWord(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo >= 11 && lastTwo <= 14) {
    return "мудбордов";
  }
  if (last === 1) {
    return "мудборд";
  }
  return last >= 2 && last <= 4 ? "мудборда" : "мудбордов";
}

/** Название мудборда по имени файла: без расширения и подчёркиваний */
export function titleFromFile(name: string): string {
  const title = name
    .replace(/\.[^.]+$/, "")
    .replace(/_+/g, " ")
    .trim();
  return (title || "Мудборд").slice(0, BOARD_TITLE_MAX);
}
