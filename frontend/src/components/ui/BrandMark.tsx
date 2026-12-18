import { cn } from "@/lib/cn";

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

/** Знак «Осьминога»: коралловый осьминог на тёмной плитке. Украшение, поэтому без подписи */
export function BrandMark({ size = "sm", className }: BrandMarkProps) {
  return (
    <img
      src={BRAND_MARK_SRC}
      alt=""
      aria-hidden
      draggable={false}
      className={cn("shrink-0 select-none", SIZES[size], className)}
    />
  );
}
