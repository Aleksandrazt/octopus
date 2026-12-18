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

import { Button, Confirm, Dialog, EmptyState, IconButton, SearchInput } from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { Exhibit, Hall } from "./api";
import { ArtworkImage, WorkCard } from "./Artwork";
import { HallForm } from "./HallForm";
import {
  useDeleteHall,
  useHall,
  useHang,
  useUnhang,
  useUpdateExhibit,
  useUpdateHall,
  useWorks,
} from "./hooks";
import { MuseumLayout } from "./MuseumLayout";
import { coverOf, workByline, worksWord } from "./options";

const SEARCH_DELAY_MS = 300;

/** Зал: работы по порядку развески с подписями этого зала */
export function HallPage() {
  const { hallId = "" } = useParams();
  const { data: hall, isPending, isError, error } = useHall(hallId);
  const [adding, setAdding] = useState(false);

  return (
    <MuseumLayout
      actions={
        hall ? (
          <Button variant="primary" aria-label="Добавить работы" onClick={() => setAdding(true)}>
            <Plus className="size-4" />
            <span className="hidden sm:inline">Добавить работы</span>
          </Button>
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
        {isPending ? <p className="text-muted">Загрузка…</p> : null}
        {isError ? (
          <p role="alert" className="text-red-300">
            Не удалось открыть зал: {error.message}
          </p>
        ) : null}
        {hall ? <HallView hall={hall} onAdd={() => setAdding(true)} /> : null}
      </div>
      {hall && adding ? <AddWorksDialog hall={hall} onClose={() => setAdding(false)} /> : null}
    </MuseumLayout>
  );
}

function HallView({ hall, onAdd }: { readonly hall: Hall; readonly onAdd: () => void }) {
  const [editing, setEditing] = useState(false);
  const update = useUpdateHall(hall.id);
  const remove = useDeleteHall();
  const navigate = useNavigate();

  return (
    <section aria-label={hall.title} className="flex flex-col gap-5">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h1 className="font-serif text-2xl font-bold">{hall.title}</h1>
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
          className={isCover ? "bg-amber-400/80 text-black" : "bg-black/60 text-white"}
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

interface CaptionDialogProps {
  readonly title: string;
  readonly initial: string;
  readonly onClose: () => void;
  readonly onSave: (caption: string) => Promise<void>;
}

/** Подпись работы именно в этом зале: почему она здесь */
function CaptionDialog({ title, initial, onClose, onSave }: CaptionDialogProps) {
  const [caption, setCaption] = useState(initial);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Подпись в зале"
      description={title}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          // Ошибку уже показала мутация: диалог просто остаётся открытым
          onSave(caption.trim()).then(onClose, () => undefined);
        }}
      >
        <textarea
          aria-label="Подпись"
          className="min-h-24 rounded-md border border-line bg-transparent p-2 text-sm"
          maxLength={1000}
          value={caption}
          placeholder="Почему эта работа в этом зале"
          onChange={(event) => setCaption(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary">
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Выбор работ из коллекции, которых ещё нет в зале */
function AddWorksDialog({ hall, onClose }: { readonly hall: Hall; readonly onClose: () => void }) {
  const [search, setSearch] = useState("");
  const debounced = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const { works, isPending } = useWorks({ search: debounced || undefined });
  const hang = useHang();
  const inHall = new Set(hall.exhibits.map((exhibit) => exhibit.work.id));
  const candidates = works.filter((work) => !inHall.has(work.id));

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Добавить работы"
      description={hall.title}
    >
      <div className="flex flex-col gap-3">
        <SearchInput
          value={search}
          onValueChange={setSearch}
          placeholder="Название, автор, место"
          aria-label="Поиск работ"
        />
        {isPending ? <p className="text-sm text-muted">Загрузка…</p> : null}
        {!isPending && !candidates.length ? (
          <p className="text-sm text-muted">Все подходящие работы уже в этом зале.</p>
        ) : null}
        <ul className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
          {candidates.map((work) => (
            <li key={work.id} className="flex items-center gap-3 rounded-md p-1 hover:bg-white/5">
              <ArtworkImage imageId={coverOf(work)} alt="" className="size-12 shrink-0 rounded" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{work.title}</p>
                <p className="truncate text-xs text-muted">{workByline(work)}</p>
              </div>
              <Button
                size="sm"
                aria-label={`Повесить: ${work.title}`}
                disabled={hang.isPending}
                onClick={() => hang.mutate({ hallId: hall.id, workId: work.id })}
              >
                <Plus className="size-3.5" />
                Повесить
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex justify-end">
          <Button onClick={onClose}>Готово</Button>
        </div>
      </div>
    </Dialog>
  );
}
