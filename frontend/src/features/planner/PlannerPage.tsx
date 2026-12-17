import { ChevronLeft, ChevronRight, Repeat } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import { Button, IconButton } from "@/components/ui/Button";
import { Input } from "@/components/ui/Field";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { parseIsoDate, shiftDay, toIsoDate, today } from "@/features/diary/dates";
import { telegramApi } from "@/features/telegram/api";
import { SendToTelegramButton } from "@/features/telegram/SendToTelegramButton";

import { browserTimeZone } from "./api";
import { DayConstructor } from "./DayConstructor";
import { DayTimeline } from "./DayTimeline";
import { useDayPlan } from "./hooks";
import { RoutinesDialog } from "./RoutinesDialog";
import { dayTitle } from "./schedule";

/** День из адреса /planner/:date; без даты или с неверной датой — сегодня */
function useDay(): [string, (day: string) => void] {
  const { date } = useParams();
  const navigate = useNavigate();
  const day = parseIsoDate(date) ? (date as string) : today();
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
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <SectionIcon section={SECTIONS.planner} />
        <span className="text-sm font-medium">{SECTIONS.planner.title}</span>
        <Button className="ml-auto" onClick={() => setRoutinesOpen(true)}>
          <Repeat className="size-4" />
          <span className="hidden sm:inline">Регулярные дела</span>
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
          <div className="flex flex-wrap items-center gap-2">
            <IconButton label="Предыдущий день" onClick={() => shift(-1)}>
              <ChevronLeft className="size-4" />
            </IconButton>
            <h1 className="min-w-48 text-lg font-semibold">{dayTitle(day)}</h1>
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
            <SendToTelegramButton send={() => telegramApi.shareDay(day, browserTimeZone())} />
          </div>
          {/* Колонка minmax(0, 1fr) не даёт длинным строкам раздвинуть страницу шире экрана */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div>
              {plan.isPending ? <p className="text-sm text-faint">Собираю день…</p> : null}
              {plan.isError ? (
                <p role="alert" className="text-sm text-red-300">
                  {plan.error.message}
                </p>
              ) : null}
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
