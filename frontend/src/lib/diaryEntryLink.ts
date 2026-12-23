/** Параметры адреса дня: какую запись показать и на каком её фото открыть карусель */
export const ENTRY_PARAM = "entry";
export const PHOTO_PARAM = "photo";

/** Адрес записи внутри её дня: страница прокрутится к записи, а карусель откроет фото */
export function entryLink(entry: { readonly id: string; readonly date: string }, photoId?: string) {
  const params = new URLSearchParams({ [ENTRY_PARAM]: entry.id });
  if (photoId) {
    params.set(PHOTO_PARAM, photoId);
  }
  return `/diary/day/${entry.date}?${params.toString()}`;
}
