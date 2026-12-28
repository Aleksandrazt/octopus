import { CalendarHeart, ChefHat, Pill, Sparkles, Stethoscope } from "lucide-react";
import type { ReactNode } from "react";

import {
  type HeaderTab,
  HeaderTabs,
  InlineNotice,
  SectionHeader,
  LoadingNote,
} from "@/components/ui";
import { SECTIONS } from "@/app/sections";

const TABS = [
  { to: "/care", label: "Сегодня", icon: CalendarHeart, end: true },
  { to: "/care/skin", label: "Уход за кожей", icon: Sparkles, end: false },
  { to: "/care/medicines", label: "Лекарства", icon: Pill, end: false },
  { to: "/care/prescriptions", label: "Назначения", icon: Stethoscope, end: false },
  { to: "/care/recipes", label: "Рецепты", icon: ChefHat, end: false },
] as const satisfies ReadonlyArray<HeaderTab>;

/** Шапка раздела с вкладками и прокручиваемое содержимое */
export function CareLayout({
  actions,
  children,
}: {
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.care}
        tabs={<HeaderTabs label="Вид раздела" tabs={TABS} />}
        actions={actions}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-6 md:px-8">{children}</div>
      </div>
    </div>
  );
}

/** Состояние загрузки и ошибки списка или страницы */
export function LoadState({
  isPending,
  error,
  what,
}: {
  readonly isPending: boolean;
  readonly error: Error | null;
  readonly what: string;
}) {
  if (isPending) {
    return <LoadingNote />;
  }
  return error ? (
    <InlineNotice>
      Не удалось загрузить {what}: {error.message}
    </InlineNotice>
  ) : null;
}
