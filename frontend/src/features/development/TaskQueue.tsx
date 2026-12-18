import { CirclePause, CirclePlay, ListEnd, type LucideIcon } from "lucide-react";

import { Chip, type Tone } from "@/components/ui";
import { cn } from "@/lib/cn";

import { TASK_QUEUES, type TaskQueue } from "./api";
import { useSetTaskMark } from "./hooks";

interface QueueLook {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly className: string;
  /** Цвет выбранной таблетки в выборе очереди */
  readonly tone: Tone;
}

/** Подписи и цвета своей очереди задач */
const QUEUE_LOOKS: Readonly<Record<TaskQueue, QueueLook>> = {
  now: { label: "Делаю сейчас", icon: CirclePlay, className: "text-success", tone: "success" },
  next: { label: "Дальше", icon: ListEnd, className: "text-info", tone: "info" },
  paused: { label: "На паузе", icon: CirclePause, className: "text-warning", tone: "warning" },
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
 * Отметка хранится только в Octopus и в Битрикс24 не отправляется
 */
export function QueuePicker({ taskId, queue }: QueuePickerProps) {
  const setMark = useSetTaskMark();
  return (
    <div
      role="group"
      aria-label="Моя очередь"
      title="Видно только в Octopus, в Битрикс24 не уходит"
      className="flex flex-wrap gap-1.5"
    >
      {TASK_QUEUES.map((value) => {
        const { label, icon: Icon, tone } = QUEUE_LOOKS[value];
        const active = queue === value;
        return (
          <Chip
            key={value}
            pressed={active}
            tone={tone}
            className="gap-1.5"
            // Следующая отметка ждёт ответа на предыдущую: запросы не обгоняют друг друга
            busy={setMark.isPending}
            onClick={() => setMark.mutate({ taskId, queue: active ? null : value })}
          >
            <Icon className="size-3.5" />
            {label}
          </Chip>
        );
      })}
    </div>
  );
}
