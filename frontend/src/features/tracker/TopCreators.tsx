import { InlineNotice } from "@/components/ui";

import { useTopCreators } from "./hooks";
import type { TrackerShelf } from "./options";

interface TopCreatorsProps {
  readonly shelf: TrackerShelf;
  readonly onPick: (creator: string) => void;
}
/**
 * Топ по байесовскому среднему: у автора с парой работ оценка тянется к средней
 * по разделу, поэтому одна работа на 10 не обходит двадцать работ в среднем на 9
 */
export function TopCreators({ shelf, onPick }: TopCreatorsProps) {
  const { data, isPending, isError, error } = useTopCreators(shelf.kinds, true);
  return (
    <section
      aria-label={`Топ ${shelf.creators}`}
      className="rounded-xl border border-line bg-panel p-4"
    >
      <h2 className="text-sm font-semibold">Топ {shelf.creators}</h2>
      <p className="mt-1 text-xs text-muted">
        Взвешенная оценка учитывает, сколько работ ты оценила: пока их мало, она ближе к средней по
        разделу.
      </p>
      {isPending ? <p className="mt-3 text-sm text-muted">Загрузка…</p> : null}
      {isError ? (
        <InlineNotice className="mt-3">Не удалось загрузить топ: {error.message}</InlineNotice>
      ) : null}
      {data && !data.length ? (
        <p className="mt-3 text-sm text-muted">Пока нет оценённых работ с автором.</p>
      ) : null}
      {data?.length ? (
        <ol className="mt-3 flex flex-col gap-1">
          {data.map((entry, index) => (
            <li key={entry.creator}>
              <button
                type="button"
                onClick={() => onPick(entry.creator)}
                className="flex w-full items-center gap-3 rounded-md px-2 py-1 text-left text-sm hover:bg-raised"
              >
                <span className="w-6 text-right text-faint tabular-nums">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate">{entry.creator}</span>
                <span className="text-xs text-muted tabular-nums">
                  {entry.count} шт. · ср. {entry.average.toFixed(1)}
                </span>
                <span className="w-10 text-right font-semibold text-amber-200 tabular-nums">
                  {entry.score.toFixed(2)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}
