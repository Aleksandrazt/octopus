import { useQuery } from "@tanstack/react-query";

import { DISABLED_STATUS, GATEWAY_SERVICE, gatewayApi } from "./gateway";
import type { ServiceName } from "./services";

const POLL_INTERVAL_MS = 30_000;

export type Availability = "checking" | "online" | "offline";

/** Доступность Gateway и сервисов за ним с периодическим опросом */
export function useServicesHealth() {
  const query = useQuery({
    queryKey: ["gateway", "health"],
    queryFn: ({ signal }) => gatewayApi.servicesHealth(signal),
    refetchInterval: POLL_INTERVAL_MS,
    retry: false,
  });

  const availabilityOf = (service: string): Availability => {
    if (query.isPending) {
      return "checking";
    }
    return query.data?.[service]?.status === "ok" ? "online" : "offline";
  };

  /** Набор сервисов доступен, только если доступен каждый из них */
  const availabilityOfAll = (services: ReadonlyArray<string>): Availability => {
    const states = services.map(availabilityOf);
    if (states.includes("checking")) {
      return "checking";
    }
    return states.every((state) => state === "online") ? "online" : "offline";
  };

  /**
   * Подключён ли сервис к Gateway. Сервис без адреса Gateway отмечает статусом disabled;
   * сервиса нет в ответе — он тоже отключён (так отвечал Gateway до этой отметки). Пока
   * ответа нет или Gateway недоступен, считаем сервис подключённым: «нет связи» ещё не
   * значит «отключён»
   */
  const isConnected = (service: string): boolean =>
    !query.isSuccess ||
    (Object.hasOwn(query.data, service) && query.data[service]?.status !== DISABLED_STATUS);

  return {
    /**
     * Первый ответ Gateway ещё не пришёл. Пока так, всё, что обращается к другому сервису,
     * не показывается: отключённый сервис иначе получил бы запросы и ответил бы 503
     */
    isChecking: query.isPending,
    gateway: availabilityOf(GATEWAY_SERVICE),
    isConnected,
    availabilityOf,
    availabilityOfAll,
    services: query.data ?? {},
  };
}

/**
 * Можно ли писать в сервис: только когда Gateway подтвердил, что сервис отвечает. Пока
 * доступность проверяется, действие не показывается и запросов в сервис не делает; если
 * сервис не отвечает или отключён, действие прячется
 */
export function useServiceWritable(service: ServiceName): boolean {
  return useServicesHealth().availabilityOf(service) === "online";
}
