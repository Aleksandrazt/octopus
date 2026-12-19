import type { ComponentProps } from "react";

import { cn } from "@/lib/cn";

import { FOCUS_RING } from "./styles";

interface ImageLinkProps extends Omit<ComponentProps<"a">, "target" | "rel"> {
  /** Адрес оригинала картинки */
  readonly href: string;
}

/**
 * Картинка-ссылка на оригинал: открывает его отдельно, в новой вкладке, во весь размер.
 * Внутрь кладётся миниатюра или крупный показ, а подпись ссылки берётся из её alt
 */
export function ImageLink({
  className,
  title = "Открыть во весь размер",
  ...props
}: ImageLinkProps) {
  return (
    <a
      target="_blank"
      rel="noreferrer"
      title={title}
      className={cn("block cursor-zoom-in rounded-[inherit]", FOCUS_RING, className)}
      {...props}
    />
  );
}
