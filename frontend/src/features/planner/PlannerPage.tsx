import { Repeat } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router";

import { ActionButton, InlineNotice, PeriodNav, SectionHeader, Segmented } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { Slot } from "@/app/Slot";
import { useSlotFills } from "@/app/useSlotFills";
import { today } from "@/lib/dates";
import { type Period, WEEK_PERIOD } from "@/lib/periods";
import { useDayParam } from "@/lib/useDayParam";

import { DayConstructor } from "./DayConstructor";
import { DayTimeline } from "./DayTimeline";
import { useDayPlan } from "./hooks";
import { RoutinesDialog } from "./RoutinesDialog";
import { dayTitle } from "./schedule";

type PlanView = "personal" | "work";

const PLAN_VIEWS = [
  { value: "personal", label: "Личный" },
  { value: "work", label: "Рабочий" },
] as const satisfies ReadonlyArray<{ value: PlanView; label: string }>;

/** Как листается план: личный — по дням, рабочий — по неделям */
const PERIODS: Readonly<Record<PlanView, Period>> = {
  personal: {
    days: 1,
    previous: "Предыдущий день",
    next: "Следующий день",
    current: "Сегодня",
    title: dayTitle,
    isCurrent: (day) => day === today(),
  },
  work: WEEK_PERIOD,
};

/**
 * Личный или рабочий план из адреса (?view=work). Рабочий показывает другой раздел через
 * слот: пока его сервис не подключён, есть только личный
 */
function usePlanView() {
  const [params, setParams] = useSearchParams();
  const hasWork = useSlotFills("plannerWorkWeek").length > 0;
  const view: PlanView = hasWork && params.get("view") === "work" ? "work" : "personal";
  const setView = (next: PlanView) =>
    setParams(next === "work" ? { view: next } : {}, { replace: true });
  return { view, setView, hasWork };
}

/** Раздел «План дня»: личный план дня и, если подключена «Разработка», рабочий на неделю */
export function PlannerPage() {
  const [day, setDay] = useDayParam("/planner");
  const [routinesOpen, setRoutinesOpen] = useState(false);
  const { view, setView, hasWork } = usePlanView();

  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.planner}
        actions={
          <ActionButton
            icon={Repeat}
            label="Регулярные дела"
            onClick={() => setRoutinesOpen(true)}
          />
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
          {hasWork ? (
            <Segmented
              label="План"
              value={view}
              options={PLAN_VIEWS}
              onChange={setView}
              className="self-start"
            />
          ) : null}
          <PeriodNav period={PERIODS[view]} day={day} onChange={setDay}>
            {view === "personal" ? <Slot name="plannerDayActions" props={{ day }} /> : null}
          </PeriodNav>
          {view === "work" ? (
            <Slot name="plannerWorkWeek" props={{ day }} />
          ) : (
            <PersonalDay day={day} />
          )}
        </div>
      </div>
      <RoutinesDialog open={routinesOpen} onOpenChange={setRoutinesOpen} />
    </div>
  );
}

/** Личный план: лента дня и конструктор; рабочий вид календарь и дела не запрашивает */
function PersonalDay({ day }: { readonly day: string }) {
  const plan = useDayPlan(day);
  return (
    // Колонка minmax(0, 1fr) не даёт длинным строкам раздвинуть страницу шире экрана
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div>
        {plan.isPending ? <p className="text-sm text-faint">Собираю день…</p> : null}
        {plan.isError ? <InlineNotice>{plan.error.message}</InlineNotice> : null}
        {plan.data ? <DayTimeline plan={plan.data} /> : null}
      </div>
      <DayConstructor key={day} day={day} />
    </div>
  );
}
