/**
 * Токены темы — имена CSS-переменных, из которых Tailwind строит классы цветов
 * (bg-panel, text-warning, border-section-diary/40). Значения базовой темы лежат в блоке
 * @theme файла src/index.css, а темы переопределяют их на элементе html.
 * Новый токен добавляется в оба места: тест tokens.test.ts сверяет списки
 */

/** Поверхности, текст и акцент интерфейса */
const SURFACE_TOKENS = [
  "canvas",
  "sidebar",
  "panel",
  "raised",
  "line",
  "ink",
  "muted",
  "faint",
  "accent",
  // Текст и значки поверх заливки accent
  "on-accent",
] as const;

/** Смысловые цвета состояний и общих смыслов */
const SEMANTIC_TOKENS = [
  "success",
  "warning",
  "danger",
  "danger-strong",
  "info",
  // Цитаты: рамка и значок
  "quote",
  // Оценки и звёзды
  "rating",
] as const;

/** Пятна обложки главной страницы */
const COVER_TOKENS = ["cover-a", "cover-b", "cover-c"] as const;

/**
 * Разделы приложения: у каждого светлый цвет для текста и рамок и глубокий — для конца
 * градиента плитки. Список совпадает с SECTION_IDS в src/app/sections.ts
 */
export const SECTION_ACCENTS = [
  "development",
  "projects",
  "planner",
  "notes",
  "diary",
  "museum",
  "moodboards",
  "care",
  "media",
  "tracker",
  "wishlist",
  "credentials",
  "center",
] as const;

export type SectionAccent = (typeof SECTION_ACCENTS)[number];

const SECTION_TOKENS = SECTION_ACCENTS.flatMap(
  (id) => [`section-${id}`, `section-${id}-deep`] as const,
);

export const THEME_TOKENS = [
  ...SURFACE_TOKENS,
  ...SEMANTIC_TOKENS,
  ...COVER_TOKENS,
  ...SECTION_TOKENS,
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];

/** Имя CSS-переменной токена: canvas → --color-canvas */
export function tokenVariable(token: ThemeToken): string {
  return `--color-${token}`;
}
