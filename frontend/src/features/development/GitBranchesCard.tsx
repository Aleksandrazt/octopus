import { useId, useState } from "react";

import { Button, CardSection, InlineNotice, Input } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { GitStatus } from "./gitApi";
import { useCreateBranch, useGitBranches, useSwitchBranch } from "./gitHooks";

/** Имя ветки: буквы, цифры и «_ . / -», без пробелов и сочетаний, которые Git не примет */
const BRANCH_NAME = /^(?!-)(?!.*\.\.)(?!.*\/\/)[\p{L}\p{N}_./-]+(?<![./])$/u;
const BRANCH_NAME_ERROR =
  "Имя ветки — буквы, цифры, «_», «-», «.» и «/» без пробелов; нельзя «..», «//», «-» в начале и «.» или «/» в конце";

/** Локальные ветки: переключение и создание новой от текущего коммита */
export function BranchesCard({
  projectId,
  status,
}: {
  readonly projectId: string;
  readonly status: GitStatus;
}) {
  const branches = useGitBranches(projectId);
  const switchTo = useSwitchBranch(projectId);
  const create = useCreateBranch(projectId);
  const [name, setName] = useState("");
  const errorId = useId();
  const [showRemote, setShowRemote] = useState(false);
  const local = branches.data?.branches.filter((branch) => !branch.remote) ?? [];
  const remote = branches.data?.branches.filter((branch) => branch.remote) ?? [];
  const validName = BRANCH_NAME.test(name.trim());
  // Пустое поле — не ошибка: кнопка просто ждёт имени
  const nameError = name.trim() && !validName ? BRANCH_NAME_ERROR : undefined;

  return (
    <CardSection title="Ветки">
      {branches.isPending ? <p className="text-sm text-muted">Загрузка веток…</p> : null}
      {branches.isError ? <InlineNotice>{branches.error.message}</InlineNotice> : null}
      <ul aria-label="Локальные ветки" className="flex flex-col gap-0.5">
        {local.map((branch) => (
          <li
            key={branch.name}
            className="flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-raised/50"
          >
            <span
              className={cn("min-w-0 flex-1 truncate font-mono", branch.current && "text-accent")}
            >
              {branch.name}
            </span>
            {branch.current ? (
              <span className="text-xs text-faint">текущая</span>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                disabled={status.dirty || switchTo.isPending}
                title={status.dirty ? "Сначала сохрани или убери изменения в stash" : undefined}
                onClick={() => switchTo.mutate(branch.name)}
              >
                Переключиться
              </Button>
            )}
          </li>
        ))}
      </ul>
      {remote.length ? (
        <button
          type="button"
          className="self-start text-xs text-accent hover:underline"
          onClick={() => setShowRemote((value) => !value)}
        >
          {showRemote ? "Скрыть удалённые" : `Удалённые ветки: ${remote.length}`}
        </button>
      ) : null}
      {showRemote ? (
        <ul
          aria-label="Удалённые ветки"
          className="flex flex-col gap-0.5 font-mono text-xs text-muted"
        >
          {remote.map((branch) => (
            <li key={branch.name}>{branch.name}</li>
          ))}
        </ul>
      ) : null}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (validName) create.mutate(name.trim(), { onSuccess: () => setName("") });
        }}
      >
        <Input
          aria-label="Новая ветка"
          placeholder="feature/новая-ветка от текущего коммита"
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? errorId : undefined}
          className="min-w-56 flex-1 font-mono"
        />
        <Button type="submit" disabled={!validName || create.isPending}>
          Создать ветку
        </Button>
        {nameError ? (
          <p id={errorId} className="w-full text-xs text-danger">
            {nameError}
          </p>
        ) : null}
      </form>
    </CardSection>
  );
}
