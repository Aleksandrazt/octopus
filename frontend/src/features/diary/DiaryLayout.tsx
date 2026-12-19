import { Activity, CalendarDays, CalendarPlus, Tags, Trophy } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { buttonClassName, type HeaderTab, HeaderTabs, SectionHeader } from "@/components/ui";
import { useServicesHealth } from "@/api/useServicesHealth";
import { SECTIONS } from "@/app/sections";
import { hasSlotFills } from "@/app/slotRegistry";
import { today } from "@/lib/dates";

const TABS = [
  { to: "/diary", label: "Календарь", icon: CalendarDays, end: true },
  { to: "/diary/photos", label: "Фото по тегам", icon: Tags, end: false },
  { to: "/diary/progress", label: "Прогресс", icon: Activity, end: false },
] as const satisfies ReadonlyArray<HeaderTab>;

/** Ачивки ведёт отдельный сервис и раздел: без них на стенде вкладки нет */
const ACHIEVEMENTS_TAB = {
  to: "/diary/achievements",
  label: "Ачивки",
  icon: Trophy,
  end: false,
} as const satisfies HeaderTab;

/** Шапка дневника с вкладками и общая прокручиваемая область содержимого */
export function DiaryLayout({ children }: { readonly children: ReactNode }) {
  const { isConnected } = useServicesHealth();
  const achievements = hasSlotFills("diaryAchievements") && isConnected("achievements");
  const tabs = achievements ? [...TABS, ACHIEVEMENTS_TAB] : TABS;
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.diary}
        tabs={<HeaderTabs label="Вид дневника" tabs={tabs} />}
        actions={
          <Link to={`/diary/day/${today()}`} className={buttonClassName({ variant: "primary" })}>
            <CalendarPlus className="size-4" />
            <span className="hidden sm:inline">Сегодня</span>
          </Link>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
