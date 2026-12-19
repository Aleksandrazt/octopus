import { cn } from "@/lib/cn";
import { ThemeDecoration } from "@/theme";

/** Рисунок знака лежит в public: тот же файл служит иконкой вкладки браузера */
const BRAND_MARK_SRC = "/favicon.svg";

const SIZES = {
  sm: "size-6",
  md: "size-10",
  lg: "size-16",
} as const;

interface BrandMarkProps {
  readonly size?: keyof typeof SIZES;
  readonly className?: string;
}

/**
 * Знак «Осьминога»: коралловый осьминог на тёмной плитке. Украшение, поэтому без подписи.
 * Тема может надеть на него своё украшение, например новогоднюю шапку
 */
export function BrandMark({ size = "sm", className }: BrandMarkProps) {
  return (
    <span className={cn("relative inline-block shrink-0", SIZES[size], className)}>
      <img
        src={BRAND_MARK_SRC}
        alt=""
        aria-hidden
        draggable={false}
        className="size-full select-none"
      />
      <ThemeDecoration slot="brandMark" />
    </span>
  );
}
