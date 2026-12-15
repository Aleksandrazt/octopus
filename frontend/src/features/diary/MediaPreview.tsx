import { Play } from "lucide-react";

import { cn } from "@/lib/cn";

import type { Photo } from "./api";

/**
 * Миниатюра вложения. У видео браузер сам показывает кадр с первой десятой секунды:
 * для этого достаточно загрузить метаданные, весь файл не скачивается
 */
export function MediaPreview({
  media,
  alt,
  className,
}: {
  readonly media: Photo;
  readonly alt: string;
  readonly className?: string;
}) {
  if (media.kind === "photo") {
    return (
      <img src={media.src} alt={alt} loading="lazy" className={cn("object-cover", className)} />
    );
  }
  return (
    <span className={cn("relative block", className)}>
      <video
        src={`${media.src}#t=0.1`}
        preload="metadata"
        muted
        playsInline
        aria-label={alt}
        className="size-full bg-black object-cover"
      />
      <span className="absolute inset-0 flex items-center justify-center">
        <span className="flex size-9 items-center justify-center rounded-full bg-black/60 text-white">
          <Play className="size-4 translate-x-px fill-current" />
        </span>
      </span>
    </span>
  );
}
