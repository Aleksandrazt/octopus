import { ChevronLeft, ChevronRight, Repeat } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import { Button, IconButton, InlineNotice, Input, PageTitle, SectionHeader } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { Slot } from "@/app/Slot";
import { parseIsoDate, shiftDay, toIsoDate, today } from "@/lib/dates";

import { DayConstructor } from "./DayConstructor";
import { DayTimeline } from "./DayTimeline";
import { useDayPlan } from "./hooks";
import { RoutinesDialog } from "./RoutinesDialog";
import { dayTitle } from "./schedule";

/** День из адреса /planner/:date; без даты или с неверной датой — сегодня */
function useDay(): [string, (day: string) => void] {
  const { date } = useParams();
  const navigate = useNavigate();
  const day = date && parseIsoDate(date) ? date : today();
  return [day, (next) => navigate(`/planner/${next}`, { replace: true })];
}

/** Раздел «План дня»: события календаря, свои и регулярные дела и конструктор дня */
export function PlannerPage() {
  const [day, setDay] = useDay();
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const plan = useDayPlan(day);
  const shift = (amount: number) =>
    setDay(toIsoDate(shiftDay(parseIsoDate(day) ?? new Date(), amount)));

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.planner}
        actions={
          <IconButton
            variant="secondary"
            label="Регулярные дела"
            onClick={() => setRoutinesOpen(true)}
          >
            <Repeat className="size-4" />
          </IconButton>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
          <div className="flex flex-wrap items-center gap-2">
            <IconButton label="Предыдущий день" onClick={() => shift(-1)}>
              <ChevronLeft className="size-4" />
            </IconButton>
            <PageTitle variant="compact" className="min-w-48">
              {dayTitle(day)}
            </PageTitle>
            <IconButton label="Следующий день" onClick={() => shift(1)}>
              <ChevronRight className="size-4" />
            </IconButton>
            <Input
              type="date"
              aria-label="Дата"
              className="ml-auto w-auto"
              value={day}
              onChange={(event) => event.target.value && setDay(event.target.value)}
            />
            {day !== today() ? <Button onClick={() => setDay(today())}>Сегодня</Button> : null}
            <Slot name="plannerDayActions" props={{ day }} />
          </div>
          {/* Колонка minmax(0, 1fr) не даёт длинным строкам раздвинуть страницу шире экрана */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div>
              {plan.isPending ? <p className="text-sm text-faint">Собираю день…</p> : null}
              {plan.isError ? <InlineNotice>{plan.error.message}</InlineNotice> : null}
              {plan.data ? <DayTimeline plan={plan.data} /> : null}
            </div>
            <DayConstructor key={day} day={day} />
          </div>
        </div>
      </div>
      <RoutinesDialog open={routinesOpen} onOpenChange={setRoutinesOpen} />
    </div>
  );
}
