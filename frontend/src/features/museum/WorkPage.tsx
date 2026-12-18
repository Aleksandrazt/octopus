import { ArrowLeft, ImagePlus, MapPin, Pencil, Star, Trash2, X } from "lucide-react";
import { useId, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Badge, buttonClassName, Confirm, IconButton, Select } from "@/components/ui";
import { cn } from "@/lib/cn";

import type { Work, WorkImage } from "./api";
import { ArtworkImage } from "./Artwork";
import {
  useAddImages,
  useDeleteImage,
  useDeleteWork,
  useHalls,
  useHang,
  useMakeCover,
  useUnhang,
  useWork,
} from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { centuryLabel, formatSeenOn, KIND_LABELS, workByline } from "./options";
import { ToPublicationButton } from "./ToPublication";
import { EditWorkDialog } from "./WorkForm";

/** Страница работы: изображения, табличка, заметки и залы, где она висит */
export function WorkPage() {
  const { workId = "" } = useParams();
  const { data: work, isPending, isError, error } = useWork(workId);

  return (
    <MuseumLayout>
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 md:px-8">
        <Link
          to="/museum"
          className="flex items-center gap-1 self-start text-sm text-muted hover:text-ink"
        >
          <ArrowLeft className="size-4" />К коллекции
        </Link>
        {isPending ? <p className="text-muted">Загрузка…</p> : null}
        {isError ? (
          <p role="alert" className="text-red-300">
            Не удалось открыть работу: {error.message}
          </p>
        ) : null}
        {work ? <WorkView work={work} /> : null}
      </div>
    </MuseumLayout>
  );
}

function WorkView({ work }: { readonly work: Work }) {
  const [editing, setEditing] = useState(false);
  const remove = useDeleteWork();
  const navigate = useNavigate();
  const byline = workByline(work);

  return (
    <article aria-label={work.title} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Gallery work={work} />
      <div className="flex flex-col gap-5">
        <header className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h1 className="font-serif text-2xl leading-tight font-bold">{work.title}</h1>
            {byline ? <p className="mt-1 text-muted">{byline}</p> : null}
          </div>
          <ToPublicationButton work={work} />
          <IconButton label="Изменить работу" onClick={() => setEditing(true)}>
            <Pencil className="size-4" />
          </IconButton>
          <Confirm
            trigger={
              <IconButton label="Удалить работу">
                <Trash2 className="size-4" />
              </IconButton>
            }
            title="Удалить работу?"
            description="Работа и её изображения пропадут из музея и из всех залов."
            confirmLabel="Удалить"
            onConfirm={() =>
              remove.mutate(work.id, {
                onSuccess: () => void navigate("/museum", { replace: true }),
              })
            }
          />
        </header>
        <div className="flex flex-wrap gap-1.5">
          <Link to={`/museum?kind=${work.kind}`}>
            <Badge>{KIND_LABELS[work.kind]}</Badge>
          </Link>
          {work.century !== null ? (
            <Link to={`/museum?century=${work.century}`}>
              <Badge>{centuryLabel(work.century)}</Badge>
            </Link>
          ) : null}
          {work.tags.map((tag) => (
            <Link key={tag} to={`/museum?tag=${encodeURIComponent(tag)}`}>
              <Badge tone="accent">#{tag}</Badge>
            </Link>
          ))}
        </div>
        {work.seenAt || work.seenOn ? (
          <p className="flex items-start gap-2 text-sm text-muted">
            <MapPin className="mt-0.5 size-4 shrink-0" />
            <span>
              Увидела{" "}
              {work.seenAt ? (
                <Link
                  to={`/museum?place=${encodeURIComponent(work.seenAt)}`}
                  className="text-ink hover:underline"
                >
                  {work.seenAt}
                </Link>
              ) : null}
              {work.seenAt && work.seenOn ? ", " : null}
              {work.seenOn ? formatSeenOn(work.seenOn) : null}
            </span>
          </p>
        ) : null}
        {work.notes ? (
          <p className="text-sm leading-relaxed whitespace-pre-wrap">{work.notes}</p>
        ) : null}
        <HallsOfWork work={work} />
      </div>
      {editing ? <EditWorkDialog work={work} open onOpenChange={setEditing} /> : null}
    </article>
  );
}

/** Изображение крупно и полоса миниатюр: обложка, детали, табличка */
function Gallery({ work }: { readonly work: Work }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = work.images.find((image) => image.id === selectedId) ?? work.images[0];
  return (
    <section aria-label="Изображения" className="flex flex-col gap-3">
      <figure className="rounded-xl border border-line bg-black/40 p-4">
        <ArtworkImage
          imageId={selected?.id ?? null}
          alt={selected?.caption ?? work.title}
          fit="contain"
          className="max-h-[70vh] min-h-64 w-full"
        />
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
          <AddImages workId={work.id} />
        </li>
      </ul>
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
          selected && "border-amber-300",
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

function AddImages({ workId }: { readonly workId: string }) {
  const inputId = useId();
  const add = useAddImages(workId);
  return (
    <label
      htmlFor={inputId}
      className={cn(
        buttonClassName({}),
        "size-20 cursor-pointer flex-col justify-center text-xs",
        add.isPending && "opacity-60",
      )}
    >
      <ImagePlus className="size-5" />
      {add.isPending ? "Загрузка…" : "Добавить"}
      <input
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp"
        multiple
        className="sr-only"
        aria-label="Добавить изображения"
        disabled={add.isPending}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) {
            add.mutate(files);
          }
        }}
      />
    </label>
  );
}

/** Залы, где висит работа: ссылка, снять из зала и повесить в другой */
function HallsOfWork({ work }: { readonly work: Work }) {
  const halls = useHalls().data ?? [];
  const hang = useHang();
  const unhang = useUnhang();
  const hanging = halls.filter((hall) => work.hallIds.includes(hall.id));
  const free = halls.filter((hall) => !work.hallIds.includes(hall.id));

  return (
    <section aria-label="Залы" className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold tracking-wide text-faint uppercase">Залы</h2>
      {hanging.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {hanging.map((hall) => (
            <li
              key={hall.id}
              className="inline-flex items-center gap-1 rounded-full bg-amber-300/15 py-1 pr-1 pl-3 text-sm"
            >
              <Link to={`/museum/halls/${hall.id}`} className="hover:underline">
                {hall.title}
              </Link>
              <button
                type="button"
                aria-label={`Снять из зала «${hall.title}»`}
                className="rounded-full p-0.5 hover:bg-white/10"
                onClick={() => unhang.mutate({ hallId: hall.id, workId: work.id })}
              >
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Пока ни в одном зале.</p>
      )}
      {free.length ? (
        <Select
          aria-label="Повесить в зал"
          value=""
          onChange={(event) => {
            if (event.target.value) {
              hang.mutate({ hallId: event.target.value, workId: work.id });
            }
          }}
        >
          <option value="">Повесить в зал…</option>
          {free.map((hall) => (
            <option key={hall.id} value={hall.id}>
              {hall.title}
            </option>
          ))}
        </Select>
      ) : null}
      {!halls.length ? (
        <Link to="/museum/halls" className="text-sm text-accent hover:underline">
          Создать первый зал
        </Link>
      ) : null}
    </section>
  );
}
