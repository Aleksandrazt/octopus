import { API_BASE_URL } from "@/api/gateway";

/** Адрес обработчика MSW с тем же префиксом, что у настоящих запросов к Gateway */
export function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}
