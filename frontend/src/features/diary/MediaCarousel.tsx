import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import { IconButton } from "@/components/ui/Button";
import { ZoomLink } from "@/components/ui/ImageLink";
import { Lightbox } from "@/components/ui/Lightbox";
import { cn } from "@/lib/cn";
import { wrapIndex } from "@/lib/wrapIndex";

import type { Photo } from "./api";
import { MediaPreview } from "./MediaPreview";
import { TagLinks, VideoPlayer } from "./PhotoCard";
import { photoSlides } from "./photoSlides";

const ARROW_BUTTON = "absolute top-1/2 -translate-y-1/2 bg-black/55 text-white hover:bg-black/75";

/**
 * Фото и видео записи по одному крупно, с подписью и тегами текущего слайда.
 * Стрелки на экране и на клавиатуре листают по кругу, миниатюры открывают нужный слайд
 */
export function MediaCarousel({
  media,
  startId,
}: {
  readonly media: ReadonlyArray<Photo>;
  /** Фото, с которого открыть карусель, например выбранное в поиске по тегу */
  readonly startId?: string;
}) {
  const [current, setCurrent] = useState(() =>
    Math.max(
      media.findIndex(({ id }) => id === startId),
      0,
    ),
  );
  // Просмотрщик листает ту же позицию, что и карусель: закрыли — карусель на том же фото
  const [zoomed, setZoomed] = useState(false);
  // После удаления файла в редакторе индекс может оказаться за концом списка
  const index = Math.min(current, media.length - 1);
  const slide = media[index];
  if (!slide) {
    return null;
  }
  const many = media.length > 1;
  const go = (step: number) => setCurrent(wrapIndex(index + step, media.length));

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step && many) {
      event.preventDefault();
      go(step);
    }
  };

  return (
    <section
      aria-roledescription="карусель"
      aria-label="Фото и видео записи"
      tabIndex={many ? 0 : undefined}
      className="flex flex-col gap-2 rounded-lg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      onKeyDown={handleKeyDown}
    >
      <figure className="flex flex-col gap-2">
        <div className="relative overflow-hidden rounded-lg bg-black/40">
          {slide.kind === "video" ? (
            // key сбрасывает проигрыватель и признак «не воспроизводится» при смене слайда
            <VideoPlayer key={slide.id} photo={slide} className="max-h-[60vh]" />
          ) : (
            <ZoomLink href={slide.src} onOpen={() => setZoomed(true)}>
              <img
                src={slide.src}
                alt={slide.caption ?? "Фото"}
                className="mx-auto max-h-[60vh] w-full object-contain"
              />
            </ZoomLink>
          )}
          {many ? (
            <>
              <IconButton
                label="Предыдущее фото"
                className={cn(ARROW_BUTTON, "left-2")}
                onClick={() => go(-1)}
              >
                <ChevronLeft className="size-5" />
              </IconButton>
              <IconButton
                label="Следующее фото"
                className={cn(ARROW_BUTTON, "right-2")}
                onClick={() => go(1)}
              >
                <ChevronRight className="size-5" />
              </IconButton>
              <span className="absolute top-2 right-2 rounded-full bg-black/55 px-2 py-0.5 text-xs text-white">
                {index + 1} / {media.length}
              </span>
            </>
          ) : null}
        </div>
        {slide.caption || slide.tags.length ? (
          <figcaption className="flex flex-col gap-1 text-sm">
            {slide.caption ? <span className="text-ink">{slide.caption}</span> : null}
            <TagLinks tags={slide.tags} />
          </figcaption>
        ) : null}
      </figure>
      {many ? (
        <ul aria-label="Миниатюры" className="flex gap-2 overflow-x-auto pb-1">
          {media.map((item, position) => (
            <li key={item.id} className="shrink-0">
              <button
                type="button"
                aria-label={`Слайд ${position + 1}`}
                aria-current={position === index || undefined}
                className={cn(
                  "block size-14 overflow-hidden rounded-md border-2 opacity-70 transition hover:opacity-100",
                  position === index ? "border-accent opacity-100" : "border-transparent",
                )}
                onClick={() => setCurrent(position)}
              >
                <MediaPreview media={item} alt="" className="size-full" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Lightbox
        slides={photoSlides(media)}
        index={zoomed ? index : null}
        onIndexChange={setCurrent}
        onClose={() => setZoomed(false)}
      />
    </section>
  );
}
