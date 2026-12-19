import { useQuery } from "@tanstack/react-query";

import { GATEWAY_SERVICE, gatewayApi } from "./gateway";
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
   * Подключён ли сервис к Gateway. Gateway перечисляет только сервисы с адресом, поэтому
   * сервиса нет в ответе — он отключён на стенде. Пока ответа нет или Gateway недоступен,
   * считаем сервис подключённым: «нет связи» ещё не значит «отключён»
   */
  const isConnected = (service: string): boolean =>
    !query.isSuccess || Object.hasOwn(query.data, service);

  return {
    gateway: availabilityOf(GATEWAY_SERVICE),
    isConnected,
    availabilityOf,
    availabilityOfAll,
    services: query.data ?? {},
  };
}

/**
 * Можно ли писать в сервис: пока доступность проверяется, считаем, что можно, чтобы кнопки
 * не мигали; если сервис не отвечает, действие прячется
 */
export function useServiceWritable(service: ServiceName): boolean {
  return useServicesHealth().availabilityOf(service) !== "offline";
}
