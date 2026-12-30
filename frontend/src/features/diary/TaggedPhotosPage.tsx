import { NotebookPen, Tags } from "lucide-react";
import { Link, useParams } from "react-router";

import { Slot } from "@/app/Slot";
import type { DatedImage } from "@/app/slotRegistry";
import {
  EmptyState,
  ImageLink,
  InlineNotice,
  PageTitle,
  TagMenu,
  LoadingNote,
  type TagCount,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { entryLink } from "@/lib/diaryEntryLink";
import { formatShortDay } from "@/lib/dates";

import { diaryApi, type FoundPhoto } from "./api";
import { DiaryLayout } from "./DiaryLayout";
import { usePhotosWithTag, useRefreshDiary, useTags } from "./hooks";
import { MediaPreview } from "./MediaPreview";
import { photoSlides } from "./photoSlides";

/** Сколько частых тегов видно в облаке; остальные — в меню поверх страницы */
const FREQUENT_TAGS = 20;

/** Таблетка облака: тег или кнопка «Ещё» */
const TAG_PILL =
  "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm text-muted hover:border-section-diary/60 hover:text-ink";
const TAG_CURRENT = "border-section-diary bg-section-diary-deep/15 text-ink";

/**
 * Облако тегов и фото выбранной темы. Фото открывается в просмотрщике, а уже оттуда
 * кнопка ведёт к записи с ним
 */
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
    return <LoadingNote className="h-9" />;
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
  const frequent = tags.slice(0, FREQUENT_TAGS);
  const rest = tags.slice(FREQUENT_TAGS);
  const rare = rest.find(({ name }) => name === selected);
  return (
    <ul aria-label="Теги" className="flex flex-wrap items-center gap-1.5">
      {frequent.map((tag) => (
        <li key={tag.name}>
          <TagLink tag={tag} current={tag.name === selected} />
        </li>
      ))}
      {rest.length ? (
        <li>
          {/* Редкий выбранный тег виден на самой кнопке: строки облака не перестраиваются */}
          <TagMenu
            label={`Ещё ${rest.length}`}
            triggerClassName={cn(
              TAG_PILL,
              "h-auto flex-none bg-transparent @2xl:w-auto",
              rare && TAG_CURRENT,
            )}
            tags={rest}
            selected={rare?.name}
            renderTag={(tag, current) => <TagLink tag={tag} current={current} />}
          />
        </li>
      ) : null}
    </ul>
  );
}

/** Тег облака; повторное нажатие на выбранный снимает отбор */
function TagLink({ tag, current }: { readonly tag: TagCount; readonly current: boolean }) {
  return (
    <Link
      to={current ? "/diary/photos" : `/diary/photos/${encodeURIComponent(tag.name)}`}
      aria-current={current ? "page" : undefined}
      className={cn(TAG_PILL, current && TAG_CURRENT)}
    >
      #{tag.name}
      <span className="text-xs text-faint">{tag.count}</span>
    </Link>
  );
}

/** Фото для других разделов: видео они не принимают */
function sharedPhotos(photos: ReadonlyArray<FoundPhoto>): DatedImage[] {
  return photos
    .filter((photo) => photo.kind === "photo")
    .map((photo) => ({
      id: photo.id,
      src: photo.src,
      contentType: photo.contentType,
      caption: photo.caption ?? "",
      sourceKey: `diary:${photo.id}`,
      day: photo.entryDate,
    }));
}

function TaggedPhotos({ tag }: { readonly tag: string }) {
  const { data: photos, isPending, isError, error } = usePhotosWithTag(tag);
  const refresh = useRefreshDiary();
  if (isPending) {
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось найти фото: {error.message}</InlineNotice>;
  }
  if (!photos.length) {
    return <p className="text-muted">С тегом #{tag} фото нет.</p>;
  }
  const slides = photoSlides(photos, (photo) => <EntryPhotoLink photo={photo} />);
  return (
    <>
      <div className="flex flex-wrap gap-2 empty:hidden">
        <Slot
          name="diaryTaggedPhotosActions"
          props={{
            tag,
            photos: sharedPhotos(photos),
            removePhoto: (id) => diaryApi.deletePhoto(id),
            refresh,
          }}
        />
      </div>
      <ul
        aria-label={`Фото с тегом ${tag}`}
        className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
      >
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <ImageLink
              href={photo.src}
              slides={slides}
              index={index}
              title="Открыть"
              aria-label={`${formatShortDay(photo.entryDate)}: ${photo.caption ?? (photo.kind === "video" ? "видео" : "фото")}`}
              className="group overflow-hidden rounded-xl border border-line bg-panel hover:border-section-diary/60"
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
            </ImageLink>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Переход из просмотрщика к записи, в которой лежит фото */
function EntryPhotoLink({ photo }: { readonly photo: FoundPhoto }) {
  return (
    <Link
      to={entryLink({ id: photo.entryId, date: photo.entryDate }, photo.id)}
      className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-1.5 text-white hover:bg-white/20"
    >
      <NotebookPen className="size-4" />
      Перейти к записи · {formatShortDay(photo.entryDate)}
    </Link>
  );
}
