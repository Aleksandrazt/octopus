const SIZE_UNITS = ["Б", "КБ", "МБ", "ГБ", "ТБ"];

/** Размер файла для людей: «512 Б», «3.4 МБ», «12 ГБ» */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < SIZE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${SIZE_UNITS[unit]}`;
}
