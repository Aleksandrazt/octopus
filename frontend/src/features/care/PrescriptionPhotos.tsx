import { ImagePlus, Trash2, X } from "lucide-react";

import {
  buttonClassName,
  CardSection,
  Confirm,
  DropHint,
  FileDropZone,
  IconButton,
  ImageLink,
} from "@/components/ui";
import { cn } from "@/lib/cn";
import { imagesOnly } from "@/lib/files";

import { type Prescription, prescriptionImageSrc } from "./api";
import { useAddPrescriptionPhotos, useDeletePrescriptionPhoto } from "./hooks";

/** Форматы совпадают с ImageType в services/common/files.py */
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

interface PhotoPickerProps {
  readonly onFiles: (files: File[]) => void;
  /** Фото загружаются прямо сейчас */
  readonly busy?: boolean;
  readonly disabled?: boolean;
}

/** Выбор фотографий: на телефоне предлагает камеру; можно перетащить или вставить из буфера */
function PhotoPicker({ onFiles, busy = false, disabled = busy }: PhotoPickerProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label
        className={buttonClassName({
          className: cn("w-fit cursor-pointer", disabled && "opacity-60"),
        })}
      >
        <ImagePlus className="size-4" />
        {busy ? "Загрузка…" : "Добавить фото"}
        <input
          type="file"
          accept={PHOTO_TYPES.join(",")}
          multiple
          disabled={disabled}
          aria-label="Добавить фото"
          className="sr-only"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            onFiles(files);
          }}
        />
      </label>
      <DropHint />
    </div>
  );
}

/** Передать дальше только картинки, если они есть */
function withImages(onImages: (files: File[]) => void) {
  return (files: File[]) => {
    const images = imagesOnly(files, PHOTO_TYPES);
    if (images.length) {
      onImages(images);
    }
  };
}

/** Фотографии нового назначения: загрузятся после его сохранения */
export function PendingPhotos({
  files,
  onChange,
  disabled,
}: {
  readonly files: ReadonlyArray<File>;
  readonly onChange: (files: File[]) => void;
  readonly disabled: boolean;
}) {
  const add = withImages((images) => onChange([...files, ...images]));
  return (
    <FileDropZone
      pasteAnywhere
      disabled={disabled}
      dropLabel="Отпусти, чтобы добавить фото"
      onFiles={add}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">Фото назначения</legend>
        <PhotoPicker onFiles={add} disabled={disabled} />
        {files.length ? (
          <ul aria-label="Выбранные фото" className="flex flex-wrap gap-2">
            {files.map((file, index) => (
              <li
                key={`${file.name}-${index}`}
                className="flex items-center gap-1 rounded-md border border-line bg-raised/40 px-2 py-1 text-xs"
              >
                {file.name}
                <IconButton
                  label={`Убрать ${file.name}`}
                  size="sm"
                  disabled={disabled}
                  onClick={() => onChange(files.filter((_, other) => other !== index))}
                >
                  <X className="size-3" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>
    </FileDropZone>
  );
}

/** Сохранённые фотографии: просмотр во весь размер, добавление и удаление */
export function PrescriptionPhotos({
  prescription,
  pasteDisabled,
}: {
  readonly prescription: Prescription;
  /** Поверх страницы открыто окно: вставленная в него картинка не должна сразу загрузиться */
  readonly pasteDisabled: boolean;
}) {
  const upload = useAddPrescriptionPhotos(prescription.id);
  const remove = useDeletePrescriptionPhoto();
  const add = withImages((images) => upload.mutate(images));
  const slides = prescription.images.map(({ id }, index) => ({
    id,
    src: prescriptionImageSrc(id),
    alt: `Фото ${index + 1}`,
  }));
  return (
    <FileDropZone
      pasteAnywhere={!pasteDisabled}
      disabled={upload.isPending}
      dropLabel="Отпусти, чтобы добавить фото"
      onFiles={add}
    >
      <CardSection title="Фото назначения">
        <div className="flex flex-col gap-3">
          {slides.length ? (
            <ul aria-label="Фото назначения" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {slides.map(({ id, src, alt }, index) => (
                <li key={id} className="relative">
                  <ImageLink href={src} slides={slides} index={index}>
                    <img
                      src={src}
                      alt={alt}
                      loading="lazy"
                      className="aspect-[3/4] w-full rounded-lg border border-line object-cover"
                    />
                  </ImageLink>
                  <span className="absolute top-1 right-1">
                    <Confirm
                      trigger={
                        <IconButton
                          label={`Удалить фото ${index + 1}`}
                          size="sm"
                          className="bg-black/60 text-white"
                          disabled={remove.isPending}
                        >
                          <Trash2 className="size-3" />
                        </IconButton>
                      }
                      title="Удалить фото?"
                      subject={prescription.title}
                      description={`Фото ${index + 1} удалится без возможности вернуть.`}
                      confirmLabel="Удалить"
                      onConfirm={() => remove.mutate(id)}
                    />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Сфотографируй бумажку, чтобы её не хранить.</p>
          )}
          <PhotoPicker onFiles={add} busy={upload.isPending} />
        </div>
      </CardSection>
    </FileDropZone>
  );
}
