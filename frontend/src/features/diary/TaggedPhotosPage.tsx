import { Tags } from "lucide-react";
import { Link, useParams } from "react-router";

import { cn } from "@/lib/cn";

import { formatShortDay } from "./dates";
import { DiaryLayout } from "./DiaryLayout";
import { usePhotosWithTag, useTags } from "./hooks";
import { MediaPreview } from "./MediaPreview";

/** Облако тегов и фото выбранной темы со ссылкой на день каждого фото */
export function TaggedPhotosPage() {
  const { tag } = useParams();
  return (
    <DiaryLayout>
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
        <h1 className="text-2xl font-bold tracking-tight">{tag ? `#${tag}` : "Фото по тегам"}</h1>
        <TagCloud selected={tag} />
        {tag ? <TaggedPhotos tag={tag} /> : null}
      </div>
    </DiaryLayout>
  );
}

function TagCloud({ selected }: { readonly selected: string | undefined }) {
  const { data: tags, isPending, isError, error } = useTags();
  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return (
      <p role="alert" className="text-red-300">
        Не удалось загрузить теги: {error.message}
      </p>
    );
  }
  if (!tags.length) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line px-6 py-12 text-center">
        <Tags className="size-10 text-faint" />
        <p className="max-w-sm text-sm text-muted">
          Тегов пока нет. Открой фото в любом дне и добавь теги — например, «море» или «семья».
        </p>
      </div>
    );
  }
  return (
    <ul aria-label="Теги" className="flex flex-wrap gap-2">
      {tags.map(({ name, count }) => (
        <li key={name}>
          <Link
            to={`/diary/photos/${encodeURIComponent(name)}`}
            aria-current={name === selected ? "page" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm text-muted hover:border-rose-400/60 hover:text-ink",
              name === selected && "border-rose-400 bg-rose-500/15 text-rose-100",
            )}
          >
            #{name}
            <span className="text-xs text-faint">{count}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function TaggedPhotos({ tag }: { readonly tag: string }) {
  const { data: photos, isPending, isError, error } = usePhotosWithTag(tag);
  if (isPending) {
    return <p className="text-muted">Загрузка…</p>;
  }
  if (isError) {
    return (
      <p role="alert" className="text-red-300">
        Не удалось найти фото: {error.message}
      </p>
    );
  }
  if (!photos.length) {
    return <p className="text-muted">С тегом #{tag} фото нет.</p>;
  }
  return (
    <ul
      aria-label={`Фото с тегом ${tag}`}
      className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
    >
      {photos.map((photo) => (
        <li key={photo.id}>
          <Link
            to={`/diary/day/${photo.entryDate}`}
            aria-label={`${formatShortDay(photo.entryDate)}: ${photo.caption ?? (photo.kind === "video" ? "видео" : "фото")}`}
            className="group block overflow-hidden rounded-xl border border-line bg-panel hover:border-rose-400/60"
          >
            <MediaPreview
              media={photo}
              alt={photo.caption ?? ""}
              className="aspect-square w-full"
            />
            <span className="block p-2 text-xs">
              <span className="block text-rose-300">{formatShortDay(photo.entryDate)}</span>
              {photo.caption ? (
                <span className="line-clamp-1 text-ink">{photo.caption}</span>
              ) : null}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
