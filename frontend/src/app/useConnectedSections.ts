import { useServicesHealth } from "@/api/useServicesHealth";

import { SECTION_LIST, type Section } from "./sections";

/**
 * Раздел виден, если подключён хотя бы один его сервис: «Заметки и публикации» живут и с
 * одной из двух половин. Разделу без сервисов, как «Фото и видео», Gateway не нужен
 */
export function isSectionConnected(
  section: Section,
  isConnected: (service: string) => boolean,
): boolean {
  return section.services.length === 0 || section.services.some(isConnected);
}

/**
 * Разделы для меню и главной страницы без тех, чьи сервисы отключены на стенде.
 * Временно недоступный сервис раздел не прячет: у карточки появляется отметка «нет связи»
 */
export function useConnectedSections(): ReadonlyArray<Section> {
  const { isConnected } = useServicesHealth();
  return SECTION_LIST.filter((section) => isSectionConnected(section, isConnected));
}
