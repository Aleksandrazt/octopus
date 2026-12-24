import { House, Menu, type LucideIcon } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";

import { ServicesStatus } from "@/components/layout/ServicesStatus";
import { ThemePicker } from "@/components/layout/ThemePicker";
import { BrandMark, FOCUS_RING, SectionIcon } from "@/components/ui";
import { cn } from "@/lib/cn";
import { PHONE_QUERY, useMediaQuery } from "@/lib/useMediaQuery";
import { ThemeDecoration } from "@/theme";

import { type Section, sectionHome, SECTIONS } from "./sections";
import { useConnectedSections } from "./useConnectedSections";
import { useScreenshotHotkey } from "./useScreenshotHotkey";

/** Разделы на каждый день: на телефоне они под большим пальцем, остальные — в меню */
const PHONE_SECTIONS: ReadonlyArray<Section> = [SECTIONS.planner, SECTIONS.diary, SECTIONS.tracker];

/**
 * Боковая панель и область содержимого раздела. На телефоне вместо панели — нижняя
 * строка вкладок, как в iOS, и выдвижное меню со всеми разделами
 */
export function AppShell() {
  useScreenshotHotkey();
  return (
    <div className="flex h-dvh flex-col md:flex-row">
      {/* Панель прокручивается сама: раскрытое состояние сервисов не растягивает страницу */}
      <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-line bg-sidebar md:flex">
        <SidebarContent />
      </aside>
      {/*
        relative делает main опорным блоком для абсолютных элементов разделов, например
        скрытых подписей sr-only: иначе они крепятся к body и дают странице вторую прокрутку
      */}
      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
      <PhoneTabBar />
    </div>
  );
}

/** Вид вкладки нижней строки: значок над подписью, выбранная — цветом акцента */
function phoneTabClassName(active: boolean) {
  return cn(
    "flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] font-medium transition active:scale-95",
    FOCUS_RING,
    active ? "text-accent" : "text-muted",
  );
}

function PhoneTab({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <>
      <Icon aria-hidden className="size-5.5" />
      <span className="max-w-full truncate">{children}</span>
    </>
  );
}

/** Ссылки нижней строки: главная и ежедневные разделы из подключённых */
function PhoneLinks() {
  const { pathname } = useLocation();
  const connected = useConnectedSections();
  const home = pathname === "/";
  return (
    <>
      <Link to="/" aria-current={home ? "page" : undefined} className={phoneTabClassName(home)}>
        <PhoneTab icon={House}>Главная</PhoneTab>
      </Link>
      {PHONE_SECTIONS.filter((section) => connected.includes(section)).map((section) => {
        const active = isSectionActive(section, pathname);
        return (
          <Link
            key={section.id}
            to={sectionHome(section)}
            aria-current={active ? "page" : undefined}
            className={phoneTabClassName(active)}
          >
            <PhoneTab icon={section.icon}>{section.title}</PhoneTab>
          </Link>
        );
      })}
    </>
  );
}

function PhoneTabBar() {
  const [open, setOpen] = useState(false);
  const isPhone = useMediaQuery(PHONE_QUERY);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <div className="flex shrink-0 gap-1 border-t border-line bg-sidebar px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:hidden">
        {isPhone ? <PhoneLinks /> : null}
        <Dialog.Trigger aria-label="Открыть меню" className={phoneTabClassName(open)}>
          <PhoneTab icon={Menu}>Меню</PhoneTab>
        </Dialog.Trigger>
      </div>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm data-[state=closed]:animate-overlay-out data-[state=open]:animate-overlay-in md:hidden" />
        <Dialog.Content className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] overflow-y-auto rounded-t-2xl border-t border-line bg-sidebar pb-[env(safe-area-inset-bottom)] shadow-2xl data-[state=closed]:animate-sheet-out data-[state=open]:animate-sheet-in md:hidden">
          <VisuallyHidden.Root>
            <Dialog.Title>Разделы</Dialog.Title>
            <Dialog.Description>Выбор раздела и состояние связи с Gateway</Dialog.Description>
          </VisuallyHidden.Root>
          <SidebarContent onNavigate={() => setOpen(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Логотип, разделы, кнопки сервисов и темы; одно содержимое для панели и выдвижного меню */
function SidebarContent({ onNavigate }: { readonly onNavigate?: () => void }) {
  const { pathname } = useLocation();
  const sections = useConnectedSections();
  return (
    <div className="flex w-full flex-col px-2 py-3">
      <ThemeDecoration slot="sidebarTop" />
      <div className="mb-4">
        <Logo onClick={onNavigate} />
      </div>
      <p className="px-2 pb-1.5 text-xs font-medium text-faint">Разделы</p>
      <nav className="flex flex-col gap-0.5">
        {sections.map((section) => {
          const active = isSectionActive(section, pathname);
          return (
            <Link
              key={section.id}
              to={sectionHome(section)}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm text-muted transition hover:bg-raised/60 hover:text-ink active:scale-[0.98]",
                FOCUS_RING,
                active && "bg-raised font-medium text-ink hover:bg-raised",
              )}
            >
              <SectionIcon section={section} />
              {section.title}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto flex items-center gap-1 pt-3">
        <ServicesStatus />
        <ThemePicker />
      </div>
    </div>
  );
}

function Logo({ onClick }: { readonly onClick?: () => void }) {
  return (
    <NavLink
      to="/"
      onClick={onClick}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-base font-semibold hover:bg-raised/60",
        FOCUS_RING,
      )}
    >
      <BrandMark />
      Осьминог
    </NavLink>
  );
}

/** Пункт меню подсвечен на своих адресах и на адресах вкладок из section.paths */
function isSectionActive(section: Section, pathname: string): boolean {
  return [`/${section.id}`, ...(section.paths ?? [])].some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}
