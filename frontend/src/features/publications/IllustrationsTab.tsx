import { ArrowLeft, ArrowRight, ImagePlus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";

import { buttonClassName, ImageLink, type LightboxSlide } from "@/components/ui";
import { IconButton } from "@/components/ui/Button";
import { CoverBadge, MakeCoverButton } from "@/components/ui/Cover";
import { Input } from "@/components/ui/Field";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { imagesOnly } from "@/lib/files";

import { illustrationSrc, type Illustration, type Publication } from "./api";
import { albumHint } from "./album";
import {
  useAddIllustrations,
  useRemoveIllustration,
  useSwapIllustrations,
  useUpdateIllustration,
} from "./hooks";

/** Картинки поста: перенесённые из трекера и добавленные вручную, с подписями и порядком */
export function IllustrationsTab({ publication }: { readonly publication: Publication }) {
  const input = useRef<HTMLInputElement>(null);
  const add = useAddIllustrations(publication.id);
  const { illustrations } = publication;
  const slides = illustrations.map((illustration, index) => ({
    id: illustration.id,
    src: illustrationSrc(illustration),
    alt: illustration.caption ?? `Картинка ${index + 1}`,
    caption: illustration.caption,
  }));
  const addFiles = (files: ReadonlyArray<File>) => {
    const images = imagesOnly(files);
    if (images.length) {
      add.mutate(images);
    }
  };

  return (
    <FileDropZone
      pasteAnywhere
      disabled={add.isPending}
      dropLabel="Отпусти, чтобы добавить картинки"
      onFiles={addFiles}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <label
            className={buttonClassName({ className: "shrink-0 cursor-pointer whitespace-nowrap" })}
          >
            <ImagePlus className="size-4" />
            Добавить картинки
            <input
              ref={input}
              type="file"
              accept="image/*"
              multiple
              disabled={add.isPending}
              className="sr-only"
              onChange={(event) => {
                addFiles([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </label>
          <DropHint />
          <span className="basis-full text-xs text-faint">{albumHint(illustrations.length)}</span>
        </div>
        {illustrations.length ? (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {illustrations.map((illustration, index) => (
              <IllustrationCard
                key={illustration.id}
                publicationId={publication.id}
                illustration={illustration}
                index={index}
                slides={slides}
                previous={illustrations[index - 1]}
                next={illustrations[index + 1]}
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-line px-6 py-10 text-center text-sm text-muted">
            Картинок пока нет. Кадры из трекера появятся здесь сами.
          </p>
        )}
      </div>
    </FileDropZone>
  );
}

interface IllustrationCardProps {
  readonly publicationId: string;
  readonly illustration: Illustration;
  readonly index: number;
  /** Все картинки публикации для листания в просмотрщике */
  readonly slides: ReadonlyArray<LightboxSlide>;
  readonly previous: Illustration | undefined;
  readonly next: Illustration | undefined;
}

function IllustrationCard({
  publicationId,
  illustration,
  index,
  slides,
  previous,
  next,
}: IllustrationCardProps) {
  const update = useUpdateIllustration(publicationId);
  const swap = useSwapIllustrations(publicationId);
  const remove = useRemoveIllustration(publicationId);
  const [caption, setCaption] = useState(illustration.caption ?? "");
  const name = `Картинка ${index + 1}`;

  const saveCaption = () => {
    const next = caption.trim() || null;
    if (next !== illustration.caption) {
      update.mutate({ id: illustration.id, caption: next });
    }
  };

  return (
    <li
      aria-label={name}
      className="flex flex-col gap-1.5 rounded-xl border border-line bg-panel p-2"
    >
      <div className="relative">
        <ImageLink
          href={illustrationSrc(illustration)}
          slides={slides}
          index={index}
          className="rounded-lg"
        >
          <img
            src={illustrationSrc(illustration)}
            alt={illustration.caption ?? name}
            className="aspect-video w-full rounded-lg bg-raised object-cover"
            loading="lazy"
          />
        </ImageLink>
        {index === 0 && next ? <CoverBadge /> : null}
      </div>
      <Input
        aria-label={`Подпись: ${name}`}
        placeholder="Подпись"
        value={caption}
        onChange={(event) => setCaption(event.target.value)}
        onBlur={saveCaption}
      />
      <div className="flex items-center justify-end">
        {index === 0 ? null : (
          <MakeCoverButton
            size="md"
            overlay={false}
            disabled={update.isPending}
            onClick={() => update.mutate({ id: illustration.id, position: 0 })}
          />
        )}
        <IconButton
          label={`Раньше: ${name}`}
          disabled={!previous || swap.isPending}
          onClick={() => previous && swap.mutate([illustration, previous])}
        >
          <ArrowLeft className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Позже: ${name}`}
          disabled={!next || swap.isPending}
          onClick={() => next && swap.mutate([illustration, next])}
        >
          <ArrowRight className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Удалить: ${name}`}
          disabled={remove.isPending}
          className="ml-auto hover:text-danger"
          onClick={() => remove.mutate(illustration.id)}
        >
          <Trash2 className="size-3.5" />
        </IconButton>
      </div>
    </li>
  );
}
