import { z } from "zod";

import { HttpClient } from "./http";

/**
 * Адрес Gateway для браузера. По умолчанию /api: в разработке его проксирует Vite
 * (см. vite.config.ts), в сборке — веб-сервер перед приложением.
 * Абсолютный адрес задаётся через VITE_API_BASE_URL, если Gateway отдаёт CORS-заголовки.
 */
export const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? "/api";

/** Единая точка входа во все API: клиенты разделов получают её через конструктор */
export const gateway = new HttpClient(API_BASE_URL);

/** Имена в ответе /check_all_services: сам Gateway и сервисы из Service в services/common */
export const GATEWAY_SERVICE = "gateway";

/** disabled — сервис отключён на стенде: адрес не задан, Gateway его не вызывает */
export const DISABLED_STATUS = "disabled";

const serviceStatusSchema = z.object({
  status: z.enum(["ok", "error", DISABLED_STATUS]),
  error: z.union([z.string(), z.number()]).nullish(),
});

const servicesHealthSchema = z.record(z.string(), serviceStatusSchema);

type ServicesHealth = z.output<typeof servicesHealthSchema>;

/** Служебные маршруты Gateway */
class GatewayApi {
  constructor(private readonly client: HttpClient) {}

  /** Состояние Gateway и всех сервисов за ним; Gateway опрашивает их параллельно */
  servicesHealth(signal?: AbortSignal): Promise<ServicesHealth> {
    return this.client.get("/check_all_services", servicesHealthSchema, { signal });
  }
}

export const gatewayApi = new GatewayApi(gateway);
