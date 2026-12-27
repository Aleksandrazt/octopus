import { ImagePlus, Trash2 } from "lucide-react";

import { IconButton } from "@/components/ui/Button";
import { CoverBadge, MakeCoverButton } from "@/components/ui/Cover";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { ImageLink } from "@/components/ui/ImageLink";
import { imagesOnly } from "@/lib/files";

import { imageSrc, type TrackedItem } from "./api";
import { useMakeImageCover, useRemoveImage } from "./hooks";
import { IMAGE_TYPE_LIST, IMAGE_TYPES } from "./itemValues";
import { DASHED_UPLOAD } from "./options";

interface ImagesFieldProps {
  readonly item?: TrackedItem;
  /** Подпись кнопки вместо «Добавить кадры»: выбранные файлы или загрузка */
  readonly pendingLabel?: string;
  readonly onAdd: (files: File[]) => void;
}

/**
 * Сохранённые кадры с удалением и выбором обложки, добавление новых кнопкой,
 * перетаскиванием или вставкой. Обложка карточки — первый кадр
 */
export function ImagesField({ item, pendingLabel, onAdd }: ImagesFieldProps) {
  const removeImage = useRemoveImage();
  const makeCover = useMakeImageCover();
  const addFiles = (added: ReadonlyArray<File>) => {
    const images = imagesOnly(added, IMAGE_TYPE_LIST);
    if (images.length) {
      onAdd(images);
    }
  };
  const slides = (item?.images ?? []).map((image) => ({
    id: image.id,
    src: imageSrc(image),
    alt: image.caption ?? item?.title ?? "Кадр",
    caption: image.caption,
  }));
  return (
    <FileDropZone pasteAnywhere dropLabel="Отпусти, чтобы добавить кадры" onFiles={addFiles}>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-xs font-medium text-muted">Кадры и скриншоты</legend>
        {item?.images.length ? (
          <ul className="grid grid-cols-4 gap-2">
            {item.images.map((image, index) => (
              <li key={image.id} className="flex min-w-0 flex-col gap-1">
                <div className="group relative aspect-video overflow-hidden rounded-md">
                  <ImageLink
                    href={imageSrc(image)}
                    slides={slides}
                    index={index}
                    className="size-full"
                  >
                    <img
                      src={imageSrc(image)}
                      alt={image.caption ?? item.title}
                      className="size-full object-cover"
                    />
                  </ImageLink>
                  {index === 0 && item.images.length > 1 ? <CoverBadge /> : null}
                  <span className="absolute top-1 right-1 flex gap-1 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                    {index === 0 ? null : (
                      <MakeCoverButton
                        disabled={makeCover.isPending}
                        onClick={() => makeCover.mutate(image.id)}
                      />
                    )}
                    <IconButton
                      label="Удалить кадр"
                      size="sm"
                      className="bg-black/60 text-white"
                      onClick={() => removeImage.mutate(image.id)}
                    >
                      <Trash2 className="size-3" />
                    </IconButton>
                  </span>
                </div>
                {image.caption ? (
                  <span title={image.caption} className="truncate text-xs text-muted">
                    {image.caption}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
        <label className={DASHED_UPLOAD}>
          <ImagePlus className="size-4" />
          {pendingLabel ?? "Добавить кадры"}
          <input
            type="file"
            accept={IMAGE_TYPES}
            multiple
            aria-label="Добавить кадры"
            className="sr-only"
            onChange={(event) => {
              addFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </label>
        <DropHint />
      </fieldset>
    </FileDropZone>
  );
}
