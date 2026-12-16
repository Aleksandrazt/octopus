/** Столько файлов принимает один альбом Telegram; больше картинок выкладывают несколькими альбомами */
export const TELEGRAM_ALBUM_SIZE = 10;

/** Подсказка о числе картинок и альбомов Telegram, на которые делится пост */
export function albumHint(count: number): string {
  const albums = Math.ceil(count / TELEGRAM_ALBUM_SIZE);
  return albums > 1
    ? `Картинок: ${count} · в Telegram получится альбомов: ${albums} по ${TELEGRAM_ALBUM_SIZE} фото`
    : `Картинок: ${count} · в один альбом Telegram помещается ${TELEGRAM_ALBUM_SIZE} фото`;
}
