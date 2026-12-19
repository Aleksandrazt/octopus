const BULB_COLORS = ["#f43f5e", "#facc15", "#4ade80", "#38bdf8"] as const;

/** Ширина одной дуги провода между креплениями */
const SPAN = 40;
const HEIGHT = 26;
/**
 * Дуг с запасом на самую широкую панель (выдвижное меню на планшете). Лишнее справа
 * обрезается: гирлянда всегда тянется на всю ширину и не сжимается
 */
const SPANS = 12;
const WIDTH = SPAN * SPANS;

const SPAN_STARTS = Array.from({ length: SPANS }, (_, index) => index * SPAN);

/** Провод висит дугами между креплениями */
const WIRE = SPAN_STARTS.reduce((path, x) => `${path} Q${x + SPAN / 2} 22 ${x + SPAN} 4`, "M0 4");

/** Три лампочки на дуге: на склонах и в нижней точке */
const BULBS: ReadonlyArray<readonly [number, number]> = SPAN_STARTS.flatMap((x) => [
  [x + 10, 9] as const,
  [x + 20, 13] as const,
  [x + 30, 9] as const,
]);

/** Гирлянда с мигающими лампочками над логотипом боковой панели */
export function Garland() {
  return (
    <svg
      data-decoration="garland"
      aria-hidden
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMinYMin slice"
      className="pointer-events-none -mx-2 -mt-3 mb-1 block h-6.5 w-[calc(100%+1rem)]"
    >
      <path d={WIRE} fill="none" stroke="#3f5a3a" strokeWidth="1.2" />
      {BULBS.map(([x, y], index) => (
        <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
          <rect x="-1.4" y="-1" width="2.8" height="2.4" rx="0.6" fill="#64748b" />
          <ellipse
            className="new-year-bulb"
            cy="4.5"
            rx="2.6"
            ry="3.8"
            fill={BULB_COLORS[index % BULB_COLORS.length]}
            style={{ animationDelay: `${(index % 3) * 0.6}s` }}
          />
        </g>
      ))}
    </svg>
  );
}
