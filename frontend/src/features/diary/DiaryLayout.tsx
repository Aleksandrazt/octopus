import { Activity, CalendarDays, CalendarPlus, Tags } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

import { SECTIONS } from "@/app/sections";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

import { today } from "./dates";

const TABS = [
  { to: "/diary", label: "Календарь", icon: CalendarDays, end: true },
  { to: "/diary/photos", label: "Фото по тегам", icon: Tags, end: false },
  { to: "/diary/progress", label: "Прогресс", icon: Activity, end: false },
] as const;

/** Шапка дневника с вкладками и общая прокручиваемая область содержимого */
export function DiaryLayout({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.diary} />
        <span className="text-sm font-medium">{SECTIONS.diary.title}</span>
        <nav aria-label="Вид дневника" className="ml-2 flex gap-1">
          {TABS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted hover:bg-raised hover:text-ink",
                  isActive && "bg-raised text-ink",
                )
              }
            >
              <Icon className="size-4" />
              <span className="hidden sm:inline">{label}</span>
            </NavLink>
          ))}
        </nav>
        <Link
          to={`/diary/day/${today()}`}
          className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-sm font-medium text-white hover:bg-accent/85"
        >
          <CalendarPlus className="size-4" />
          <span className="hidden sm:inline">Сегодня</span>
        </Link>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}
