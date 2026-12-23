import { Paperclip } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ImageLink } from "@/components/ui";

import { commentFileSrc, type CommentFile } from "./api";

/** Битрикс24 ограничивает частоту запросов: картинка, не попавшая в лимит, грузится ещё раз */
const MAX_RETRIES = 1;
const RETRY_DELAY_MS = 2000;

/** Вложения комментария: картинки миниатюрами с просмотрщиком, остальные файлы ссылками */
export function CommentFiles({ files }: { readonly files: ReadonlyArray<CommentFile> }) {
  // Картинку, которую браузер не показал, например HEIC, всё равно можно скачать
  const [broken, setBroken] = useState<ReadonlySet<number>>(new Set());
  if (!files.length) return null;
  const images = files.filter((file) => file.isImage && !broken.has(file.id));
  const others = files.filter((file) => !images.includes(file));
  const slides = images.map((file) => ({
    id: String(file.id),
    src: commentFileSrc(file.id),
    alt: file.name,
  }));

  return (
    <ul aria-label="Вложения" className="mt-2 flex flex-wrap items-center gap-2">
      {images.map((file, index) => (
        <li key={file.id}>
          <ImageLink href={commentFileSrc(file.id)} slides={slides} index={index} title={file.name}>
            <Thumbnail
              file={file}
              onBroken={() => setBroken((current) => new Set(current).add(file.id))}
            />
          </ImageLink>
        </li>
      ))}
      {others.map((file) => (
        <li key={file.id} className="min-w-0">
          <a
            href={commentFileSrc(file.id)}
            download={file.name}
            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-line px-2 py-1 text-xs text-accent hover:border-accent"
          >
            <Paperclip className="size-3.5 shrink-0" />
            <span className="truncate">{file.name}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

interface ThumbnailProps {
  readonly file: CommentFile;
  /** Картинка не показалась и после повтора */
  readonly onBroken: () => void;
}

function Thumbnail({ file, onBroken }: ThumbnailProps) {
  const [attempt, setAttempt] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const handleError = () => {
    if (attempt < MAX_RETRIES) {
      timer.current = setTimeout(() => setAttempt(attempt + 1), RETRY_DELAY_MS);
    } else {
      onBroken();
    }
  };

  return (
    <img
      // Новый key создаёт элемент заново, и браузер повторяет запрос
      key={attempt}
      src={commentFileSrc(file.id)}
      alt={file.name}
      loading="lazy"
      onError={handleError}
      className="h-28 max-w-56 min-w-16 rounded-md border border-line object-cover hover:border-accent"
    />
  );
}
