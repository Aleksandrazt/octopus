import { Tags } from "lucide-react";
import { Link, useParams } from "react-router";

import { EmptyState, InlineNotice, PageTitle } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatShortDay } from "@/lib/dates";

import { DiaryLayout } from "./DiaryLayout";
import { usePhotosWithTag, useTags } from "./hooks";
import { MediaPreview } from "./MediaPreview";

/** Облако тегов и фото выбранной темы со ссылкой на день каждого фото */
export function TaggedPhotosPage() {
  const { tag } = useParams();
  return (
    <DiaryLayout>
      <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 md:px-8">
        <PageTitle>{tag ? `#${tag}` : "Фото по тегам"}</PageTitle>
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
    return <InlineNotice>Не удалось загрузить теги: {error.message}</InlineNotice>;
  }
  if (!tags.length) {
    return (
      <EmptyState icon={Tags}>
        Тегов пока нет. Открой фото в любом дне и добавь теги — например, «море» или «семья».
      </EmptyState>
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
              "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm text-muted hover:border-section-diary/60 hover:text-ink",
              name === selected && "border-section-diary bg-section-diary-deep/15 text-ink",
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
    return <InlineNotice>Не удалось найти фото: {error.message}</InlineNotice>;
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
            className="group block overflow-hidden rounded-xl border border-line bg-panel hover:border-section-diary/60"
          >
            <MediaPreview
              media={photo}
              alt={photo.caption ?? ""}
              className="aspect-square w-full"
            />
            <span className="block p-2 text-xs">
              <span className="block text-section-diary">{formatShortDay(photo.entryDate)}</span>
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
