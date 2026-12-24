import { Tabs as RadixTabs } from "radix-ui";
import type { ReactNode } from "react";
import { Link, type LinkProps } from "react-router";

import { cn } from "@/lib/cn";

import { FOCUS_RING } from "./styles";

// Рамка фокуса внутри: снаружи её обрезала бы прокрутка списка вкладок
const TAB =
  "shrink-0 border-b-2 border-transparent px-3 py-2.5 text-sm font-medium whitespace-nowrap text-muted transition-colors hover:text-ink focus-visible:ring-inset";
const ACTIVE_TAB = "border-accent text-ink";

interface PanelTab {
  readonly id: string;
  readonly label: string;
  readonly content: ReactNode;
}

interface PanelTabsProps {
  /** Подпись списка вкладок для экранного диктора */
  readonly label: string;
  /** Первая вкладка открыта сразу */
  readonly tabs: ReadonlyArray<PanelTab>;
}

/**
 * Вкладки внутри модального окна: список закреплён над прокруткой. Скрытые вкладки
 * остаются в дереве, поэтому загрузки и недописанный текст при переключении не теряются
 */
export function PanelTabs({ label, tabs }: PanelTabsProps) {
  return (
    <RadixTabs.Root defaultValue={tabs[0]?.id} className="flex flex-col gap-4">
      {/* Отступ -top-1 закрывает верхнее поле прокрутки окна: под ним не мелькает текст */}
      <RadixTabs.List
        aria-label={label}
        className="sticky -top-1 z-10 flex [scrollbar-width:none] overflow-x-auto overflow-y-hidden border-b border-line bg-panel"
      >
        {tabs.map((tab) => (
          <RadixTabs.Trigger
            key={tab.id}
            value={tab.id}
            className={cn(
              TAB,
              FOCUS_RING,
              "data-[state=active]:border-accent data-[state=active]:text-ink",
            )}
          >
            {tab.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {tabs.map((tab) => (
        <RadixTabs.Content
          key={tab.id}
          value={tab.id}
          forceMount
          tabIndex={-1}
          className="outline-none data-[state=inactive]:hidden"
        >
          {tab.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}

interface TabLinkProps extends LinkProps {
  readonly active: boolean;
}

/** Вкладка-ссылка: у неё свой адрес, поэтому её можно открыть в новой вкладке браузера */
export function TabLink({ active, className, ...props }: TabLinkProps) {
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={cn(TAB, FOCUS_RING, active && ACTIVE_TAB, className)}
      {...props}
    />
  );
}
