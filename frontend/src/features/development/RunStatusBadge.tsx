import { cn } from "@/lib/cn";

import { RUN_STATUS_VIEWS } from "./runOptions";
import type { RunStatus } from "./runsApi";

/** Цветная метка состояния запуска */
export function RunStatusBadge({ status }: { readonly status: RunStatus }) {
  const view = RUN_STATUS_VIEWS[status];
  return <span className={cn("rounded px-1.5 py-0.5 text-xs", view.tone)}>{view.label}</span>;
}
