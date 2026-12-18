import { Plus } from "lucide-react";
import { useState } from "react";

import { Button, Dialog, SearchInput } from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { Hall } from "./api";
import { ArtworkImage } from "./Artwork";
import { useHang, useWorks } from "./hooks";
import { coverOf, workByline } from "./options";

const SEARCH_DELAY_MS = 300;

interface CaptionDialogProps {
  readonly title: string;
  readonly initial: string;
  readonly onClose: () => void;
  readonly onSave: (caption: string) => Promise<void>;
}

/** Подпись работы именно в этом зале: почему она здесь */
export function CaptionDialog({ title, initial, onClose, onSave }: CaptionDialogProps) {
  const [caption, setCaption] = useState(initial);
  const save = async () => {
    try {
      await onSave(caption.trim());
      onClose();
    } catch {
      // Ошибку уже показало уведомление мутации подписи, а диалог остаётся открытым,
      // чтобы набранный текст не пропал и его можно было сохранить ещё раз
    }
  };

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
          void save();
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
export function AddWorksDialog({
  hall,
  onClose,
}: {
  readonly hall: Hall;
  readonly onClose: () => void;
}) {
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
