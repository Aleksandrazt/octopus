import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Pencil,
  Plus,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import {
  ActionButton,
  Button,
  Confirm,
  Dialog,
  EmptyState,
  IconButton,
  InlineNotice,
  PageTitle,
  LoadingNote,
} from "@/components/ui";

import type { Exhibit, Hall } from "./api";
import { WorkCard } from "./Artwork";
import { AddWorksDialog, CaptionDialog } from "./HallDialogs";
import { HallForm } from "./HallForm";
import { useDeleteHall, useHall, useUnhang, useUpdateExhibit, useUpdateHall } from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { worksWord } from "./options";
import { CreateWorkDialog } from "./WorkForm";

/** Зал: работы по порядку развески с подписями этого зала */
export function HallPage() {
  const { hallId = "" } = useParams();
  const { data: hall, isPending, isError, error } = useHall(hallId);
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);

  return (
    <MuseumLayout
      actions={
        hall ? (
          <>
            <ActionButton icon={ImagePlus} label="Новая работа" onClick={() => setCreating(true)} />
            <ActionButton
              variant="primary"
              icon={Plus}
              label="Добавить работы"
              onClick={() => setAdding(true)}
            />
          </>
        ) : null
      }
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 md:px-8">
        <Link
          to="/museum/halls"
          className="flex items-center gap-1 self-start text-sm text-muted hover:text-ink"
        >
          <ArrowLeft className="size-4" />
          Все залы
        </Link>
        {isPending ? <LoadingNote /> : null}
        {isError ? <InlineNotice>Не удалось открыть зал: {error.message}</InlineNotice> : null}
        {hall ? <HallView hall={hall} onAdd={() => setAdding(true)} /> : null}
      </div>
      {hall && adding ? <AddWorksDialog hall={hall} onClose={() => setAdding(false)} /> : null}
      {hall && creating ? (
        <CreateWorkDialog open onOpenChange={setCreating} initialHallId={hall.id} />
      ) : null}
    </MuseumLayout>
  );
}

function HallView({ hall, onAdd }: { readonly hall: Hall; readonly onAdd: () => void }) {
  const [editing, setEditing] = useState(false);
  const update = useUpdateHall(hall.id);
  const remove = useDeleteHall();
  const navigate = useNavigate();

  return (
    <section aria-label={hall.title} className="flex flex-col gap-5 [overflow-wrap:anywhere]">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <PageTitle variant="gallery">{hall.title}</PageTitle>
          <p className="text-sm text-muted">
            {hall.works} {worksWord(hall.works)}
          </p>
          {hall.description ? (
            <p className="mt-2 max-w-prose text-sm whitespace-pre-wrap">{hall.description}</p>
          ) : null}
        </div>
        <IconButton label="Изменить зал" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label="Удалить зал">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить зал?"
          subject={hall.title}
          description="Зал пропадёт, а работы останутся в коллекции и других залах."
          confirmLabel="Удалить"
          onConfirm={() =>
            remove.mutate(hall.id, {
              onSuccess: () => void navigate("/museum/halls", { replace: true }),
            })
          }
        />
      </header>
      {hall.exhibits.length ? (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {hall.exhibits.map((exhibit, index) => (
            <ExhibitCard
              key={exhibit.work.id}
              hall={hall}
              exhibit={exhibit}
              index={index}
              last={index === hall.exhibits.length - 1}
            />
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={ImagePlus}
          action={
            <Button variant="primary" onClick={onAdd}>
              <Plus className="size-4" />
              Добавить работы
            </Button>
          }
        >
          Зал пока пустой. Повесь сюда работы из коллекции.
        </EmptyState>
      )}
      {editing ? (
        <Dialog open onOpenChange={setEditing} title="Зал" description={hall.title}>
          <HallForm
            initial={{ title: hall.title, description: hall.description }}
            submitLabel="Сохранить"
            onCancel={() => setEditing(false)}
            onSubmit={async (draft) => {
              await update.mutateAsync(draft);
              setEditing(false);
            }}
          />
        </Dialog>
      ) : null}
    </section>
  );
}

interface ExhibitCardProps {
  readonly hall: Hall;
  readonly exhibit: Exhibit;
  readonly index: number;
  readonly last: boolean;
}

/** Работа в зале: стрелки меняют место, звезда делает обложкой зала */
function ExhibitCard({ hall, exhibit, index, last }: ExhibitCardProps) {
  const { work } = exhibit;
  const move = useUpdateExhibit(hall.id);
  const setCover = useUpdateHall(hall.id);
  const unhang = useUnhang();
  const [captioning, setCaptioning] = useState(false);
  const isCover = hall.coverWorkId === work.id;

  return (
    <div className="group relative">
      <WorkCard work={work} caption={exhibit.caption} />
      <span className="absolute top-3 right-3 flex flex-wrap justify-end gap-1 opacity-100 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        <IconButton
          label={`Раньше: ${work.title}`}
          size="sm"
          className="bg-black/60 text-white"
          disabled={index === 0}
          onClick={() => move.mutate({ workId: work.id, changes: { position: index - 1 } })}
        >
          <ChevronLeft className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Позже: ${work.title}`}
          size="sm"
          className="bg-black/60 text-white"
          disabled={last}
          onClick={() => move.mutate({ workId: work.id, changes: { position: index + 1 } })}
        >
          <ChevronRight className="size-3.5" />
        </IconButton>
        <IconButton
          label={isCover ? "Обложка зала" : `Сделать обложкой зала: ${work.title}`}
          size="sm"
          className={isCover ? "bg-section-museum/80 text-black" : "bg-black/60 text-white"}
          disabled={isCover}
          onClick={() => setCover.mutate({ coverWorkId: work.id })}
        >
          <Star className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Подпись в зале: ${work.title}`}
          size="sm"
          className="bg-black/60 text-white"
          onClick={() => setCaptioning(true)}
        >
          <Pencil className="size-3.5" />
        </IconButton>
        <IconButton
          label={`Снять из зала: ${work.title}`}
          size="sm"
          className="bg-black/60 text-white"
          onClick={() => unhang.mutate({ hallId: hall.id, workId: work.id })}
        >
          <X className="size-3.5" />
        </IconButton>
      </span>
      {captioning ? (
        <CaptionDialog
          title={work.title}
          initial={exhibit.caption ?? ""}
          onClose={() => setCaptioning(false)}
          onSave={(caption) =>
            move.mutateAsync({ workId: work.id, changes: { caption: caption || null } })
          }
        />
      ) : null}
    </div>
  );
}
