import { ImagePlus, Trash2 } from "lucide-react";

import { IconButton } from "@/components/ui/Button";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { ImageLink } from "@/components/ui/ImageLink";
import { imagesOnly } from "@/lib/files";

import { imageSrc, type TrackedItem } from "./api";
import { useRemoveImage } from "./hooks";
import { IMAGE_TYPE_LIST, IMAGE_TYPES } from "./itemValues";
import { DASHED_UPLOAD } from "./options";

interface ImagesFieldProps {
  readonly item?: TrackedItem;
  /** Подпись кнопки вместо «Добавить кадры»: выбранные файлы или загрузка */
  readonly pendingLabel?: string;
  readonly onAdd: (files: File[]) => void;
}

/** Сохранённые кадры с удалением и добавление новых кнопкой, перетаскиванием или вставкой */
export function ImagesField({ item, pendingLabel, onAdd }: ImagesFieldProps) {
  const removeImage = useRemoveImage();
  const addFiles = (added: ReadonlyArray<File>) => {
    const images = imagesOnly(added, IMAGE_TYPE_LIST);
    if (images.length) {
      onAdd(images);
    }
  };
  return (
    <FileDropZone pasteAnywhere dropLabel="Отпусти, чтобы добавить кадры" onFiles={addFiles}>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-xs font-medium text-muted">Кадры и скриншоты</legend>
        {item?.images.length ? (
          <ul className="grid grid-cols-4 gap-2">
            {item.images.map((image) => (
              <li key={image.id} className="group relative aspect-video overflow-hidden rounded-md">
                <ImageLink href={imageSrc(image)} className="size-full">
                  <img
                    src={imageSrc(image)}
                    alt={image.caption ?? item.title}
                    className="size-full object-cover"
                  />
                </ImageLink>
                <IconButton
                  label="Удалить кадр"
                  className="absolute top-1 right-1 bg-black/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  onClick={() => removeImage.mutate(image.id)}
                >
                  <Trash2 className="size-3.5" />
                </IconButton>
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
