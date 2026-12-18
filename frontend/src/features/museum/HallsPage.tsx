import { ChevronDown, ChevronUp, DoorOpen, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { Button, Dialog, EmptyState, IconButton } from "@/components/ui";

import type { HallSummary } from "./api";
import { ArtworkImage } from "./Artwork";
import { HallForm } from "./HallForm";
import { useCreateHall, useHalls, useUpdateHall } from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { worksWord } from "./options";

/** Залы-подборки: обложка, название, число работ; порядок залов меняется стрелками */
export function HallsPage() {
  const { data: halls, isPending, isError, error } = useHalls();
  const [creating, setCreating] = useState(false);

  return (
    <MuseumLayout
      actions={
        <Button variant="primary" aria-label="Новый зал" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          <span className="hidden sm:inline">Новый зал</span>
        </Button>
      }
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 md:px-8">
        {isPending ? <p className="text-muted">Загрузка…</p> : null}
        {isError ? (
          <p role="alert" className="text-red-300">
            Не удалось загрузить залы: {error.message}
          </p>
        ) : null}
        {halls?.length === 0 ? (
          <EmptyState
            icon={DoorOpen}
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                <Plus className="size-4" />
                Создать зал
              </Button>
            }
          >
            Залы — это свои подборки: «Ночные пейзажи», «Эрмитаж 2025», «Синий цвет». Одна работа
            может висеть в нескольких залах.
          </EmptyState>
        ) : null}
        {halls?.length ? (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {halls.map((hall, index) => (
              <HallCard key={hall.id} hall={hall} index={index} last={index === halls.length - 1} />
            ))}
          </ul>
        ) : null}
      </div>
      {creating ? <CreateHallDialog onClose={() => setCreating(false)} /> : null}
    </MuseumLayout>
  );
}

interface HallCardProps {
  readonly hall: HallSummary;
  readonly index: number;
  readonly last: boolean;
}

function HallCard({ hall, index, last }: HallCardProps) {
  const update = useUpdateHall(hall.id);
  return (
    <li aria-label={hall.title} className="group relative">
      <Link
        to={`/museum/halls/${hall.id}`}
        className="flex h-full flex-col overflow-hidden rounded-xl border border-line bg-panel transition hover:border-amber-300/50"
      >
        <ArtworkImage
          imageId={hall.coverImageId}
          alt={hall.title}
          className="aspect-[16/9] w-full"
        />
        <div className="flex flex-col gap-1 p-3">
          <p className="font-serif text-lg font-semibold">{hall.title}</p>
          <p className="text-sm text-muted">
            {hall.works} {worksWord(hall.works)}
          </p>
          {hall.description ? (
            <p className="line-clamp-2 text-sm text-muted">{hall.description}</p>
          ) : null}
        </div>
      </Link>
      <span className="absolute top-2 right-2 flex gap-1 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        <IconButton
          label={`Поднять зал «${hall.title}»`}
          className="bg-black/60 text-white"
          disabled={index === 0}
          onClick={() => update.mutate({ position: index - 1 })}
        >
          <ChevronUp className="size-4" />
        </IconButton>
        <IconButton
          label={`Опустить зал «${hall.title}»`}
          className="bg-black/60 text-white"
          disabled={last}
          onClick={() => update.mutate({ position: index + 1 })}
        >
          <ChevronDown className="size-4" />
        </IconButton>
      </span>
    </li>
  );
}

function CreateHallDialog({ onClose }: { readonly onClose: () => void }) {
  const create = useCreateHall();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Новый зал">
      <HallForm
        initial={{ title: "", description: "" }}
        submitLabel="Создать"
        onCancel={onClose}
        onSubmit={async (draft) => {
          await create.mutateAsync(draft);
          onClose();
        }}
      />
    </Dialog>
  );
}
