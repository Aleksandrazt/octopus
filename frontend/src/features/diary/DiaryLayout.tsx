import { Activity, CalendarDays, CalendarPlus, Palette, Tags, Trophy } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { buttonClassName, type HeaderTab, HeaderTabs, SectionHeader } from "@/components/ui";
import { SECTIONS } from "@/app/sections";
import { useSlotFills } from "@/app/useSlotFills";
import { today } from "@/lib/dates";

const TABS = [
  { to: "/diary", label: "Календарь", icon: CalendarDays, end: true },
  { to: "/diary/photos", label: "Фото по тегам", icon: Tags, end: false },
  { to: "/diary/progress", label: "Прогресс", icon: Activity, end: false },
] as const satisfies ReadonlyArray<HeaderTab>;

/** Мудборды и ачивки ведут отдельные сервисы: без них на стенде вкладок нет */
const MOODBOARDS_TAB = {
  to: "/diary/moodboards",
  label: "Мудборды",
  icon: Palette,
  end: false,
} as const satisfies HeaderTab;

const ACHIEVEMENTS_TAB = {
  to: "/diary/achievements",
  label: "Ачивки",
  icon: Trophy,
  end: false,
} as const satisfies HeaderTab;

/** Шапка дневника с вкладками и общая прокручиваемая область содержимого */
export function DiaryLayout({ children }: { readonly children: ReactNode }) {
  const moodboards = useSlotFills("diaryMoodboards").length > 0;
  const achievements = useSlotFills("diaryAchievements").length > 0;
  const tabs = [
    ...TABS,
    ...(moodboards ? [MOODBOARDS_TAB] : []),
    ...(achievements ? [ACHIEVEMENTS_TAB] : []),
  ];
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
