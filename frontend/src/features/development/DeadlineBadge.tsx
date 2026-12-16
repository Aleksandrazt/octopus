import { Clock } from "lucide-react";

import { cn } from "@/lib/cn";

import { type DeadlineState, deadlineState, formatDeadline } from "./tasks";

const TONES = {
  overdue: "bg-red-500/15 text-red-300",
  today: "bg-amber-500/15 text-amber-200",
  soon: "bg-yellow-500/10 text-yellow-100/80",
  later: "text-muted",
  none: "",
} as const satisfies Record<DeadlineState, string>;

const TITLES = {
  overdue: "Срок прошёл",
  today: "Срок сегодня",
  soon: "Срок в ближайшие дни",
  later: "Срок",
  none: "",
} as const satisfies Record<DeadlineState, string>;

/** Срок задачи с цветом по близости; без срока ничего не показывает */
export function DeadlineBadge({
  deadline,
  now,
}: {
  readonly deadline: Date | null;
  readonly now: Date;
}) {
  const state = deadlineState(deadline, now);
  if (!deadline) return null;
  return (
    <span
      title={TITLES[state]}
      className={cn("inline-flex items-center gap-1 rounded px-1.5 py-0.5", TONES[state])}
    >
      <Clock className="size-3" />
      {formatDeadline(deadline, now)}
    </span>
  );
}
