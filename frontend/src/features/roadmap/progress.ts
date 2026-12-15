import type { PlanSection, ProgressState } from "./api";

/** Отбор разделов на странице планов; значение живёт в адресе ?show= */
export const SHOW_FILTERS = {
  all: { label: "Все", matches: () => true },
  in_progress: { label: "В работе", matches: (state: ProgressState) => state === "in_progress" },
  planned: { label: "Впереди", matches: (state: ProgressState) => state === "planned" },
  done: { label: "Сделано", matches: (state: ProgressState) => state === "done" },
} as const satisfies Record<string, { label: string; matches: (state: ProgressState) => boolean }>;

export type ShowFilter = keyof typeof SHOW_FILTERS;

export function isShowFilter(value: string | null): value is ShowFilter {
  return value !== null && Object.hasOwn(SHOW_FILTERS, value);
}

/** Подпись и цвет состояния раздела */
export const PROGRESS_VIEWS = {
  done: { label: "Сделано", badge: "bg-emerald-500/15 text-emerald-300", bar: "bg-emerald-400" },
  in_progress: { label: "В работе", badge: "bg-amber-500/15 text-amber-300", bar: "bg-amber-400" },
  planned: { label: "Впереди", badge: "bg-sky-500/15 text-sky-300", bar: "bg-sky-400" },
  notes: { label: "Заметки", badge: "bg-raised text-muted", bar: "bg-faint" },
} as const satisfies Record<ProgressState, { label: string; badge: string; bar: string }>;

/** Разделы с пунктами, подходящие под отбор; текстовые разделы без флажков не показываются */
export function visibleSections(
  sections: ReadonlyArray<PlanSection>,
  show: ShowFilter,
): PlanSection[] {
  return sections.filter(
    (section) => section.progress !== "notes" && SHOW_FILTERS[show].matches(section.progress),
  );
}
