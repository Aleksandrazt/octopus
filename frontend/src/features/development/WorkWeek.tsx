import { CloudOff } from "lucide-react";

import { Button, Chip, InlineNotice, StatePanel } from "@/components/ui";
import { parseIsoDate } from "@/lib/dates";
import { useStoredFlag } from "@/lib/useStoredFlag";

import type { TaskPlan } from "./api";
import { BitrixSetupHint } from "./BitrixSetupHint";
import { useTaskDays, useTaskPlan } from "./hooks";
import { BITRIX_SETUP_TITLE, BitrixSetupIcon, isBitrixNotConfigured } from "./problems";
import { WeekColumns } from "./WeekColumns";
import { otherAssignee, weekBoard } from "./weekBoard";

interface WorkWeekProps {
  /** День, неделя которого показывается, YYYY-MM-DD */
  readonly day: string;
}

/** Рабочий план недели из задач Битрикс24: вкладка «План» и вид «Рабочий» в «Плане дня» */
export function WorkWeek({ day }: WorkWeekProps) {
  const plan = useTaskPlan();
  const days = useTaskDays();
  const [onlyMine, toggleOnlyMine] = useStoredFlag("development.week.onlyMine", true);

  if (isBitrixNotConfigured(plan.error)) {
    return (
      <StatePanel icon={BitrixSetupIcon} title={BITRIX_SETUP_TITLE}>
        <BitrixSetupHint />
      </StatePanel>
    );
  }
  const failed = [plan, days].filter((query) => query.isError);
  const error = failed[0]?.error;
  const retry = (
    <Button
      onClick={() => failed.forEach((query) => void query.refetch())}
      disabled={failed.some((query) => query.isFetching)}
    >
      Повторить
    </Button>
  );
  if (error && !(plan.data && days.data)) {
    return (
      <StatePanel icon={CloudOff} tone="error" title="Задачи не загрузились" action={retry}>
        {error.message}
      </StatePanel>
    );
  }
  if (!plan.data || !days.data) {
    return <p className="text-sm text-faint">Загрузка задач…</p>;
  }
  const now = new Date();
  const shown = onlyMine ? ownTasks(plan.data) : plan.data;
  return (
    <div className="flex flex-col gap-5">
      {/* Сбой перечитывания не прячет доску: на ней последние полученные задачи */}
      {error ? (
        <InlineNotice title="Задачи не обновились" action={retry}>
          {error.message}
        </InlineNotice>
      ) : null}
      <Chip size="md" pressed={onlyMine} onClick={toggleOnlyMine} className="self-start">
        Только где я исполнитель
      </Chip>
      {plan.data.truncated ? (
        <p className="text-xs text-warning">Задач слишком много — показаны не все.</p>
      ) : null}
      <WeekColumns
        board={weekBoard(shown, days.data, parseIsoDate(day) ?? now, now)}
        days={days.data}
        ownerId={plan.data.ownerId}
        now={now}
      />
    </div>
  );
}

/** План только с задачами, где исполнитель — владелец вебхука */
function ownTasks(plan: TaskPlan): TaskPlan {
  const isOwn = (task: TaskPlan["stages"][number]["items"][number]) =>
    otherAssignee(task, plan.ownerId) === undefined;
  return {
    ...plan,
    stages: plan.stages.map((stage) => ({ ...stage, items: stage.items.filter(isOwn) })),
  };
}
