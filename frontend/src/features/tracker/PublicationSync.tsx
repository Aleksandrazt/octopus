import { RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";

import { API_BASE_URL } from "@/api/gateway";
import type { SlotContracts } from "@/app/slotRegistry";
import { Button, Dialog, InlineNotice, LoadingNote } from "@/components/ui";
import { ignoreHandled } from "@/lib/promises";

import type { ChosenMaterials, SyncMaterials } from "./api";
import {
  materialsCount,
  useAddSyncMaterials,
  usePublicationsConnected,
  useSyncMaterials,
  type SyncChoice,
} from "./hooks";

/** Начало ключа источника у публикаций из трекера: item_source в publication_sync.py */
const TRACKER_SOURCE = "tracker:";
const TITLE = "Синхронизировать с трекером";

/**
 * Кнопка у публикации, созданной из позиции: картинки, цитаты и заметки, которых нет
 * в карточке трекера или в самой публикации, переносятся по выбору в обе стороны
 */
export function PublicationSyncButton({
  publicationId,
  sourceKey,
  flush,
  refresh,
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
      {open ? (
        <SyncDialog
          publicationId={publicationId}
          refresh={refresh}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

/** Что будет с отмеченным; у прошлого раза свои заметки, а кадры и цитаты у позиции общие */
function describeSync({ itemTitle, pastPass, notes }: SyncMaterials) {
  const pass =
    pastPass !== null && notes.length
      ? ` Пост о прошлом разе, поэтому заметки попадут в «Раз ${pastPass}».`
      : "";
  return `Отмеченное дополнит «${itemTitle}» и публикацию.${pass} То, что там уже есть, не изменится`;
}

interface SyncDialogProps {
  readonly publicationId: string;
  /** Показать в редакторе то, что добавилось в публикацию */
  readonly refresh: () => Promise<void>;
  readonly onClose: () => void;
}

function SyncDialog({ publicationId, refresh, onClose }: SyncDialogProps) {
  const { data, isPending, isError, error } = useSyncMaterials(publicationId);
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={TITLE}
      description={data ? describeSync(data.tracker) : undefined}
    >
      {isPending ? <LoadingNote /> : null}
      {isError ? (
        <InlineNotice>Не удалось сравнить с трекером: {error.message}</InlineNotice>
      ) : null}
      {data ? (
        <SyncForm
          publicationId={publicationId}
          refresh={refresh}
          missing={data}
          onClose={onClose}
        />
      ) : null}
    </Dialog>
  );
}

interface SyncFormProps extends SyncDialogProps {
  /** Чего нет в трекере и чего нет в публикации */
  readonly missing: Readonly<Record<keyof SyncChoice, SyncMaterials>>;
}

/** Ключи записей: картинки и цитаты по UUID, заметки по тексту */
function materialKeys({ images, quotes, notes }: SyncMaterials): ChosenMaterials {
  return { images: images.map(({ id }) => id), quotes: quotes.map(({ id }) => id), notes };
}

function pickMaterials(materials: SyncMaterials, picked: ReadonlySet<string>): ChosenMaterials {
  const { images, quotes, notes } = materialKeys(materials);
  const chosen = (keys: ReadonlyArray<string>) => keys.filter((key) => picked.has(key));
  return { images: chosen(images), quotes: chosen(quotes), notes: chosen(notes) };
}

function SyncForm({ publicationId, refresh, missing, onClose }: SyncFormProps) {
  const add = useAddSyncMaterials(publicationId, refresh);
  // В трекер по умолчанию идёт всё новое. В публикацию — только отмеченное руками: среди
  // недостающего есть и то, что автор убрал из поста намеренно
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => {
    const { images, quotes, notes } = materialKeys(missing.tracker);
    return new Set([...images, ...quotes, ...notes]);
  });
  const choice: SyncChoice = {
    tracker: pickMaterials(missing.tracker, picked),
    publication: pickMaterials(missing.publication, picked),
  };
  const count = materialsCount(choice.tracker) + materialsCount(choice.publication);
  const toggle = (keys: ReadonlyArray<string>, checked: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      keys.forEach((key) => (checked ? next.add(key) : next.delete(key)));
      return next;
    });

  if (
    !materialsCount(materialKeys(missing.tracker)) &&
    !materialsCount(materialKeys(missing.publication))
  ) {
    return <p className="text-sm text-muted">В публикации и карточке трекера всё одинаково.</p>;
  }
  const side = { picked, onToggle: toggle };
  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(choice, { onSuccess: onClose });
      }}
    >
      <SyncSide
        {...side}
        title="В трекер"
        notesTitle="Заметки из плана"
        materials={missing.tracker}
      />
      <SyncSide
        {...side}
        title="В публикацию"
        hint="Есть в карточке, но не в посте. Отметь, что добавить"
        notesTitle="Заметки из карточки"
        materials={missing.publication}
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

interface SyncSideProps extends Pick<MaterialGroupProps, "picked" | "onToggle"> {
  readonly title: string;
  readonly hint?: string;
  readonly notesTitle: string;
  readonly materials: SyncMaterials;
}

/** Новое для одной стороны; когда переносить нечего, её нет */
function SyncSide({ title, hint, notesTitle, materials, ...group }: SyncSideProps) {
  const { images, quotes, notes } = materials;
  if (!materialsCount(materialKeys(materials))) {
    return null;
  }
  return (
    <section aria-label={title} className="flex flex-col gap-4">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint ? <p className="text-xs text-faint">{hint}</p> : null}
      </div>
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
        title={notesTitle}
        rows={notes.map((note) => ({
          key: note,
          content: <span className="min-w-0 break-words">{note}</span>,
        }))}
      />
    </section>
  );
}

interface MaterialGroupProps {
  readonly title: string;
  readonly rows: ReadonlyArray<{ readonly key: string; readonly content: ReactNode }>;
  readonly picked: ReadonlySet<string>;
  readonly onToggle: (keys: ReadonlyArray<string>, checked: boolean) => void;
}

/** Новое одного вида: отметка у каждой записи и общая у заголовка; без записей группы нет */
function MaterialGroup({ title, rows, picked, onToggle }: MaterialGroupProps) {
  if (!rows.length) {
    return null;
  }
  const keys = rows.map(({ key }) => key);
  const left = keys.filter((key) => picked.has(key)).length;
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
                checked={picked.has(key)}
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
