import { Check, Plus, X } from "lucide-react";
import { useState } from "react";

import { IconButton, SearchInput } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { ItemDraft, NewItem, Suggestion, Template } from "./api";
import { useDeleteTemplate, useSuggestions, useTemplates } from "./hooks";
import { plannedKey } from "./planned";
import { timeRange } from "./schedule";
import {
  ALL_GROUPS,
  filterSuggestions,
  storedGroup,
  storeGroup,
  type Block,
} from "./suggestionFilter";

/** Ключ блока своих заготовок */
const MINE_GROUP = "mine";

/** Что подставить в форму или сразу добавить в день */
export interface Prefill extends ItemDraft {
  readonly source: NewItem["source"];
  readonly sourceRef: string | null;
}

interface Entry {
  readonly key: string;
  readonly title: string;
  readonly hint: string | null;
  readonly prefill: Prefill;
  /** Только у своих заготовок: их можно убрать из списка */
  readonly templateId?: string;
}

/** Подсказка, из которой можно создать дело: регулярные дела создаёт сам планировщик */
type ItemSuggestion = Suggestion & { readonly source: NewItem["source"] };

function isItemSuggestion(suggestion: Suggestion): suggestion is ItemSuggestion {
  return suggestion.source !== "routine";
}

function fromSuggestion(suggestion: ItemSuggestion): Entry {
  return {
    key: `${suggestion.source}-${suggestion.sourceRef}`,
    title: suggestion.title,
    hint: suggestion.hint,
    prefill: {
      title: suggestion.title,
      notes: null,
      startTime: null,
      endTime: null,
      source: suggestion.source,
      sourceRef: suggestion.sourceRef,
    },
  };
}

function fromTemplate(template: Template): Entry {
  const { id, title, notes, startTime, endTime } = template;
  return {
    key: `template-${id}`,
    title,
    hint: timeRange(startTime, endTime) ?? notes,
    prefill: { title, notes, startTime, endTime, source: "manual", sourceRef: null },
    templateId: id,
  };
}

interface SuggestionListProps {
  readonly onPick: (prefill: Prefill) => void;
  readonly onQuickAdd: (prefill: Prefill) => void;
  /** Ключи дел, уже стоящих в дне, из plannedKeys */
  readonly planned: ReadonlySet<string>;
}

/**
 * Свои заготовки и подсказки из трекера и публикаций с поиском и выбором блока: нажатие
 * подставляет дело в форму, «+» сразу добавляет. Выбранный блок запоминается между визитами
 */
export function SuggestionList({ onPick, onQuickAdd, planned }: SuggestionListProps) {
  const suggestions = useSuggestions();
  const templates = useTemplates();
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState(storedGroup);

  const mine = templates.data ?? [];
  const groups: Block<Entry>[] = [
    ...(mine.length > 0 ? [{ key: MINE_GROUP, title: "Мои", items: mine.map(fromTemplate) }] : []),
    ...(suggestions.data?.groups ?? []).map((group) => ({
      ...group,
      items: group.items.filter(isItemSuggestion).map(fromSuggestion),
    })),
  ];
  // Блок из прошлого визита мог опустеть и пропасть из ответа
  const groupKey = groups.some((group) => group.key === chosen) ? chosen : ALL_GROUPS;
  const visible = filterSuggestions(groups, query, groupKey);
  const choose = (key: string) => {
    setChosen(key);
    storeGroup(key);
  };
  const blocks = [
    { key: ALL_GROUPS, title: "Все", count: groups.reduce((sum, g) => sum + g.items.length, 0) },
    ...groups.map((group) => ({ key: group.key, title: group.title, count: group.items.length })),
  ];

  return (
    <div className="flex flex-col gap-3">
      {suggestions.isPending ? <p className="text-sm text-faint">Собираю подсказки…</p> : null}
      {suggestions.isError ? (
        <p className="text-sm text-danger">Подсказки сейчас недоступны</p>
      ) : null}
      {suggestions.data?.failures.map(({ source, error }) => (
        <p key={source} className="text-xs text-amber-300">
          {error}
        </p>
      ))}
      {templates.isSuccess && mine.length === 0 ? (
        <p className="text-xs text-faint">
          Своё частое дело, например «Позаниматься на пианино», сохрани кнопкой «В мои» под формой:
          оно появится здесь и добавится в день в один клик.
        </p>
      ) : null}
      {suggestions.isSuccess && groups.length === 0 ? (
        <p className="text-sm text-faint">
          Подсказок пока нет: они появятся из текущего в трекере, публикаций в работе и несделанных
          пунктов планов.
        </p>
      ) : null}
      {groups.length > 0 ? (
        <>
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="Найти в подсказках"
            aria-label="Поиск по подсказкам"
            clearable
          />
          <div role="group" aria-label="Блоки подсказок" className="flex flex-wrap gap-1">
            {blocks.map((block) => (
              <button
                key={block.key}
                type="button"
                aria-pressed={groupKey === block.key}
                onClick={() => choose(block.key)}
                className={cn(
                  "h-7 rounded-full border px-2.5 text-xs transition-colors",
                  groupKey === block.key
                    ? "border-accent bg-accent/20 text-ink"
                    : "border-line text-muted hover:bg-raised",
                )}
              >
                {block.title} <span className="text-faint">{block.count}</span>
              </button>
            ))}
          </div>
          {visible.length === 0 ? <p className="text-sm text-faint">Ничего не нашлось</p> : null}
        </>
      ) : null}
      {visible.map((group) => (
        <section key={group.key} aria-label={group.title} className="flex flex-col gap-1.5">
          <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">
            {group.title}
          </h3>
          <ul className="flex flex-col gap-1">
            {group.items.map((entry) => (
              <li
                key={entry.key}
                className="group flex items-start gap-1 rounded-md hover:bg-raised"
              >
                <button
                  type="button"
                  onClick={() => onPick(entry.prefill)}
                  className="flex min-w-0 flex-1 flex-col items-start px-2 py-1 text-left"
                >
                  {/* Пункты планов бывают длинными: текст переносится, а не обрезается */}
                  <span className="w-full text-sm break-words">{entry.title}</span>
                  {entry.hint ? <span className="text-xs text-faint">{entry.hint}</span> : null}
                </button>
                {entry.templateId === undefined ? null : (
                  <ForgetTemplateButton id={entry.templateId} title={entry.title} />
                )}
                {planned.has(plannedKey(entry.prefill)) ? (
                  <span
                    role="img"
                    aria-label={`Уже в плане: ${entry.title}`}
                    title="Уже в плане дня"
                    className="inline-flex size-8 shrink-0 items-center justify-center text-emerald-400"
                  >
                    <Check className="size-4" />
                  </span>
                ) : (
                  <IconButton
                    label={`Сразу добавить: ${entry.title}`}
                    onClick={() => onQuickAdd(entry.prefill)}
                  >
                    <Plus className="size-4" />
                  </IconButton>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** Убрать свою заготовку из блока «Мои»; дела, уже добавленные из неё, остаются */
function ForgetTemplateButton({ id, title }: { readonly id: string; readonly title: string }) {
  const deleteTemplate = useDeleteTemplate();
  return (
    <IconButton
      label={`Убрать из моих: ${title}`}
      disabled={deleteTemplate.isPending}
      onClick={() => deleteTemplate.mutate(id)}
    >
      <X className="size-4" />
    </IconButton>
  );
}
