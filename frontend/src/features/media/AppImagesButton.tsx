import { useQuery } from "@tanstack/react-query";
import { Check, Images } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { LoadingNote } from "@/components/ui";
import { type ImageSource, useImageSources } from "@/app/imageSources";
import type { SharedImage } from "@/app/slotRegistry";
import { Chip } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { InlineNotice } from "@/components/ui/Notice";
import { SearchInput } from "@/components/ui/SearchInput";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import {
  editableImages,
  filterImages,
  imageLabels,
  sharedImageFiles,
  sharedImageName,
} from "./appImages";
import { Segmented } from "./controls";

interface AppImagesButtonProps {
  readonly onFiles: (files: File[]) => void;
  /** Можно выбрать несколько картинок, например для коллажа */
  readonly multiple?: boolean;
  readonly variant?: "primary" | "secondary";
}

/**
 * Картинки, уже загруженные в другие разделы: фото дневника, работы музея, кадры трекера,
 * картинки публикаций. Без подключённых разделов кнопки нет
 */
export function AppImagesButton({ onFiles, multiple = false, variant }: AppImagesButtonProps) {
  const sources = useImageSources();
  const [open, setOpen] = useState(false);
  if (!sources.length) {
    return null;
  }
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}>
        <Images className="size-4" />
        Из приложения
      </Button>
      {open ? (
        <AppImagesDialog
          sources={sources}
          multiple={multiple}
          onClose={() => setOpen(false)}
          onFiles={onFiles}
        />
      ) : null}
    </>
  );
}

function isChosen(chosen: ReadonlyArray<SharedImage>, image: SharedImage): boolean {
  return chosen.some(({ sourceKey }) => sourceKey === image.sourceKey);
}

interface AppImagesDialogProps {
  readonly sources: ReadonlyArray<ImageSource>;
  readonly multiple: boolean;
  readonly onClose: () => void;
  readonly onFiles: (files: File[]) => void;
}

