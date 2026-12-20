import { ImagePlus, Trash2, X } from "lucide-react";
import { useRef } from "react";

import { Confirm, IconButton, ImageLink } from "@/components/ui";

import { imageFiles, taskImageSrc } from "./api";
import { useRemoveTaskImage } from "./hooks";

/** Ключ выбранного файла: держится, пока файл в списке, даже если соседей убрали */
const fileKeys = new WeakMap<File, string>();
let lastFileKey = 0;

function fileKey(file: File): string {
  let key = fileKeys.get(file);
  if (!key) {
    lastFileKey += 1;
    key = `file-${lastFileKey}`;
    fileKeys.set(file, key);
  }
  return key;
}

interface PickImagesProps {
  readonly label: string;
  readonly onFiles: (files: File[]) => void;
  readonly disabled?: boolean;
}

/** Кнопка выбора скриншотов с диска */
export function PickImages({ label, onFiles, disabled }: PickImagesProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <IconButton
        label={label}
        size="sm"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <ImagePlus className="size-3.5" />
      </IconButton>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        hidden
        aria-label={label}
        onChange={(event) => {
          const files = imageFiles(event.target.files);
          event.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

/** Скриншоты записи: миниатюры, по нажатию — просмотрщик поверх страницы с листанием */
export function TaskImages({
  images,
  text,
}: {
  readonly images: ReadonlyArray<string>;
  readonly text: string;
}) {
  const remove = useRemoveTaskImage();
  if (images.length === 0) return null;
  const slides = images.map((id, index) => ({
    id,
    src: taskImageSrc(id),
    alt: `Скриншот ${index + 1}`,
  }));
  return (
    <ul aria-label={`Скриншоты: ${text}`} className="mt-1.5 flex flex-wrap gap-1.5">
      {images.map((id, index) => (
        <li key={id} className="group/shot relative">
          <ImageLink href={taskImageSrc(id)} slides={slides} index={index}>
            <img
              src={taskImageSrc(id)}
              alt={`Скриншот ${index + 1}`}
              loading="lazy"
              className="h-16 max-w-28 rounded border border-line object-cover hover:border-accent"
            />
          </ImageLink>
          <span className="absolute -top-1.5 -right-1.5 rounded-full bg-panel opacity-0 group-hover/shot:opacity-100 focus-within:opacity-100">
            <Confirm
              trigger={
                <IconButton
                  label={`Удалить скриншот ${index + 1}`}
                  size="sm"
                  disabled={remove.isPending}
                >
                  <Trash2 className="size-3" />
                </IconButton>
              }
              title="Удалить скриншот?"
              subject={text}
              description={`Скриншот ${index + 1} к этой записи удалится без возможности вернуть.`}
              confirmLabel="Удалить"
              onConfirm={() => remove.mutate(id)}
            />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Скриншоты новой записи до её сохранения */
export function PendingImages({
  files,
  onRemove,
}: {
  readonly files: ReadonlyArray<File>;
  readonly onRemove: (index: number) => void;
}) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Скриншоты новой записи" className="flex w-full flex-wrap gap-1.5">
      {files.map((file, index) => (
        <li
          key={fileKey(file)}
          className="flex items-center gap-1 rounded-md border border-line bg-raised/40 py-0.5 pr-0.5 pl-2 text-xs text-muted"
        >
          Скриншот {index + 1}
          <IconButton
            label={`Убрать скриншот ${index + 1}`}
            size="sm"
            onClick={() => onRemove(index)}
          >
            <X className="size-3" />
          </IconButton>
        </li>
      ))}
    </ul>
  );
}
