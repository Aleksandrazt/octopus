import { useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import { FilterMenu } from "./FilterBar";
import { SearchInput } from "./SearchInput";

/** Если тегов больше, в меню есть поиск */
const SEARCH_FROM = 12;

export interface TagCount {
  readonly name: string;
  readonly count?: number;
}

interface TagMenuProps {
  /** Подпись кнопки, пока тег не выбран */
  readonly label?: string;
  /** Класс кнопки, если меню стоит не в строке отбора */
  readonly triggerClassName?: string;
  /** Теги от частых к редким */
  readonly tags: ReadonlyArray<TagCount>;
  readonly selected?: string | undefined;
  /** Тег в списке: кнопка отбора или ссылка, по выбору раздела */
  readonly renderTag: (tag: TagCount, selected: boolean) => ReactNode;
}

function matches(tag: TagCount, query: string): boolean {
  return tag.name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"));
}

/** Отбор по тегу: все теги с поиском по названию в меню поверх списка */
export function TagMenu({
  label = "Теги",
  triggerClassName,
  tags,
  selected,
  renderTag,
}: TagMenuProps) {
  return (
    <FilterMenu
      label={label}
      chosen={selected && `#${selected}`}
      choice={selected}
      className="w-72 gap-3 p-3"
      triggerClassName={triggerClassName}
    >
      <TagList tags={tags} selected={selected} renderTag={renderTag} />
    </FilterMenu>
  );
}

/** Содержимое меню живёт, пока оно открыто, поэтому поиск каждый раз начинается заново */
function TagList({ tags, selected, renderTag }: TagMenuProps) {
  const [query, setQuery] = useState("");
  if (!tags.length) {
    return <p className="text-sm text-muted">Тегов пока нет</p>;
  }
  const searchable = tags.length > SEARCH_FROM;
  const shown = tags.filter((tag) => matches(tag, query));
  return (
    <>
      {searchable ? (
        <SearchInput
          aria-label="Найти тег"
          placeholder="Найти тег"
          value={query}
          onValueChange={setQuery}
          clearable
          className="shrink-0"
        />
      ) : null}
      {/* Высота постоянная: окно не скачет, пока поиск сужает список */}
      <ul
        aria-label="Все теги"
        className={cn("flex flex-wrap content-start gap-1.5 overflow-y-auto", searchable && "h-48")}
      >
        {shown.map((tag) => (
          <li key={tag.name}>{renderTag(tag, tag.name === selected)}</li>
        ))}
        {shown.length ? null : <li className="text-sm text-muted">Такого тега нет</li>}
      </ul>
    </>
  );
}
