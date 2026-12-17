import { CirclePause, CirclePlay, ListEnd, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/cn";

import { TASK_QUEUES, type TaskQueue } from "./api";
import { useSetTaskMark } from "./hooks";

interface QueueLook {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly className: string;
}

/** Подписи и цвета своей очереди задач */
const QUEUE_LOOKS: Readonly<Record<TaskQueue, QueueLook>> = {
  now: { label: "Делаю сейчас", icon: CirclePlay, className: "text-emerald-300" },
  next: { label: "Дальше", icon: ListEnd, className: "text-sky-300" },
  paused: { label: "На паузе", icon: CirclePause, className: "text-amber-300" },
};

/** Значок очереди в строке списка */
export function QueueBadge({ queue }: { readonly queue: TaskQueue }) {
  const { label, icon: Icon, className } = QUEUE_LOOKS[queue];
  return (
    <span className={cn("inline-flex items-center gap-1", className)}>
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

interface QueuePickerProps {
  readonly taskId: number;
  readonly queue: TaskQueue | null;
}

/**
 * Своя очередь задачи: повторное нажатие на выбранную снимает отметку.
 * Отметка хранится только в Conductor и в Битрикс24 не отправляется
 */
export function QueuePicker({ taskId, queue }: QueuePickerProps) {
  const setMark = useSetTaskMark();
  return (
    <div
      role="group"
      aria-label="Моя очередь"
      title="Видно только в Conductor, в Битрикс24 не уходит"
      className="flex flex-wrap gap-1.5"
    >
      {TASK_QUEUES.map((value) => {
        const { label, icon: Icon, className } = QUEUE_LOOKS[value];
        const active = queue === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            // Следующая отметка ждёт ответа на предыдущую: запросы не обгоняют друг друга
            disabled={setMark.isPending}
            onClick={() => setMark.mutate({ taskId, queue: active ? null : value })}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs transition-colors disabled:cursor-wait disabled:opacity-60",
              active ? "border-current bg-raised" : "border-line text-muted hover:text-ink",
              active && className,
            )}
          >
            <Icon className="size-3.5" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
