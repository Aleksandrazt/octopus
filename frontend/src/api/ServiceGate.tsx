import type { ReactNode } from "react";

import type { ServiceName } from "./services";
import { useServiceWritable } from "./useServicesHealth";

interface ServiceGateProps {
  /** Сервис, в который пишет действие внутри */
  readonly service: ServiceName;
  readonly children: ReactNode;
}

/** Показывает действие, которое пишет в другой сервис, только пока тот доступен */
export function ServiceGate({ service, children }: ServiceGateProps) {
  return useServiceWritable(service) ? children : null;
}
