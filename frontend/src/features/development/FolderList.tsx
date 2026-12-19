import { Folder, FolderGit2, Inbox, Layers } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

import type { Project, TaskBoard } from "./api";
import { ALL_FOLDERS, folderKey, linkedProjects } from "./tasks";

interface FolderListProps {
  readonly className?: string;
  readonly board: TaskBoard | undefined;
  readonly projects: ReadonlyArray<Project>;
  readonly folder: string;
  readonly onSelect: (folder: string) => void;
}

/** Папки проектов Битрикс24 с числом задач и связанными репозиториями */
export function FolderList({ className, board, projects, folder, onSelect }: FolderListProps) {
  return (
    <nav
      aria-label="Проекты Битрикс24"
      className={cn(
        "w-60 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-sidebar/60 p-2",
        className,
      )}
    >
      <FolderButton
        active={folder === ALL_FOLDERS}
        onClick={() => onSelect(ALL_FOLDERS)}
        icon={<Layers className="size-4" />}
        label="Все задачи"
        count={board?.items.length}
      />
      {board?.groups.map((group) => {
        const key = folderKey(group.id);
        const repos = linkedProjects(projects, group.id);
        return (
          <FolderButton
            key={key}
            active={folder === key}
            onClick={() => onSelect(key)}
            icon={<GroupIcon inbox={group.id === null} linked={repos.length > 0} />}
            label={group.name}
            count={group.count}
            hint={group.id === null ? undefined : reposHint(repos)}
          />
        );
      })}
    </nav>
  );
}

/** Значок папки: входящие, связанная с репозиторием или обычная */
function GroupIcon({ inbox, linked }: { readonly inbox: boolean; readonly linked: boolean }) {
  if (inbox) {
    return <Inbox className="size-4" />;
  }
  return linked ? (
    <FolderGit2 className="size-4 text-section-development" />
  ) : (
    <Folder className="size-4" />
  );
}

/** Подсказка папки: связанные репозитории или что их нет */
function reposHint(repos: ReadonlyArray<{ readonly name: string }>): string {
  return repos.length ? repos.map((repo) => repo.name).join(", ") : "Репозиторий не связан";
}

interface FolderButtonProps {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly icon: ReactNode;
  readonly label: string;
  readonly count: number | undefined;
  readonly hint?: string;
}

function FolderButton({ active, onClick, icon, label, count, hint }: FolderButtonProps) {
  return (
    <button
      type="button"
      aria-current={active ? "true" : undefined}
      onClick={onClick}
      className={cn(
        "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors",
        active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
      )}
    >
      <span className="mt-0.5 shrink-0">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {hint ? <span className="block truncate text-xs text-faint">{hint}</span> : null}
      </span>
      {count === undefined ? null : (
        <span className="text-xs text-faint tabular-nums">{count}</span>
      )}
    </button>
  );
}