function AppImagesDialog({ sources, multiple, onClose, onFiles }: AppImagesDialogProps) {
  const [sourceKey, setSourceKey] = useState(sources[0]?.key ?? "");
  const source = sources.find(({ key }) => key === sourceKey) ?? sources[0];
  const [chosen, setChosen] = useState<ReadonlyArray<SharedImage>>([]);
  const [loading, setLoading] = useState(false);

  const take = async (images: ReadonlyArray<SharedImage>) => {
    setLoading(true);
    const { files, failed } = await sharedImageFiles(images);
    setLoading(false);
    if (failed.length) {
      toast.error(`Не удалось загрузить: ${failed.map(sharedImageName).join(", ")}`);
    }
    if (files.length) {
      onFiles(files);
      onClose();
      return;
    }
    // Не скачалось ничего: окно остаётся, выбор можно поправить
    setChosen((current) => current.filter((image) => !failed.includes(image)));
  };
  const pick = (image: SharedImage) => {
    if (!multiple) {
      void take([image]);
      return;
    }
    setChosen((current) =>
      isChosen(current, image)
        ? current.filter((item) => item.sourceKey !== image.sourceKey)
        : [...current, image],
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title="Картинки из приложения"
      description="То, что уже загружено в другие разделы. Исходные картинки не меняются."
      size="wide"
    >
      {sources.length > 1 ? (
        <Segmented
          label="Раздел"
          value={source?.key ?? ""}
          options={sources.map(({ key, label }) => ({ value: key, label }))}
          onChange={setSourceKey}
          className="mb-4"
        />
      ) : null}
      {source ? (
        // Отбор принадлежит разделу: при смене вкладки метка и поиск сбрасываются
        <SourceImages
          key={source.key}
          source={source}
          chosen={chosen}
          disabled={loading}
          onPick={pick}
        />
      ) : null}
      {multiple ? (
        <div className="mt-4 flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={!chosen.length || loading}
            onClick={() => void take(chosen)}
          >
            {loading ? "Загрузка…" : `Добавить${chosen.length ? ` (${chosen.length})` : ""}`}
          </Button>
        </div>
      ) : null}
    </Dialog>
  );
}

interface SourceImagesProps {
  readonly source: ImageSource;
  readonly chosen: ReadonlyArray<SharedImage>;
  readonly disabled: boolean;
  readonly onPick: (image: SharedImage) => void;
}

/**
 * Картинки одного раздела с отбором по метке и поиском по подписи и записи; выбранные
 * отмечены галочкой
 */
function SourceImages({ source, chosen, disabled, onPick }: SourceImagesProps) {
  const [label, setLabel] = useState<string>();
  const [search, setSearch] = useState("");
  const images = useQuery({
    queryKey: ["media", "app-images", source.key],
    queryFn: async ({ signal }) => editableImages(await source.load(signal)),
  });
  if (images.isPending) {
    return <LoadingNote />;
  }
  if (images.isError) {
    return <InlineNotice>{errorText(images.error, "Не удалось загрузить картинки")}</InlineNotice>;
  }
  if (!images.data.length) {
    return <p className="text-sm text-muted">В разделе «{source.label}» пока нет картинок.</p>;
  }
  const labels = imageLabels(images.data);
  const shown = filterImages(images.data, { label, search });
  return (
    <div className="flex flex-col gap-3">
      <SearchInput
        value={search}
        onValueChange={setSearch}
        clearable
        placeholder="Поиск по подписи и названию записи"
        aria-label="Поиск картинок"
      />
      {labels.length ? (
        <div role="group" aria-label="Отбор картинок" className="flex flex-wrap gap-1">
          <Chip pressed={!label} onClick={() => setLabel(undefined)}>
            Все
          </Chip>
          {labels.map((name) => (
            <Chip
              key={name}
              pressed={label === name}
              onClick={() => setLabel(label === name ? undefined : name)}
            >
              {name}
            </Chip>
          ))}
        </div>
      ) : null}
      {shown.length ? (
        <ImageGrid
          sourceLabel={source.label}
          images={shown}
          chosen={chosen}
          disabled={disabled}
          onPick={onPick}
        />
      ) : (
        <p className="text-sm text-muted">По этому отбору картинок нет.</p>
      )}
    </div>
  );
}

interface ImageGridProps {
  readonly sourceLabel: string;
  readonly images: ReadonlyArray<SharedImage>;
  readonly chosen: ReadonlyArray<SharedImage>;
  readonly disabled: boolean;
  readonly onPick: (image: SharedImage) => void;
}

function ImageGrid({ sourceLabel, images, chosen, disabled, onPick }: ImageGridProps) {
  return (
    // Прокручивается только сетка: вкладки и «Добавить» остаются на экране при любом числе фото
    <ul
      aria-label={`Картинки: ${sourceLabel}`}
      className="grid max-h-[50vh] grid-cols-3 gap-2 overflow-y-auto p-0.5 sm:grid-cols-4 lg:grid-cols-6"
    >
      {images.map((image) => {
        const selected = isChosen(chosen, image);
        const label = image.caption || "Картинка без подписи";
        // В подсказке ещё и запись: по ней видно, из какой публикации или позиции картинка
        const hint = image.group && image.group !== label ? `${label} · ${image.group}` : label;
        return (
          <li key={image.sourceKey} className="relative">
            <button
              type="button"
              aria-label={label}
              title={hint}
              aria-pressed={selected}
              disabled={disabled}
              onClick={() => onPick(image)}
              className={cn(
                "block aspect-square w-full overflow-hidden rounded-lg border-2 transition-colors",
                selected ? "border-accent" : "border-transparent hover:border-line",
              )}
            >
              <img src={image.src} alt="" loading="lazy" className="size-full object-cover" />
            </button>
            {selected ? (
              <span className="pointer-events-none absolute top-1 right-1 rounded-full bg-accent p-0.5 text-on-accent">
                <Check className="size-3.5" />
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
