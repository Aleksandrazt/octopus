import { ImageOff } from "lucide-react";
import { Link } from "react-router";

import { cn } from "@/lib/cn";

import { imageSrc, type Work } from "./api";
import { coverOf, workByline } from "./options";

interface ArtworkImageProps {
  readonly imageId: string | null;
  readonly alt: string;
  readonly className?: string;
  /** contain показывает работу целиком, cover заполняет рамку */
  readonly fit?: "contain" | "cover";
}

/** Изображение работы; без изображения — пустая рамка со значком */
export function ArtworkImage({ imageId, alt, className, fit = "cover" }: ArtworkImageProps) {
  if (!imageId) {
    return (
      <div
        role="img"
        aria-label={`${alt}: без изображения`}
        className={cn("grid place-items-center bg-panel text-faint", className)}
      >
        <ImageOff className="size-6" />
      </div>
    );
  }
  return (
    <img
      src={imageSrc(imageId)}
      alt={alt}
      loading="lazy"
      className={cn(fit === "cover" ? "object-cover" : "object-contain", className)}
    />
  );
}

/** Подпись к работе, как табличка в музее: название, автор и год */
function Label({ work, className }: { readonly work: Work; readonly className?: string }) {
  const byline = workByline(work);
  return (
    <div className={cn("min-w-0", className)}>
      <p className="truncate font-serif text-base leading-tight font-semibold">{work.title}</p>
      {byline ? <p className="truncate text-sm text-muted">{byline}</p> : null}
    </div>
  );
}

/** Карточка работы в сетке коллекции или зала: обложка в паспарту и табличка */
export function WorkCard({
  work,
  caption,
}: {
  readonly work: Work;
  readonly caption?: string | null;
}) {
  return (
    <li aria-label={work.title}>
      <Link
        to={`/museum/works/${work.id}`}
        className="group flex h-full flex-col gap-2 rounded-xl border border-line bg-panel p-2 pb-3 shadow-sm shadow-black/20 transition duration-300 ease-spring hover:-translate-y-1 hover:border-section-museum/50 hover:shadow-xl hover:shadow-black/40"
      >
        <div className="overflow-hidden rounded-lg bg-black/30 p-2">
          <ArtworkImage
            imageId={coverOf(work)}
            alt={work.title}
            fit="contain"
            className="aspect-[4/5] w-full transition group-hover:scale-[1.02]"
          />
        </div>
        <Label work={work} className="px-1" />
        {caption ? <p className="px-1 text-xs text-muted italic">{caption}</p> : null}
      </Link>
    </li>
  );
}
