import { http, HttpResponse } from "msw";

import { GATEWAY_SERVICE } from "@/api/gateway";
import { SERVICES } from "@/api/services";

import { apiUrl } from "./url";

/** В режиме mock все сервисы считаются доступными */
export const gatewayHandlers = [
  http.get(apiUrl("/check_all_services"), () =>
    HttpResponse.json(
      Object.fromEntries([GATEWAY_SERVICE, ...SERVICES].map((name) => [name, { status: "ok" }])),
    ),
  ),
];
