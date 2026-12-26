import type { CSSProperties } from "react";

const FLAKE_COUNT = 42;

interface Flake {
  readonly left: number;
  readonly size: number;
  readonly duration: number;
  readonly delay: number;
  readonly drift: number;
  readonly opacity: number;
}

/** Генератор с затравкой: снежинки одинаковы при каждой отрисовке и в тестах */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
}

const random = seededRandom(2027);

const FLAKES: ReadonlyArray<Flake> = Array.from({ length: FLAKE_COUNT }, () => ({
  left: random() * 100,
  size: 2 + random() * 4,
  duration: 10 + random() * 14,
  // Отрицательная задержка: снег уже идёт, когда страница открылась
  delay: -random() * 24,
  drift: (random() - 0.5) * 120,
  opacity: 0.35 + random() * 0.55,
}));

/** Своё смещение по ветру у каждой снежинки: его читает анимация new-year-snow */
type FlakeStyle = CSSProperties & { readonly "--snow-drift": string };

function flakeStyle(flake: Flake): FlakeStyle {
  return {
    left: `${flake.left}%`,
    width: flake.size,
    height: flake.size,
    opacity: flake.opacity,
    animationDuration: `${flake.duration}s`,
    animationDelay: `${flake.delay}s`,
    "--snow-drift": `${flake.drift}px`,
  };
}

/**
 * Снег за содержимым приложения: идёт по фону, а текст, панели и карточки его закрывают,
 * чтобы снежинки не ложились на буквы и кнопки. При «уменьшить движение» снег не идёт
 */
export function Snowfall() {
  return (
    <div
      data-decoration="snowfall"
      aria-hidden
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden motion-reduce:hidden"
    >
      {FLAKES.map((flake, index) => (
        <span
          // Список постоянный: порядок и есть ключ
          key={index}
          className="new-year-snowflake absolute -top-2 rounded-full bg-[light-dark(#8fb3d9,#ffffff)]"
          style={flakeStyle(flake)}
        />
      ))}
    </div>
  );
}
