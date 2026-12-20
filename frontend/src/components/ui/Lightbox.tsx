import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { Dialog as RadixDialog } from "radix-ui";
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

import { cn } from "@/lib/cn";
import { wrapIndex } from "@/lib/wrapIndex";

import { IconButton } from "./Button";
import { FOCUS_RING } from "./styles";

/** Сдвиг пальцем, после которого свайп листает картинку, в пикселях */
const SWIPE_PX = 50;
const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };
const CONTROL = "bg-black/55 text-white hover:bg-black/80 hover:text-white";

export interface LightboxSlide {
  /** Ключ слайда, например id файла */
  readonly id: string;
  /** Адрес оригинала: показывается крупно и открывается в новой вкладке */
  readonly src: string;
  readonly alt: string;
  readonly caption?: string | null;
  /** Своё содержимое вместо картинки, например проигрыватель видео */
  readonly content?: ReactNode;
  /** Действия под подписью, например ссылка на день дневника */
  readonly actions?: ReactNode;
}

interface LightboxProps {
  readonly slides: ReadonlyArray<LightboxSlide>;
  /** Открытый слайд; null — просмотрщик закрыт */
  readonly index: number | null;
  readonly onIndexChange: (index: number) => void;
  readonly onClose: () => void;
}

/**
 * Просмотр картинок поверх страницы во весь экран: стрелки на экране и клавиатуре,
 * свайп на телефоне, счётчик и ссылка на оригинал. Esc, крестик и клик по тёмному
 * фону закрывают окно
 */
/** Событие из проигрывателя видео: стрелки и протяжка в нём перематывают, а не листают */
function fromMedia(target: EventTarget): boolean {
  return target instanceof HTMLMediaElement;
}

export function Lightbox({ slides, index, onIndexChange, onClose }: LightboxProps) {
  const position = index === null ? null : Math.min(index, slides.length - 1);
  const slide = position === null ? undefined : slides[position];
  const swipeStart = useRef<number | null>(null);
  // Мышь после протяжки шлёт ещё и click по фону: он не должен закрыть окно
  const swiped = useRef(false);
  const many = slides.length > 1;

  const go = (step: number) => {
    if (position !== null && many) {
      onIndexChange(wrapIndex(position + step, slides.length));
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = ARROW_STEPS[event.key];
    if (step && !fromMedia(event.target)) {
      event.preventDefault();
      // Через портал стрелка дошла бы до карусели, где стоит миниатюра, и листнула её тоже
      event.stopPropagation();
      go(step);
    }
  };

  const handlePointerUp = (event: PointerEvent<HTMLElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    swiped.current = start !== null && Math.abs(event.clientX - start) > SWIPE_PX;
    if (start !== null && swiped.current) {
      go(event.clientX < start ? 1 : -1);
    }
  };

  return (
    <RadixDialog.Root open={slide !== undefined} onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-black/90" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col text-white outline-none"
          onKeyDown={handleKeyDown}
          // Портал не выпускает клики из окна в карточку, внутри которой стоит миниатюра
          onClick={(event) => event.stopPropagation()}
        >
          {slide && position !== null ? (
            <>
              <div className="flex items-center gap-2 p-3">
                <RadixDialog.Title className="min-w-0 flex-1 truncate text-sm text-white/80">
                  {many ? `${position + 1} / ${slides.length}` : slide.alt}
                </RadixDialog.Title>
                <a
                  href={slide.src}
                  target="_blank"
                  rel="noreferrer"
                  title="Открыть оригинал в новой вкладке"
                  aria-label="Открыть оригинал в новой вкладке"
                  className={cn(
                    "inline-flex size-9 items-center justify-center rounded-md",
                    CONTROL,
                    FOCUS_RING,
                  )}
                >
                  <ExternalLink className="size-4" />
                </a>
                <RadixDialog.Close asChild>
                  <IconButton label="Закрыть" className={CONTROL}>
                    <X className="size-5" />
                  </IconButton>
                </RadixDialog.Close>
              </div>
              <div
                className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center px-2 pb-3 md:px-16"
                onClick={(event) => {
                  const background = event.target === event.currentTarget;
                  if (background && !swiped.current) {
                    onClose();
                  }
                  swiped.current = false;
                }}
                onPointerDown={(event) => {
                  swipeStart.current = fromMedia(event.target) ? null : event.clientX;
                }}
                onPointerUp={handlePointerUp}
              >
                {slide.content ?? (
                  <img
                    key={slide.id}
                    src={slide.src}
                    alt={slide.alt}
                    draggable={false}
                    className="max-h-full max-w-full object-contain select-none"
                  />
                )}
                {many ? (
                  <>
                    <IconButton
                      label="Предыдущая картинка"
                      className={cn(CONTROL, "absolute top-1/2 left-2 -translate-y-1/2")}
                      onClick={() => go(-1)}
                    >
                      <ChevronLeft className="size-6" />
                    </IconButton>
                    <IconButton
                      label="Следующая картинка"
                      className={cn(CONTROL, "absolute top-1/2 right-2 -translate-y-1/2")}
                      onClick={() => go(1)}
                    >
                      <ChevronRight className="size-6" />
                    </IconButton>
                    <Neighbours slides={slides} position={position} />
                  </>
                ) : null}
              </div>
              {slide.caption || slide.actions ? (
                <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 p-3 text-center text-sm">
                  {slide.caption ? <p className="text-white/90">{slide.caption}</p> : null}
                  {slide.actions}
                </div>
              ) : null}
            </>
          ) : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** Соседние картинки грузятся заранее, чтобы листание не ждало сети */
function Neighbours({
  slides,
  position,
}: {
  readonly slides: ReadonlyArray<LightboxSlide>;
  readonly position: number;
}) {
  // Из двух картинок предыдущая и следующая совпадают: грузится одна
  const steps = new Set([-1, 1].map((step) => wrapIndex(position + step, slides.length)));
  const neighbours = [...steps]
    .map((index) => slides[index])
    .filter((slide): slide is LightboxSlide => slide?.content === undefined && slide !== undefined);
  return neighbours.map((slide) => (
    <img key={slide.id} src={slide.src} alt="" aria-hidden className="hidden" />
  ));
}
