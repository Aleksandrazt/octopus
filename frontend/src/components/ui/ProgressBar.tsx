/** Доля сделанного в процентах; пустой список — 0 % */
function percentDone(done: number, total: number): number {
  return total === 0 ? 0 : Math.round((done / total) * 100);
}

interface ProgressBarProps {
  readonly done: number;
  readonly total: number;
  /** Подпись перед числами: «Сделано», «Исправлено» */
  readonly label?: string;
}

/** Полоса прогресса с подписью «Сделано 3 из 5 · 60%» */
export function ProgressBar({ done, total, label = "Сделано" }: ProgressBarProps) {
  const value = percentDone(done, total);
  return (
    <section aria-label="Прогресс" className="flex flex-col gap-1.5">
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        className="h-2 overflow-hidden rounded-full bg-raised"
      >
        <div
          className="h-full rounded-full bg-linear-to-r from-success/60 to-success transition-[width] duration-500 ease-spring"
          style={{ width: `${value}%` }}
        />
      </div>
      <p className="text-sm text-muted">
        {label} <b className="text-ink">{done}</b> из {total} · {value}%
      </p>
    </section>
  );
}
