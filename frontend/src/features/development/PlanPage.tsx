import { PeriodNav } from "@/components/ui";
import { WEEK_PERIOD } from "@/lib/periods";
import { useDayParam } from "@/lib/useDayParam";

import { DevelopmentLayout } from "./DevelopmentLayout";
import { WorkWeek } from "./WorkWeek";

/** Вкладка «План»: та же рабочая неделя, что и в «Плане дня», доступна и без него */
export function PlanPage() {
  const [day, setDay] = useDayParam("/development/plan");
  return (
    <DevelopmentLayout>
      <div className="flex min-w-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-6">
        <PeriodNav period={WEEK_PERIOD} day={day} onChange={setDay} />
        <WorkWeek day={day} />
      </div>
    </DevelopmentLayout>
  );
}
