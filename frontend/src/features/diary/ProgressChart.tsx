import { useState } from "react";

import { cn } from "@/lib/cn";
import { formatShortDay } from "@/lib/dates";

import { changeLabel, formatNumber, formatScalar, type ProgressSeries } from "./templates";

const WIDTH = 320;
const HEIGHT = 120;
const PAD = { top: 12, right: 12, bottom: 20, left: 12 };
const PLOT_WIDTH = WIDTH - PAD.left - PAD.right;
const PLOT_HEIGHT = HEIGHT - PAD.top - PAD.bottom;

/**
 * Динамика числового поля или упражнения: линия по датам записей, точки с подсказкой
 * при наведении, последнее значение и изменение с первого замера в шапке
 */
export function ProgressChart({
  series,
  subject,
  framed = true,
}: {
  readonly series: ProgressSeries;
  /** Чья это динамика, например упражнение: различает графики на одной странице */
  readonly subject?: string;
  /** false — график стоит внутри карточки, и своя рамка ему не нужна */
  readonly framed?: boolean;
}) {
  const { points } = series;
  const name = subject ? `${subject}: ${series.label}` : series.label;
  const [hovered, setHovered] = useState<number | null>(null);
  const last = points.at(-1);
  const values = points.map(({ value }) => value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (index: number) =>
    PAD.left + (points.length > 1 ? (index / (points.length - 1)) * PLOT_WIDTH : PLOT_WIDTH / 2);
  const y = (value: number) => PAD.top + PLOT_HEIGHT - ((value - min) / span) * PLOT_HEIGHT;
  const path = points.map((point, index) => `${index ? "L" : "M"}${x(index)},${y(point.value)}`);
  const active = hovered === null ? undefined : points[hovered];

  return (
    <figure
      aria-label={`Динамика: ${name}`}
      className={cn("flex flex-col gap-2", framed && "rounded-xl border border-line bg-panel p-3")}
    >
      <figcaption className="flex flex-col gap-0.5">
        <span className="truncate text-sm text-muted" title={series.label}>
          {series.label}
        </span>
        {last ? (
          <span className="flex items-baseline gap-2">
            <span className="text-xl font-semibold">{formatScalar(series, last.value)}</span>
            {points.length > 1 ? (
              <span className="text-xs text-muted">{changeLabel(series, points)}</span>
            ) : null}
          </span>
        ) : null}
      </figcaption>
      {points.length ? (
        <div className="relative">
          <svg
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            className="w-full text-accent"
            role="img"
            aria-label={`${name}: от ${formatNumber(min)} до ${formatNumber(max)}`}
            onMouseLeave={() => setHovered(null)}
          >
            <line
              x1={PAD.left}
              x2={WIDTH - PAD.right}
              y1={PAD.top + PLOT_HEIGHT}
              y2={PAD.top + PLOT_HEIGHT}
              className="stroke-line"
              strokeWidth={1}
            />
            {points.length > 1 ? (
              <path
                d={path.join(" ")}
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ) : null}
            {points.map((point, index) => (
              <g key={`${point.date}-${index}`} onMouseEnter={() => setHovered(index)}>
                {/* Невидимая зона наведения больше самой точки */}
                <circle cx={x(index)} cy={y(point.value)} r={12} fill="transparent" />
                <circle
                  cx={x(index)}
                  cy={y(point.value)}
                  r={hovered === index ? 5 : 4}
                  fill="currentColor"
                  className="stroke-panel"
                  strokeWidth={2}
                />
              </g>
            ))}
            <text x={PAD.left} y={HEIGHT - 4} className="fill-faint text-[10px]">
              {formatShortDay(points[0]?.date ?? "")}
            </text>
            {points.length > 1 ? (
              <text
                x={WIDTH - PAD.right}
                y={HEIGHT - 4}
                textAnchor="end"
                className="fill-faint text-[10px]"
              >
                {formatShortDay(last?.date ?? "")}
              </text>
            ) : null}
          </svg>
          {active && hovered !== null ? (
            <span
              role="tooltip"
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-full rounded-md border border-line bg-raised px-2 py-1 text-xs whitespace-nowrap shadow-lg"
              style={{
                left: `${(x(hovered) / WIDTH) * 100}%`,
                top: `${(y(active.value) / HEIGHT) * 100}%`,
              }}
            >
              {formatShortDay(active.date)}: {formatScalar(series, active.value)}
            </span>
          ) : null}
        </div>
      ) : (
        <p className="py-6 text-center text-xs text-muted">Значений пока нет</p>
      )}
    </figure>
  );
}
