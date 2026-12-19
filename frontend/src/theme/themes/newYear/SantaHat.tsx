import { useId } from "react";

/**
 * Шапка Деда Мороза на голове осьминога. Размер и место заданы в долях знака,
 * поэтому шапка подходит и маленькому знаку в боковой панели, и большому на главной
 */
export function SantaHat() {
  // Знаков на странице несколько: у каждого градиента свой id
  const clothId = useId();
  return (
    <svg
      data-decoration="santa-hat"
      aria-hidden
      viewBox="0 0 64 48"
      className="pointer-events-none absolute -top-[46%] left-[6%] w-[80%] -rotate-12 drop-shadow-sm"
    >
      <defs>
        <linearGradient id={clothId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f43f5e" />
          <stop offset="1" stopColor="#9f1239" />
        </linearGradient>
      </defs>
      <path
        d="M10 38 C12 22 24 8 40 6 C50 5 57 10 58 18 C52 14 46 15 44 20 C42 26 48 33 54 38 Z"
        fill={`url(#${clothId})`}
      />
      <path
        d="M20 30 C24 20 31 13 40 10"
        fill="none"
        stroke="#fff"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.35"
      />
      <rect x="5" y="33" width="54" height="11" rx="5.5" fill="#f8fafc" />
      <rect x="5" y="39" width="54" height="5" rx="2.5" fill="#cbd5e1" opacity="0.6" />
      <circle cx="58" cy="19" r="5.5" fill="#f8fafc" />
      <circle cx="59.5" cy="20.5" r="2.5" fill="#cbd5e1" opacity="0.6" />
    </svg>
  );
}
