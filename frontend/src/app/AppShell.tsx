import { Menu } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";

import { ServicesStatus } from "@/components/layout/ServicesStatus";
import { ThemePicker } from "@/components/layout/ThemePicker";
import { BrandMark, IconButton, SectionIcon } from "@/components/ui";
import { cn } from "@/lib/cn";
import { ThemeDecoration } from "@/theme";

import { type Section, sectionHome } from "./sections";
import { useConnectedSections } from "./useConnectedSections";

/**
 * Боковая панель в духе Notion и область содержимого раздела.
 * На узком экране панель уезжает в выдвижное меню, чтобы содержимому хватало ширины.
 */
export function AppShell() {
  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* Панель прокручивается сама: раскрытое состояние сервисов не растягивает страницу */}
      <aside className="hidden w-60 shrink-0 overflow-y-auto border-r border-line bg-sidebar md:flex">
        <SidebarContent />
      </aside>
      <MobileTopBar />
      {/*
        relative делает main опорным блоком для абсолютных элементов разделов, например
        скрытых подписей sr-only: иначе они крепятся к body и дают странице вторую прокрутку
      */}
      <main className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
}

function MobileTopBar() {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line bg-sidebar px-2 md:hidden">
        <Dialog.Trigger asChild>
          <IconButton label="Открыть меню">
            <Menu className="size-5" />
          </IconButton>
        </Dialog.Trigger>
        <Logo />
      </header>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 md:hidden" />
        <Dialog.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] overflow-y-auto border-r border-line bg-sidebar shadow-2xl md:hidden">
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
      <p className="px-2 pb-1 text-xs font-medium text-faint">Разделы</p>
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
                "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-muted hover:bg-raised hover:text-ink",
                active && "bg-raised text-ink",
              )}
            >
              <SectionIcon section={section} />
              {section.title}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto flex items-center gap-1 border-t border-line pt-2">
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
      className="flex items-center gap-2 rounded-md px-2 py-1.5 font-semibold hover:bg-raised"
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
