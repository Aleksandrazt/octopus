import { useState } from "react";

import { InlineNotice, SearchInput } from "@/components/ui";

import type { BitrixRef } from "./api";
import { useBitrixGroups } from "./hooks";
import { BITRIX_SETUP_TITLE, isBitrixNotConfigured } from "./problems";

/** Ограничения совпадают с CreateProject в services/development/schema/project.py */
interface GroupPickerProps {
  readonly value: ReadonlyArray<BitrixRef>;
  readonly onChange: (groups: ReadonlyArray<BitrixRef>) => void;
}

/** Выбор проектов Битрикс24; уже связанные остаются, даже если их нет в списке портала */
export function GroupPicker({ value, onChange }: GroupPickerProps) {
  const groups = useBitrixGroups();
  const [search, setSearch] = useState("");
  const selected = new Set(value.map((group) => group.id));
  const known = new Map((groups.data ?? []).map((group) => [group.id, group]));
  for (const group of value) if (!known.has(group.id)) known.set(group.id, group);
  const needle = search.trim().toLocaleLowerCase("ru");
  const options = [...known.values()].filter(
    (group) => !needle || group.name.toLocaleLowerCase("ru").includes(needle),
  );

  const toggle = (group: BitrixRef) =>
    onChange(
      selected.has(group.id) ? value.filter((item) => item.id !== group.id) : [...value, group],
    );

  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-medium text-muted">
        Проекты Битрикс24 {value.length ? `· выбрано ${value.length}` : ""}
      </legend>
      {/* Без вебхука и без связанных проектов искать не в чем */}
      {groups.isError && !known.size ? null : (
        <SearchInput
          value={search}
          onValueChange={setSearch}
          placeholder="Найти проект"
          aria-label="Найти проект Битрикс24"
        />
      )}
      {groups.isError ? <GroupsError error={groups.error} /> : null}
      {groups.isPending ? <p className="text-xs text-muted">Загрузка проектов…</p> : null}
      {/* Пустая рамка списка выглядит как сломанное поле, поэтому без вариантов её нет */}
      {options.length || groups.data ? (
        <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-md border border-line p-1">
          {options.map((group) => (
            <li key={group.id}>
              <label className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-raised">
                <input
                  type="checkbox"
                  checked={selected.has(group.id)}
                  onChange={() => toggle(group)}
                  className="accent-accent"
                />
                {group.name || `Проект ${group.id}`}
              </label>
            </li>
          ))}
          {groups.data && !options.length ? (
            <li className="px-2 py-1 text-xs text-faint">Ничего не найдено</li>
          ) : null}
        </ul>
      ) : null}
    </fieldset>
  );
}

/** Проекты Битрикс24 не загрузились: вебхук не настроен или другой сбой */
function GroupsError({ error }: { readonly error: Error }) {
  return isBitrixNotConfigured(error) ? (
    <InlineNotice tone="info" title={BITRIX_SETUP_TITLE}>
      Проекты появятся после настройки вебхука. Репозиторий можно сохранить и без них.
    </InlineNotice>
  ) : (
    <InlineNotice title="Проекты не загрузились">{error.message}</InlineNotice>
  );
}
