import { CalendarRange, FileCode2, FolderGit2, GitBranch, ListTodo } from "lucide-react";
import type { ReactNode } from "react";

import { type HeaderTab, HeaderTabs, SectionHeader } from "@/components/ui";
import { SECTIONS } from "@/app/sections";

/** Вкладки раздела: задачи, план недели, Git, наборы env и репозитории */
const TABS = [
  { to: "/development/tasks", label: "Задачи", icon: ListTodo },
  { to: "/development/plan", label: "План", icon: CalendarRange },
  { to: "/development/git", label: "Git", icon: GitBranch },
  { to: "/development/env", label: "Env", icon: FileCode2 },
  { to: "/development/repos", label: "Репозитории", icon: FolderGit2 },
] as const satisfies ReadonlyArray<HeaderTab>;

interface DevelopmentLayoutProps {
  /** Кнопки справа в шапке */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** Шапка раздела «Разработка» с вкладками и область содержимого */
export function DevelopmentLayout({ actions, children }: DevelopmentLayoutProps) {
  return (
    <div className="flex h-full flex-col">
      <SectionHeader
        section={SECTIONS.development}
        tabs={<HeaderTabs label="Вкладки раздела" tabs={TABS} />}
        actions={actions}
      />
      <div className="flex min-h-0 flex-1">{children}</div>
    </div>
  );
}
