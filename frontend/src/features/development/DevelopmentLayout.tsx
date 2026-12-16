import { FileCode2, FolderGit2, GitBranch, ListTodo, Rocket } from "lucide-react";
import type { ReactNode } from "react";
import { NavLink } from "react-router";

import { SECTIONS } from "@/app/sections";
import { SectionIcon } from "@/components/ui/SectionIcon";
import { cn } from "@/lib/cn";

/** Вкладки раздела: задачи, запуски, Git, наборы env и репозитории */
const TABS = [
  { to: "/development/tasks", label: "Задачи", icon: ListTodo },
  { to: "/development/runs", label: "Запуски", icon: Rocket },
  { to: "/development/git", label: "Git", icon: GitBranch },
  { to: "/development/env", label: "Env", icon: FileCode2 },
  { to: "/development/repos", label: "Репозитории", icon: FolderGit2 },
] as const;

interface DevelopmentLayoutProps {
  /** Кнопки справа в шапке */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** Шапка раздела «Разработка» с вкладками и область содержимого */
export function DevelopmentLayout({ actions, children }: DevelopmentLayoutProps) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line px-4">
        <SectionIcon section={SECTIONS.development} />
        <span className="text-sm font-medium">{SECTIONS.development.title}</span>
        <nav aria-label="Вкладки раздела" className="ml-2 flex gap-1">
          {TABS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors",
                  isActive ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
                )
              }
            >
              <Icon className="size-4" />
              <span className="hidden sm:inline">{label}</span>
            </NavLink>
          ))}
        </nav>
        <span className="ml-auto flex gap-2">{actions}</span>
      </header>
      <div className="flex min-h-0 flex-1">{children}</div>
    </div>
  );
}
