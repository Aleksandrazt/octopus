import { House, Unplug } from "lucide-react";
import { Link, Outlet } from "react-router";

import type { ServiceName } from "@/api/services";
import { useServicesHealth } from "@/api/useServicesHealth";
import { buttonClassName, StatePanel } from "@/components/ui";

import { RouteFallback } from "./RouteFallback";

interface RequireServicesProps {
  /** Сервисы, без которых страницы внутри не работают */
  readonly services: ReadonlyArray<ServiceName>;
}

/**
 * Страницы раздела, чей сервис отключён на стенде, не открываются и по прямой ссылке: в меню
 * такого раздела нет, а закладка ведёт на объяснение, а не на ошибки запросов. Пока Gateway
 * не ответил, видна заглушка загрузки: страница не успевает запросить отключённый сервис
 */
export function RequireServices({ services }: RequireServicesProps) {
  const { isChecking, isConnected } = useServicesHealth();
  if (isChecking) return <RouteFallback />;
  return services.every(isConnected) ? <Outlet /> : <DisabledSection />;
}

function DisabledSection() {
  return (
    <StatePanel
      icon={Unplug}
      title="Раздел не установлен"
      action={
        <Link to="/" className={buttonClassName({ variant: "primary" })}>
          <House className="size-4" />
          На главную
        </Link>
      }
    >
      <h1 className="sr-only">Раздел не установлен</h1>
      Сервис этого раздела отключён на стенде. Остальные разделы работают как обычно.
    </StatePanel>
  );
}
