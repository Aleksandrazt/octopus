import { ImagePlus, Star, Trash2 } from "lucide-react";
import { useId, useState } from "react";

import { buttonClassName, IconButton, ImageLink } from "@/components/ui";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { cn } from "@/lib/cn";

import { imageSrc, type Work, type WorkImage } from "./api";
import { ArtworkImage } from "./Artwork";
import { useAddImages, useDeleteImage, useMakeCover } from "./hooks";
import { IMAGE_TYPES } from "./options";

interface GalleryProps {
  readonly work: Work;
  /** Открыто окно правки: вставку принимает оно, иначе картинка загрузилась бы дважды */
  readonly pasteDisabled: boolean;
}

/**
 * Изображение крупно и полоса миниатюр: обложка, детали, табличка. Новые изображения
 * выбираются кнопкой, перетаскиваются на галерею или вставляются из буфера
 */
export function Gallery({ work, pasteDisabled }: GalleryProps) {
  const { addFiles, isPending } = useAddImages(work.id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = work.images.find((image) => image.id === selectedId) ?? work.images[0];
  const slides = work.images.map((image) => ({
    id: image.id,
    src: imageSrc(image.id),
    alt: image.caption ?? work.title,
    caption: image.caption,
  }));
  const shown = (
    <ArtworkImage
      imageId={selected?.id ?? null}
      alt={selected?.caption ?? work.title}
      fit="contain"
      className="max-h-[70vh] min-h-64 w-full"
    />
  );
  return (
    <section aria-label="Изображения">
      <FileDropZone
        pasteAnywhere
        disabled={pasteDisabled}
        dropLabel="Отпусти, чтобы добавить изображения"
        className="flex flex-col gap-3"
        onFiles={addFiles}
      >
        <figure className="rounded-xl border border-line bg-black/40 p-4">
          {/* Изображение открывается в просмотрщике во весь размер; пустая рамка — нет */}
          {selected ? (
            <ImageLink
              href={imageSrc(selected.id)}
              slides={slides}
              index={work.images.indexOf(selected)}
            >
              {shown}
            </ImageLink>
          ) : (
            shown
          )}
          {selected?.caption ? (
            <figcaption className="mt-2 text-center text-sm text-muted">
              {selected.caption}
            </figcaption>
          ) : null}
        </figure>
        <ul className="flex flex-wrap gap-2">
          {work.images.map((image, index) => (
            <Thumbnail
              key={image.id}
              image={image}
              isCover={index === 0}
              selected={image.id === selected?.id}
              onSelect={() => setSelectedId(image.id)}
            />
          ))}
          <li>
            <AddImages pending={isPending} onFiles={addFiles} />
          </li>
        </ul>
        <DropHint />
      </FileDropZone>
    </section>
  );
}

interface ThumbnailProps {
  readonly image: WorkImage;
  readonly isCover: boolean;
  readonly selected: boolean;
  readonly onSelect: () => void;
}

function Thumbnail({ image, isCover, selected, onSelect }: ThumbnailProps) {
  const makeCover = useMakeCover();
  const remove = useDeleteImage();
  const label = image.caption ?? (isCover ? "Обложка" : "Изображение");
  return (
    <li className="group relative">
      <button
        type="button"
        aria-label={`Показать: ${label}`}
        aria-pressed={selected}
        onClick={onSelect}
        className={cn(
          "block size-20 overflow-hidden rounded-lg border-2 border-transparent",
          selected && "border-section-museum",
        )}
      >
        <ArtworkImage imageId={image.id} alt={label} className="size-full" />
      </button>
      <span className="absolute top-1 right-1 flex gap-0.5 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        {isCover ? null : (
          <IconButton
            label="Сделать обложкой"
            size="sm"
            className="bg-black/60 text-white"
            onClick={() => makeCover.mutate(image.id)}
          >
            <Star className="size-3" />
          </IconButton>
        )}
        <IconButton
          label="Удалить изображение"
          size="sm"
          className="bg-black/60 text-white"
          onClick={() => remove.mutate(image.id)}
        >
          <Trash2 className="size-3" />
        </IconButton>
      </span>
    </li>
  );
}

interface AddImagesProps {
  readonly pending: boolean;
  readonly onFiles: (files: File[]) => void;
}

function AddImages({ pending, onFiles }: AddImagesProps) {
  const inputId = useId();
  return (
    <label
      htmlFor={inputId}
      className={cn(
        buttonClassName({}),
        "size-20 cursor-pointer flex-col justify-center text-xs",
        pending && "opacity-60",
      )}
    >
      <ImagePlus className="size-5" />
      {pending ? "Загрузка…" : "Добавить"}
      <input
        id={inputId}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        multiple
        className="sr-only"
        aria-label="Добавить изображения"
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          onFiles(files);
        }}
      />
    </label>
  );
}
