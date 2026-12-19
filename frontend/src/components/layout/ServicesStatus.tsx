import { Server } from "lucide-react";
import { Popover } from "radix-ui";

import { GATEWAY_SERVICE } from "@/api/gateway";
import { useServicesHealth, type Availability } from "@/api/useServicesHealth";
import { iconButtonClassName, POPOVER_CLASS, POPOVER_TRIGGER_CLASS } from "@/components/ui";
import { cn } from "@/lib/cn";

const DOT_COLORS = {
  checking: "bg-faint",
  online: "bg-success",
  offline: "bg-danger",
} as const satisfies Record<Availability, string>;

const GATEWAY_LABELS = {
  checking: "Проверка Gateway…",
  online: "Gateway подключён",
  offline: "Gateway недоступен",
} as const satisfies Record<Availability, string>;

/** Сводка для значка кнопки: всё работает, не отвечает сервис или сам Gateway */
type Health = "checking" | "healthy" | "degraded" | "down";

/** Точка на значке появляется только при сбое: исправная связь не требует внимания */
const ALERT_DOTS = {
  checking: null,
  healthy: null,
  degraded: "bg-warning",
  down: "bg-danger",
} as const satisfies Record<Health, string | null>;

function StatusDot({ availability }: { readonly availability: Availability }) {
  return <span className={cn("size-2 shrink-0 rounded-full", DOT_COLORS[availability])} />;
}

function summarize(gateway: Availability, services: ReadonlyArray<Availability>): Health {
  if (gateway === "checking") {
    return "checking";
  }
  if (gateway === "offline") {
    return "down";
  }
  return services.includes("offline") ? "degraded" : "healthy";
}

/** Кнопка внизу боковой панели: по нажатию — доступность Gateway и сервисов за ним */
export function ServicesStatus() {
  const { gateway, services, availabilityOf, isConnected } = useServicesHealth();
  // Отключённые на стенде сервисы не сбой: в сводке их нет
  const names = Object.keys(services).filter(
    (name) => name !== GATEWAY_SERVICE && isConnected(name),
  );
  const alert = ALERT_DOTS[summarize(gateway, names.map(availabilityOf))];
  return (
    <Popover.Root>
      <Popover.Trigger
        aria-label={`Сервисы: ${GATEWAY_LABELS[gateway]}`}
        title="Состояние сервисов"
        className={cn(iconButtonClassName({ size: "md" }), POPOVER_TRIGGER_CLASS, "relative")}
      >
        <Server className="size-4" />
        {alert ? (
          <span
            data-testid="services-alert"
            className={cn("absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar", alert)}
          />
        ) : null}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="start"
          sideOffset={8}
          className={cn(POPOVER_CLASS, "w-56 text-xs")}
          aria-label="Состояние сервисов"
        >
          <p className="flex items-center gap-2 px-2 pt-1 pb-1.5 font-medium text-ink">
            <StatusDot availability={gateway} />
            {GATEWAY_LABELS[gateway]}
          </p>
          {names.length > 0 ? (
            <ul className="flex flex-col gap-1 border-t border-line px-2 pt-2 pb-1 text-muted">
              {names.map((name) => (
                <li
                  key={name}
                  className="flex items-center gap-2"
                  title={String(services[name]?.error ?? "")}
                >
                  <StatusDot availability={availabilityOf(name)} />
                  <span className="truncate">{name}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
