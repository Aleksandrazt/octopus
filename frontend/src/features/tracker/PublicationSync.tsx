import { RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";

import { API_BASE_URL } from "@/api/gateway";
import type { SlotContracts } from "@/app/slotRegistry";
import { Button, Dialog, InlineNotice, LoadingNote } from "@/components/ui";
import { ignoreHandled } from "@/lib/promises";

import type { ChosenMaterials, PublicationMaterials } from "./api";
import {
  useAddPublicationMaterials,
  usePublicationMaterials,
  usePublicationsConnected,
} from "./hooks";

/** Начало ключа источника у публикаций из трекера: item_source в publication_sync.py */
const TRACKER_SOURCE = "tracker:";
const TITLE = "Добавить новое в трекер";

/**
 * Кнопка у публикации, созданной из позиции: выбранные картинки, цитаты и пункты плана,
 * добавленные за время работы над постом, дополняют карточку трекера
 */
export function PublicationSyncButton({
  publicationId,
  sourceKey,
  flush,
}: SlotContracts["publicationSourceActions"]) {
  const connected = usePublicationsConnected();
  const [open, setOpen] = useState(false);
  if (!connected || !sourceKey.startsWith(TRACKER_SOURCE)) {
    return null;
  }
  // Трекер читает публикацию с сервера: сначала туда должны уйти последние правки плана
  const start = async () => {
    await flush();
    setOpen(true);
  };
  return (
    <>
      <Button size="sm" onClick={() => ignoreHandled(start())}>
        <RefreshCw className="size-3.5" />
        {TITLE}
      </Button>
      {open ? <SyncDialog publicationId={publicationId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Куда попадёт отмеченное; у прошлого раза свои заметки, а кадры и цитаты у позиции общие */
function describeTarget({ itemTitle, pastPass, notes }: PublicationMaterials) {
  const pass =
    pastPass !== null && notes.length
      ? ` Пост о прошлом разе, поэтому заметки попадут в «Раз ${pastPass}».`
      : "";
  return `Отмеченное дополнит «${itemTitle}».${pass} То, что там уже есть, не изменится`;
}

interface SyncDialogProps {
  readonly publicationId: string;
  readonly onClose: () => void;
}

function SyncDialog({ publicationId, onClose }: SyncDialogProps) {
  const { data, isPending, isError, error } = usePublicationMaterials(publicationId);
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={TITLE}
      description={data ? describeTarget(data) : undefined}
    >
      {isPending ? <LoadingNote /> : null}
      {isError ? (
        <InlineNotice>Не удалось сравнить с трекером: {error.message}</InlineNotice>
      ) : null}
      {data ? (
        <MaterialsForm publicationId={publicationId} materials={data} onClose={onClose} />
      ) : null}
    </Dialog>
  );
}

interface MaterialsFormProps extends SyncDialogProps {
  readonly materials: PublicationMaterials;
}

function MaterialsForm({ publicationId, materials, onClose }: MaterialsFormProps) {
  const add = useAddPublicationMaterials(publicationId);
  const { images, quotes, notes } = materials;
  // Храним снятые отметки: по умолчанию переносится всё новое
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const picked = (keys: ReadonlyArray<string>) => keys.filter((key) => !skipped.has(key));
  const chosen: ChosenMaterials = {
    images: picked(images.map(({ id }) => id)),
    quotes: picked(quotes.map(({ id }) => id)),
    notes: picked(notes),
  };
  const count = chosen.images.length + chosen.quotes.length + chosen.notes.length;
  const toggle = (keys: ReadonlyArray<string>, checked: boolean) =>
    setSkipped((current) => {
      const next = new Set(current);
      keys.forEach((key) => (checked ? next.delete(key) : next.add(key)));
      return next;
    });

  if (!images.length && !quotes.length && !notes.length) {
    return <p className="text-sm text-muted">Всё из публикации уже есть в карточке трекера.</p>;
  }
  const group = { skipped, onToggle: toggle };
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(chosen, { onSuccess: onClose });
      }}
    >
      <MaterialGroup
        {...group}
        title="Картинки"
        rows={images.map(({ id, caption, contentUrl }, index) => ({
          key: id,
          content: (
            <>
              <img
                src={`${API_BASE_URL}${contentUrl}`}
                alt=""
                loading="lazy"
                className="h-12 w-20 shrink-0 rounded-md bg-raised object-cover"
              />
              <span className="min-w-0 break-words">{caption ?? `Картинка ${index + 1}`}</span>
            </>
          ),
        }))}
      />
      <MaterialGroup
        {...group}
        title="Цитаты"
        rows={quotes.map(({ id, text, source }) => ({
          key: id,
          content: (
            <span className="min-w-0 break-words">
              {text}
              {source ? <span className="block text-xs text-faint">{source}</span> : null}
            </span>
          ),
        }))}
      />
      <MaterialGroup
        {...group}
        title="Заметки из плана"
        rows={notes.map((note) => ({
          key: note,
          content: <span className="min-w-0 break-words">{note}</span>,
        }))}
      />
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={!count || add.isPending}>
          {add.isPending ? "Добавляю…" : `Добавить (${count})`}
        </Button>
      </div>
    </form>
  );
}

interface MaterialGroupProps {
  readonly title: string;
  readonly rows: ReadonlyArray<{ readonly key: string; readonly content: ReactNode }>;
  readonly skipped: ReadonlySet<string>;
  readonly onToggle: (keys: ReadonlyArray<string>, checked: boolean) => void;
}

/** Новое одного вида: отметка у каждой записи и общая у заголовка; без записей группы нет */
function MaterialGroup({ title, rows, skipped, onToggle }: MaterialGroupProps) {
  if (!rows.length) {
    return null;
  }
  const keys = rows.map(({ key }) => key);
  const left = keys.filter((key) => !skipped.has(key)).length;
  const all = left === keys.length;
  return (
    <section aria-label={title} className="flex flex-col gap-1">
      <label className="flex items-center gap-2 px-2 text-sm font-medium">
        <input
          type="checkbox"
          // Отмечена часть группы: у такого вида нет атрибута, только свойство элемента
          ref={(box) => {
            if (box) box.indeterminate = left > 0 && !all;
          }}
          checked={all}
          onChange={() => onToggle(keys, !all)}
        />
        {title} ({rows.length})
      </label>
      <ul className="flex flex-col gap-0.5">
        {rows.map(({ key, content }) => (
          <li key={key}>
            <label className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-raised/50">
              <input
                type="checkbox"
                className="shrink-0"
                checked={!skipped.has(key)}
                onChange={(event) => onToggle([key], event.target.checked)}
              />
              {content}
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
