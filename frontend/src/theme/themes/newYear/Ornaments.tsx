import type { CSSProperties } from "react";

interface Ornament {
  /** Место по горизонтали, % ширины обложки */
  readonly left: number;
  /** Длина нити, % высоты обложки */
  readonly thread: number;
  readonly size: number;
  readonly color: string;
}

const ORNAMENTS: ReadonlyArray<Ornament> = [
  { left: 8, thread: 22, size: 22, color: "#e11d48" },
  { left: 21, thread: 42, size: 16, color: "#facc15" },
  { left: 63, thread: 30, size: 20, color: "#38bdf8" },
  { left: 76, thread: 50, size: 26, color: "#e11d48" },
  { left: 90, thread: 18, size: 18, color: "#4ade80" },
];

function ornamentStyle({ left, thread }: Ornament, index: number): CSSProperties {
  return { left: `${left}%`, height: `${thread}%`, animationDelay: `${index * -0.9}s` };
}

/** Ёлочные шары на нитях и сугробы внизу обложки главной страницы */
export function Ornaments() {
  return (
    <div data-decoration="ornaments" aria-hidden className="pointer-events-none absolute inset-0">
      {ORNAMENTS.map((ornament, index) => (
        <div
          key={ornament.left}
          className="new-year-ornament absolute top-0 flex flex-col items-center"
          style={ornamentStyle(ornament, index)}
        >
          <span className="w-px flex-1 bg-white/40" />
          <span className="h-1.5 w-2 rounded-t-sm bg-slate-300" />
          <span
            className="rounded-full shadow-lg"
            style={{
              width: ornament.size,
              height: ornament.size,
              background: `radial-gradient(circle at 35% 30%, #ffffffcc 0 12%, ${ornament.color} 45%, #00000066 100%)`,
            }}
          />
        </div>
      ))}
      <svg
        viewBox="0 0 400 40"
        preserveAspectRatio="none"
        className="absolute inset-x-0 bottom-0 h-1/4 w-full"
      >
        <path
          d="M0 40 L0 26 Q60 8 130 22 Q200 36 260 18 Q330 2 400 20 L400 40 Z"
          fill="#e2e8f0"
          opacity="0.18"
        />
        <path
          d="M0 40 L0 32 Q90 18 180 30 Q260 40 330 26 Q370 20 400 28 L400 40 Z"
          fill="#f8fafc"
          opacity="0.28"
        />
      </svg>
    </div>
  );
}
