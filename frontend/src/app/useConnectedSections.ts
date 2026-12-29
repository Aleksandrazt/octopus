import { GATEWAY_SERVICE } from "@/api/gateway";
import { useServicesHealth } from "@/api/useServicesHealth";

import { SECTION_LIST, type Section } from "./sections";

/**
 * Раздел виден, если подключён хотя бы один его сервис: «Заметки и публикации» живут и с
 * одной из двух половин. Разделу без сервисов, как «Фото и видео», Gateway не нужен, а
 * раздел, часть которого ведёт сам Gateway, есть всегда. Раздел, открытый вкладкой другого,
 * виден, только когда тот отключён
 */
export function isSectionConnected(
  section: Section,
  isConnected: (service: string) => boolean,
): boolean {
  if (section.tabOf && isConnected(section.tabOf)) {
    return false;
  }
  return (
    section.usesGateway === true ||
    section.services.length === 0 ||
    section.services.some(isConnected)
  );
}

/**
 * Что проверять для отметки «нет связи»: подключённые сервисы раздела и сам Gateway, если
 * часть раздела ведёт он. Отключённая половина раздела не делает его «без связи»
 */
export function sectionHealthServices(
  section: Section,
  isConnected: (service: string) => boolean,
): ReadonlyArray<string> {
  const connected = section.services.filter(isConnected);
  return section.usesGateway ? [GATEWAY_SERVICE, ...connected] : connected;
}

/**
 * Разделы для меню и главной страницы без тех, чьи сервисы отключены на стенде.
 * Временно недоступный сервис раздел не прячет: у карточки появляется отметка «нет связи»
 */
export function useConnectedSections(): ReadonlyArray<Section> {
  const { isConnected } = useServicesHealth();
  return SECTION_LIST.filter((section) => isSectionConnected(section, isConnected));
}
