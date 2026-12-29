import { Navigate, Outlet, useLocation } from "react-router";

import type { ServiceName } from "@/api/services";
import { useServicesHealth } from "@/api/useServicesHealth";

interface MovedToTabProps {
  /** Сервис раздела, в котором страницы открыты вкладкой */
  readonly service: ServiceName;
  /** Адрес этого раздела: прежний путь добавляется к нему целиком */
  readonly base: string;
}

/** Прежние адреса раздела ведут на его вкладку, а без раздела-хозяина открываются сами */
export function MovedToTab({ service, base }: MovedToTabProps) {
  const { isConnected } = useServicesHealth();
  const { pathname, search } = useLocation();
  return isConnected(service) ? (
    <Navigate replace to={`${base}${pathname}${search}`} />
  ) : (
    <Outlet />
  );
}
