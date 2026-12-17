import { Menu, Music4 } from "lucide-react";
import { Dialog, VisuallyHidden } from "radix-ui";
import { useState } from "react";
import { NavLink, Outlet } from "react-router";

import { SECTION_LIST } from "@/app/sections";
import { IconButton } from "@/components/ui/Button";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

import { GatewayStatus } from "./GatewayStatus";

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

/** Логотип, разделы и состояние Gateway; одно содержимое для панели и выдвижного меню */
function SidebarContent({ onNavigate }: { readonly onNavigate?: () => void }) {
  return (
    <div className="flex w-full flex-col px-2 py-3">
      <div className="mb-4">
        <Logo onClick={onNavigate} />
      </div>
      <p className="px-2 pb-1 text-xs font-medium text-faint">Разделы</p>
      <nav className="flex flex-col gap-0.5">
        {SECTION_LIST.map((section) => (
          <NavLink
            key={section.id}
            to={`/${section.id}`}
            onClick={onNavigate}
            className={({ isActive }) =>
              cn(
                "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-muted hover:bg-raised hover:text-ink",
                isActive && "bg-raised text-ink",
              )
            }
          >
            <SectionIcon section={section} />
            {section.title}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto border-t border-line pt-2">
        <GatewayStatus />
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
      <span className="inline-flex size-6 items-center justify-center rounded-md bg-linear-to-br from-orange-400 to-rose-500">
        <Music4 className="size-3.5 text-white" />
      </span>
      Осьминог
    </NavLink>
  );
}
