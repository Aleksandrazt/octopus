import { Download, Pencil, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm, Dialog } from "@/components/ui/Dialog";
import { Field, Textarea } from "@/components/ui/Field";

import type { Photo } from "./api";
import { useDeletePhoto, useUpdatePhoto } from "./hooks";
import { MediaPreview } from "./MediaPreview";
import { TagInput } from "./TagInput";

const NOUNS = { photo: "фото", video: "видео" } as const;
const TITLES = { photo: "Фото", video: "Видео" } as const;

/** Фото или видео записи с подписью и тегами; теги ведут в поиск по теме */
export function PhotoCard({ photo }: { readonly photo: Photo }) {
  const [editing, setEditing] = useState(false);
  const remove = useDeletePhoto();
  const noun = NOUNS[photo.kind];
  const label = photo.caption ?? `${TITLES[photo.kind]} без подписи`;

  return (
    <figure className="group relative overflow-hidden rounded-xl border border-line bg-panel">
      <button
        type="button"
        aria-label={`Открыть ${noun}: ${label}`}
        className="block aspect-square w-full"
        onClick={() => setEditing(true)}
      >
        <MediaPreview media={photo} alt={label} className="size-full" />
      </button>
      <span className="absolute top-1.5 right-1.5 flex gap-1 opacity-100 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        <IconButton
          label={`Изменить ${noun}`}
          className="bg-black/60 text-white"
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-3.5" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label={`Удалить ${noun}`} className="bg-black/60 text-white">
              <Trash2 className="size-3.5" />
            </IconButton>
          }
          title={`Удалить ${noun}?`}
          description="Файл будет удалён из дневника без возможности восстановления."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(photo.id)}
        />
      </span>
      {photo.caption || photo.tags.length ? (
        <figcaption className="flex flex-col gap-1 p-2 text-xs">
          {photo.caption ? <span className="line-clamp-2 text-ink">{photo.caption}</span> : null}
          {photo.tags.length ? (
            <span className="flex flex-wrap gap-1">
              {photo.tags.map((tag) => (
                <Link
                  key={tag}
                  to={`/diary/photos/${encodeURIComponent(tag)}`}
                  className="text-rose-300 hover:underline"
                >
                  #{tag}
                </Link>
              ))}
            </span>
          ) : null}
        </figcaption>
      ) : null}
      {editing ? <PhotoDialog photo={photo} onClose={() => setEditing(false)} /> : null}
    </figure>
  );
}

/** Фото крупно или проигрыватель видео и правка подписи и тегов */
function PhotoDialog({ photo, onClose }: { readonly photo: Photo; readonly onClose: () => void }) {
  const [caption, setCaption] = useState(photo.caption ?? "");
  const [tags, setTags] = useState<string[]>(photo.tags);
  const update = useUpdatePhoto(photo.id);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Тег, набранный без Enter, добавляет потеря фокуса полем ещё до нажатия «Сохранить»
    update.mutate({ caption: caption.trim() || null, tags }, { onSuccess: onClose });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={TITLES[photo.kind]}
      description={photo.caption ?? undefined}
    >
      {photo.kind === "video" ? (
        <VideoPlayer photo={photo} />
      ) : (
        <img
          src={photo.src}
          alt={photo.caption ?? "Фото"}
          className="mb-5 max-h-[50vh] w-full rounded-lg object-contain"
        />
      )}
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <Field label="Подпись">
          {(control) => (
            <Textarea
              {...control}
              value={caption}
              maxLength={2000}
              onChange={(event) => setCaption(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Теги"
          hint={`По тегу ${NOUNS[photo.kind]} находится во вкладке «Фото по тегам»`}
        >
          {(control) => <TagInput control={control} value={tags} onChange={setTags} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={update.isPending}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Проигрыватель с перемоткой. Видео HEVC с iPhone Chrome на Windows часто не показывает:
 * тогда файл остаётся в дневнике, и его можно скачать
 */
function VideoPlayer({ photo }: { readonly photo: Photo }) {
  const [unplayable, setUnplayable] = useState(false);
  if (unplayable) {
    return (
      <div
        role="alert"
        className="mb-5 flex flex-col items-start gap-3 rounded-lg bg-raised p-4 text-sm"
      >
        <p>
          Браузер не может воспроизвести это видео. Так бывает с роликами iPhone в формате HEVC:
          чтобы новые видео открывались везде, включи «Наиболее совместимый» в Настройки → Камера →
          Форматы.
        </p>
        <a
          href={photo.src}
          download
          className="inline-flex items-center gap-1.5 text-rose-300 hover:underline"
        >
          <Download className="size-4" />
          Скачать видео
        </a>
      </div>
    );
  }
  return (
    <video
      src={photo.src}
      controls
      playsInline
      preload="metadata"
      aria-label={photo.caption ?? "Видео"}
      className="mb-5 max-h-[50vh] w-full rounded-lg bg-black"
      onError={() => setUnplayable(true)}
    />
  );
}
