import { useState, type ComponentProps, type MouseEvent } from "react";

import { cn } from "@/lib/cn";

import { Lightbox, type LightboxSlide } from "./Lightbox";
import { FOCUS_RING } from "./styles";

interface ZoomLinkProps extends Omit<ComponentProps<"a">, "target" | "rel" | "onClick"> {
  /** Адрес оригинала картинки */
  readonly href: string;
  /** Обычный клик: открыть просмотрщик */
  readonly onOpen: () => void;
}

/** Клик с модификатором или не левой кнопкой браузер обрабатывает сам: новая вкладка, окно */
function opensElsewhere(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey;
}

/**
 * Миниатюра-ссылка на оригинал. Обычный клик зовёт onOpen, а Ctrl+клик и средняя кнопка
 * по-прежнему открывают оригинал в новой вкладке. Подпись ссылки берётся из alt миниатюры.
 * Нужна разделу, который держит просмотрщик сам, например карусели
 */
export function ZoomLink({
  className,
  title = "Открыть во весь размер",
  onOpen,
  ...props
}: ZoomLinkProps) {
  return (
    <a
      target="_blank"
      rel="noreferrer"
      title={title}
      className={cn("block cursor-zoom-in rounded-[inherit]", FOCUS_RING, className)}
      onClick={(event) => {
        if (!opensElsewhere(event)) {
          event.preventDefault();
          onOpen();
        }
      }}
      {...props}
    />
  );
}

interface ImageLinkProps extends Omit<ZoomLinkProps, "onOpen"> {
  /** Все картинки, которые листаются в просмотрщике; без них показывается одна href */
  readonly slides?: ReadonlyArray<LightboxSlide>;
  /** Место этой картинки в slides */
  readonly index?: number;
  /** Подпись одиночной картинки в просмотрщике, когда slides не переданы */
  readonly alt?: string;
}

/**
 * Картинка-ссылка на оригинал со своим просмотрщиком поверх страницы, где картинки
 * листаются
 */
export function ImageLink({ href, slides, index = 0, alt = "Картинка", ...props }: ImageLinkProps) {
  const [shown, setShown] = useState<number | null>(null);
  const gallery = slides ?? [{ id: href, src: href, alt }];
  return (
    <>
      <ZoomLink href={href} onOpen={() => setShown(index)} {...props} />
      <Lightbox
        slides={gallery}
        index={shown}
        onIndexChange={setShown}
        onClose={() => setShown(null)}
      />
    </>
  );
}
