import { ImagePlus } from "lucide-react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";

import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { errorText } from "@/lib/errors";
import { imagesOnly } from "@/lib/files";

import { AppImagesButton } from "../AppImagesButton";
import { OpenFileButton } from "../controls";
import { handOff } from "../handoff";
import { decodeImage, IMAGE_TYPES, type Picture } from "../images";
import { useHandoffPicture } from "../useHandoffPicture";
import { PRESETS } from "./adjustments";
import { PhotoEditor } from "./PhotoEditor";

interface OpenPhoto {
  /** Номер открытия: новое фото — новый редактор с чистой историей правок */
  readonly id: number;
  readonly picture: Picture;
  readonly fileName: string | null;
}

/** Фоторедактор: выбор фото и сам редактор */
export function PhotoTool() {
  const [photo, setPhoto] = useState<OpenPhoto | null>(null);
  const navigate = useNavigate();

  const show = (picture: Picture, fileName: string | null) =>
    setPhoto((current) => ({ id: (current?.id ?? 0) + 1, picture, fileName }));

  const open = async (image: Blob, fileName: string | null) => {
    try {
      show(await decodeImage(image), fileName);
    } catch (error) {
      toast.error(errorText(error, "Не удалось открыть фото"));
    }
  };

  useHandoffPicture("photo", (picture) => show(picture, null));

  const onFiles = (files: File[]) => {
    const [image] = imagesOnly(files, IMAGE_TYPES);
    if (image) {
      void open(image, image.name);
    }
  };

  if (photo) {
    return (
      <PhotoEditor
        key={photo.id}
        picture={photo.picture}
        fileName={photo.fileName}
        onClose={() => setPhoto(null)}
        onAnnotate={(image) => {
          handOff("screenshot", image);
          void navigate("/media/screenshot");
        }}
      />
    );
  }

  return (
    <FileDropZone
      onFiles={onFiles}
      pasteAnywhere
      className="h-full overflow-y-auto"
      dropLabel="Отпусти, чтобы открыть"
    >
      <div className="mx-auto flex max-w-3xl flex-col items-center gap-6 px-4 py-12 text-center md:px-8">
        <div className="relative">
          <div className="absolute -inset-8 rounded-full bg-[conic-gradient(from_180deg,#f97316,#ec4899,#8b5cf6,#06b6d4,#22c55e,#f97316)] opacity-25 blur-3xl" />
          <span className="relative inline-flex size-16 items-center justify-center rounded-2xl bg-linear-to-br from-section-media to-section-media-deep text-canvas shadow-xl shadow-section-media-deep/20">
            <ImagePlus className="size-8" />
          </span>
        </div>
        <div>
          <h2 className="text-2xl font-semibold">Сделай фото красивым</h2>
          <p className="mt-2 text-muted">
            {PRESETS.length - 1} плёночных фильтров с регулировкой силы, свет и цвет, тонирование
            теней и светов, зерно, виньетка, обрезка и поворот. Исходный файл не меняется.
          </p>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div className="flex flex-wrap justify-center gap-2">
            <OpenFileButton onFiles={onFiles} label="Открыть фото" variant="primary" />
            <AppImagesButton onFiles={onFiles} />
          </div>
          <DropHint />
        </div>
        <ul className="mt-4 grid w-full gap-3 text-left text-sm sm:grid-cols-3">
          <Tip title="До и после">Держи кнопку «До / после» или клавишу \ — увидишь исходник.</Tip>
          <Tip title="Сброс ползунка">Двойной щелчок по ползунку возвращает его в ноль.</Tip>
          <Tip title="Отмена">Ctrl+Z и Ctrl+Y отменяют и повторяют правки.</Tip>
        </ul>
      </div>
    </FileDropZone>
  );
}

function Tip({ title, children }: { readonly title: string; readonly children: string }) {
  return (
    <li className="rounded-lg border border-line bg-panel p-3">
      <span className="font-medium">{title}</span>
      <p className="mt-1 text-xs text-muted">{children}</p>
    </li>
  );
}
