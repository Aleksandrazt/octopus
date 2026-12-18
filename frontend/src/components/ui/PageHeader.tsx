import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

import type { Section } from "@/app/sections";
import { cn } from "@/lib/cn";

import { FOCUS_RING } from "./styles";
import { SectionIcon } from "./SectionIcon";

interface PageHeaderProps {
  readonly children: ReactNode;
  readonly className?: string;
}

/** Полоса шапки над содержимым раздела: одна высота, рамка и отступы во всех разделах */
export function PageHeader({ children, className }: PageHeaderProps) {
  return (
    <header
      className={cn("flex h-12 shrink-0 items-center gap-3 border-b border-line px-4", className)}
    >
      {children}
    </header>
  );
}

interface SectionHeaderProps {
  readonly section: Section;
  /** Вкладки сразу после названия, обычно HeaderTabs */
  readonly tabs?: ReactNode;
  /** Кнопки у правого края */
  readonly actions?: ReactNode;
  /** Прятать название на узком экране, чтобы хватило места вкладкам */
  readonly hideTitleOnMobile?: boolean;
}

/** Шапка раздела: значок и название из реестра разделов, вкладки и кнопки справа */
export function SectionHeader({
  section,
  tabs,
  actions,
  hideTitleOnMobile = false,
}: SectionHeaderProps) {
  return (
    <PageHeader>
      <SectionIcon section={section} />
      <span className={cn("text-sm font-medium", hideTitleOnMobile && "hidden sm:inline")}>
        {section.title}
      </span>
      {tabs}
      {actions ? <div className="ml-auto flex min-w-0 items-center gap-2">{actions}</div> : null}
    </PageHeader>
  );
}

export interface HeaderTab {
  readonly to: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** Активна только при точном совпадении адреса, как у NavLink */
  readonly end?: boolean;
  /** Своё правило активности, когда вкладка открывается и по адресу без её пути */
  readonly active?: boolean;
}

interface HeaderTabsProps {
  /** Подпись навигации для экранного диктора */
  readonly label: string;
  readonly tabs: ReadonlyArray<HeaderTab>;
  /** С какой ширины экрана рядом со значком видна подпись вкладки */
  readonly labelFrom?: "sm" | "md";
}

const LABEL_VISIBILITY = {
  sm: "hidden sm:inline",
  md: "hidden md:inline",
} as const;

function tabClassName(active: boolean) {
  return cn(
    "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors",
    FOCUS_RING,
    active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
  );
}

/** Вкладки в шапке раздела: значок и подпись, активная вкладка подсвечена */
export function HeaderTabs({ label, tabs, labelFrom = "sm" }: HeaderTabsProps) {
  return (
    <nav aria-label={label} className="ml-2 flex items-center gap-1">
      {tabs.map(({ to, label: title, icon: Icon, end, active }) => {
        const content = (
          <>
            <Icon className="size-4" />
            <span className={LABEL_VISIBILITY[labelFrom]}>{title}</span>
          </>
        );
        // Со своим правилом активности NavLink не подходит: его aria-current смотрит только
        // на адрес, и подсветка разошлась бы с тем, что слышит экранный диктор
        return active === undefined ? (
          <NavLink key={to} to={to} end={end} className={({ isActive }) => tabClassName(isActive)}>
            {content}
          </NavLink>
        ) : (
          <Link
            key={to}
            to={to}
            aria-current={active ? "page" : undefined}
            className={tabClassName(active)}
          >
            {content}
          </Link>
        );
      })}
    </nav>
  );
}
