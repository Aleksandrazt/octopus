import { ChevronRight } from "lucide-react";

import { GATEWAY_SERVICE } from "@/api/gateway";
import { useServicesHealth, type Availability } from "@/api/useServicesHealth";
import { cn } from "@/lib/cn";

const DOT_COLORS = {
  checking: "bg-faint",
  online: "bg-emerald-400 shadow-[0_0_6px] shadow-emerald-400/70",
  offline: "bg-red-400 shadow-[0_0_6px] shadow-red-400/70",
} as const satisfies Record<Availability, string>;

const GATEWAY_LABELS = {
  checking: "Проверка Gateway…",
  online: "Gateway подключён",
  offline: "Gateway недоступен",
} as const satisfies Record<Availability, string>;

export function StatusDot({ availability }: { readonly availability: Availability }) {
  return <span className={cn("size-2 shrink-0 rounded-full", DOT_COLORS[availability])} />;
}

/** Состояние связи с Gateway внизу боковой панели; по нажатию — список сервисов */
export function GatewayStatus() {
  const { gateway, services, availabilityOf } = useServicesHealth();
  const names = Object.keys(services).filter((name) => name !== GATEWAY_SERVICE);
  return (
    <details className="group text-xs text-muted">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1.5 select-none hover:bg-raised hover:text-ink">
        <StatusDot availability={gateway} />
        <span className="flex-1">{GATEWAY_LABELS[gateway]}</span>
        {names.length > 0 ? (
          <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
        ) : null}
      </summary>
      <ul className="mt-1 flex flex-col gap-1 px-2 pb-1">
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
    </details>
  );
}
