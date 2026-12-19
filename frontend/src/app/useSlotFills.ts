import { useServicesHealth } from "@/api/useServicesHealth";

import { slotEntries, type SlotName } from "./slotRegistry";

/**
 * Гости слота (компонент и постоянный ключ) без тех, чей сервис отключён на стенде. Пока
 * первый ответ Gateway не пришёл, гостей со своим сервисом нет: так они не делают запросов
 * в сервис, который может оказаться отключённым. Пустой список — повод хозяину спрятать
 * место под слот, например вкладку
 */
export function useSlotFills<N extends SlotName>(name: N) {
  const { isChecking, isConnected } = useServicesHealth();
  return slotEntries(name, (service) => !isChecking && isConnected(service));
}
