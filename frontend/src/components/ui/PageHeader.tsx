import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router";

import { cn } from "@/lib/cn";

import { TAB_TRACK_CLASS, tabClassName } from "./styles";
import { SectionIcon, type SectionLook } from "./SectionIcon";

interface PageHeaderProps {
  readonly children: ReactNode;
  readonly className?: string;
}

/**
 * Полоса шапки над содержимым раздела: одна высота, рамка и отступы во всех разделах.
 * Ширину меряет сама шапка, а не окно: в узкой вкладки уходят на вторую строку
 */
export function PageHeader({ children, className }: PageHeaderProps) {
  return (
    <header className="@container shrink-0 border-b border-line bg-sidebar/60">
      <div
        className={cn(
          "flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 @3xl:flex-nowrap",
          className,
        )}
      >
        {children}
      </div>
    </header>
  );
}

interface SectionHeaderProps {
  readonly section: SectionLook;
  /** Вкладки сразу после названия, обычно HeaderTabs */
  readonly tabs?: ReactNode;
  /** Кнопки у правого края */
  readonly actions?: ReactNode;
}

/** Шапка раздела: значок и название из реестра разделов, вкладки и кнопки справа */
export function SectionHeader({ section, tabs, actions }: SectionHeaderProps) {
  return (
    <PageHeader>
      <SectionIcon section={section} />
      {/* Длинное название на узком экране сокращается, полное — в title */}
      <span
        title={section.title}
        className="min-w-0 flex-1 truncate text-base font-semibold @3xl:flex-none"
      >
        {section.title}
      </span>
      {tabs}
      {/* Кнопки не переносят подпись на вторую строку: место уступает название раздела */}
      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap">{actions}</div>
      ) : null}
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

/** На своей строке вкладки делят её поровну, рядом с названием — по ширине подписи */
const HEADER_TAB = "flex-1 @3xl:flex-none";

interface HeaderTabsProps {
  /** Подпись навигации для экранного диктора */
  readonly label: string;
  readonly tabs: ReadonlyArray<HeaderTab>;
}

/**
 * Вкладки в шапке раздела: значок и подпись, активная вкладка подсвечена. В узкой шапке
 * занимают свою строку и листаются вбок, поэтому подписи видны и на телефоне
 */
export function HeaderTabs({ label, tabs }: HeaderTabsProps) {
  const strip = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  // Открытая вкладка могла остаться за краем строки, например «Репозитории» на телефоне
  useEffect(() => {
    const nav = strip.current;
    const current = nav?.querySelector<HTMLElement>("[aria-current=page]");
    if (nav && current) {
      nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
    }
  }, [pathname]);
  return (
    <nav
      ref={strip}
      aria-label={label}
      className={cn(
        TAB_TRACK_CLASS,
        "relative order-last w-full @3xl:order-none @3xl:w-auto @3xl:shrink",
      )}
    >
      {tabs.map(({ to, label: title, icon: Icon, end, active }) => {
        const content = (
          <>
            <Icon className="size-4 shrink-0" />
            {title}
          </>
        );
        // Со своим правилом активности NavLink не подходит: его aria-current смотрит только
        // на адрес, и подсветка разошлась бы с тем, что слышит экранный диктор
        return active === undefined ? (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => tabClassName(isActive, HEADER_TAB)}
          >
            {content}
          </NavLink>
        ) : (
          <Link
            key={to}
            to={to}
            aria-current={active ? "page" : undefined}
            className={tabClassName(active, HEADER_TAB)}
          >
            {content}
          </Link>
        );
      })}
    </nav>
  );
}
