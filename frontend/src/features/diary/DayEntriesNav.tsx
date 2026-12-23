import { ScrollRow } from "@/components/ui";
import { FOCUS_RING } from "@/components/ui/styles";
import { cn } from "@/lib/cn";

import type { Entry, Template } from "./api";
import { entryAnchor } from "./dayAnchor";

/** Навигация нужна, когда в дне есть между чем переходить */
const MIN_ENTRIES = 2;

/** Как назвать запись в навигации: заголовок, иначе начало текста, иначе тип */
function entryLabel(entry: Entry, templates: ReadonlyArray<Template>): string {
  const template = templates.find(({ id }) => id === entry.templateId);
  return (
    entry.title ||
    entry.text?.trim() ||
    template?.name ||
    (entry.photos.length ? "Фото" : "Без названия")
  );
}

/** Названия записей по порядку; совпавшие получают номер: «Фото 1», «Фото 2» */
function entryLabels(
  entries: ReadonlyArray<Entry>,
  templates: ReadonlyArray<Template>,
): ReadonlyArray<string> {
  const labels = entries.map((entry) => entryLabel(entry, templates));
  return labels.map((label, index) => {
    const same = labels.filter((other) => other === label).length;
    const number = labels.slice(0, index + 1).filter((other) => other === label).length;
    return same > 1 ? `${label} ${number}` : label;
  });
}

/** Записи дня одной строкой: остаётся сверху при прокрутке и переносит к выбранной записи */
export function DayEntriesNav({
  entries,
  templates,
}: {
  readonly entries: ReadonlyArray<Entry>;
  readonly templates: ReadonlyArray<Template>;
}) {
  if (entries.length < MIN_ENTRIES) {
    return null;
  }
  const labels = entryLabels(entries, templates);
  return (
    <nav aria-label="Перейти к записи" className="sticky top-0 z-10 bg-canvas py-2">
      <ScrollRow subject="записи">
        {entries.map((entry, index) => {
          const label = labels[index];
          return (
            <li key={entry.id} className="shrink-0">
              <button
                type="button"
                title={label}
                className={cn(
                  "block truncate rounded-full border border-line px-3 py-1 text-xs text-muted hover:border-section-diary/60 hover:text-ink",
                  // Начало текста короче, чтобы не вытеснять из строки записи с заголовками
                  entry.title ? "max-w-48" : "max-w-32",
                  FOCUS_RING,
                )}
                onClick={() =>
                  document.getElementById(entryAnchor(entry.id))?.scrollIntoView({ block: "start" })
                }
              >
                {label}
              </button>
            </li>
          );
        })}
      </ScrollRow>
    </nav>
  );
}
