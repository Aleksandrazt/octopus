import { useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

import { SearchInput } from "./SearchInput";
import { FOCUS_RING } from "./styles";

/** Сколько тегов видно в свёрнутой строке: самые частые, остальные — по кнопке «Ещё» */
const COLLAPSED_TAGS = 12;

export interface TagCount {
  readonly name: string;
  readonly count?: number;
}

interface TagRowProps {
  /** Имя группы для экранного диктора, например «Теги» */
  readonly label: string;
  /** Теги от частых к редким: свёрнутая строка показывает начало списка */
  readonly tags: ReadonlyArray<TagCount>;
  /** Выбранный тег виден и в свёрнутой строке, даже если он редкий */
  readonly selected?: string;
  /** Чип тега: кнопка отбора или ссылка, по выбору раздела */
  readonly renderTag: (tag: TagCount, selected: boolean) => ReactNode;
}

/** Свёрнутая строка: частые теги и выбранный, если он не попал в их число */
function collapsedTags(tags: ReadonlyArray<TagCount>, selected: string | undefined) {
  const head = tags.slice(0, COLLAPSED_TAGS);
  const chosen = tags.find((tag) => tag.name === selected);
  return chosen && !head.includes(chosen) ? [chosen, ...head] : head;
}

function matches(tag: TagCount, query: string): boolean {
  return tag.name.toLocaleLowerCase("ru").includes(query.trim().toLocaleLowerCase("ru"));
}

/**
 * Теги для отбора, которые не разрастаются в стену чипов: видна одна строка частых,
 * кнопка «Ещё N» раскрывает все с поиском по названию
 */
export function TagRow({ label, tags, selected, renderTag }: TagRowProps) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const shown = expanded
    ? tags.filter((tag) => matches(tag, query))
    : collapsedTags(tags, selected);
  const hidden = tags.length - collapsedTags(tags, selected).length;

  const toggle = () => {
    setExpanded(!expanded);
    setQuery("");
  };

  return (
    <div className="flex flex-col gap-2">
      {expanded ? (
        <SearchInput
          aria-label="Найти тег"
          placeholder="Найти тег"
          value={query}
          onValueChange={setQuery}
          clearable
          autoFocus
          className="max-w-xs"
        />
      ) : null}
      <ul
        aria-label={label}
        className={cn("flex flex-wrap gap-1", expanded && "max-h-48 overflow-y-auto")}
      >
        {shown.map((tag) => (
          <li key={tag.name}>{renderTag(tag, tag.name === selected)}</li>
        ))}
        {expanded && !shown.length ? <li className="text-sm text-muted">Такого тега нет</li> : null}
        {hidden > 0 ? (
          <li>
            <button
              type="button"
              aria-expanded={expanded}
              onClick={toggle}
              className={cn(
                "inline-flex h-7 items-center rounded-full px-2.5 text-xs text-muted hover:text-ink",
                FOCUS_RING,
              )}
            >
              {expanded ? "Свернуть" : `Ещё ${hidden}`}
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
