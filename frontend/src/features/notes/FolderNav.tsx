import { Folder, FolderPlus, Inbox, Layers, Pencil, Trash2 } from "lucide-react";
import { useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { Confirm, IconButton } from "@/components/ui";
import { FOCUS_RING } from "@/components/ui/styles";
import { cn } from "@/lib/cn";

import type { FolderUsage, NotePlace } from "./api";
import { NOTE_DRAG_TYPE, REVEAL_ON_HOVER } from "./options";
import { useDeleteFolder, useFolders, useInboxCount, useMoveNote, useTags } from "./hooks";
import { NameForm, TagCloud } from "./FolderForms";

/**
 * Место под кнопки папки справа от счётчика. Оно есть у каждой строки, даже без кнопок,
 * поэтому счётчики «Входящих» и папок стоят в одну колонку
 */
const ACTIONS_SLOT = "flex w-[50px] shrink-0 justify-end gap-0.5";

/** Подсказка к «Входящим»: что это за место и что с ним делать */
const INBOX_HINT =
  "Записи без папки: сюда попадает всё, что записано быстро в боте или в поле сверху. " +
  "Разложи их по папкам, когда будет время";

interface FolderNavProps {
  readonly place: NotePlace;
  readonly tag: string | undefined;
  readonly onPlace: (place: NotePlace) => void;
  readonly onTag: (tag: string | undefined) => void;
}

function samePlace(a: NotePlace, b: NotePlace): boolean {
  return typeof a === "string" || typeof b === "string" ? a === b : a.folderId === b.folderId;
}

/** Боковая панель: все записи, «Входящие», папки со счётчиками и облако тегов */
export function FolderNav({ place, tag, onPlace, onTag }: FolderNavProps) {
  const folders = useFolders().data ?? [];
  const tags = useTags().data ?? [];
  const inboxCount = useInboxCount().data;
  const [adding, setAdding] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <nav aria-label="Папки" className="flex flex-col gap-0.5">
        <PlaceRow>
          <PlaceLink
            icon={<Layers className="size-4" />}
            active={place === "all"}
            onClick={() => onPlace("all")}
          >
            Все записи
          </PlaceLink>
        </PlaceRow>
        <PlaceRow>
          <PlaceLink
            icon={<Inbox className="size-4" />}
            active={place === "inbox"}
            onClick={() => onPlace("inbox")}
            count={inboxCount}
            hint={INBOX_HINT}
            dropTo={{ folderId: null, name: "Входящие" }}
          >
            Входящие
          </PlaceLink>
        </PlaceRow>
        {folders.map((folder) => (
          <FolderLink
            key={folder.id}
            folder={folder}
            active={samePlace(place, { folderId: folder.id })}
            onOpen={() => onPlace({ folderId: folder.id })}
            onDeleted={() => samePlace(place, { folderId: folder.id }) && onPlace("inbox")}
          />
        ))}
        {adding ? (
          <NameForm
            label="Название папки"
            initial=""
            onDone={() => setAdding(false)}
            onCreated={(id) => onPlace({ folderId: id })}
          />
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className={cn(
              "flex h-8 items-center gap-2 rounded-md px-2 text-sm text-faint hover:text-ink",
              FOCUS_RING,
            )}
          >
            <FolderPlus className="size-4" />
            Новая папка
          </button>
        )}
      </nav>
      {tags.length ? <TagCloud tags={tags} active={tag} onTag={onTag} /> : null}
    </div>
  );
}

interface PlaceRowProps {
  readonly children: ReactNode;
  /** Кнопки папки: переименовать и удалить */
  readonly actions?: ReactNode;
}

/** Строка места в панели: ссылка со счётчиком и место под кнопки одной ширины у всех */
function PlaceRow({ children, actions }: PlaceRowProps) {
  return (
    <div className="group flex items-center gap-0.5">
      {children}
      <div className={ACTIONS_SLOT}>{actions}</div>
    </div>
  );
}

interface PlaceLinkProps {
  readonly icon: ReactNode;
  readonly active: boolean;
  readonly onClick: () => void;
  readonly count?: number;
  /** Пояснение при наведении, например что такое «Входящие» */
  readonly hint?: string;
  /** Куда переносится запись, брошенная на это место */
  readonly dropTo?: { readonly folderId: string | null; readonly name: string };
  readonly children: ReactNode;
}

function PlaceLink({ icon, active, onClick, count, hint, dropTo, children }: PlaceLinkProps) {
  const move = useMoveNote();
  const [over, setOver] = useState(false);
  const accepts = (event: DragEvent) =>
    dropTo !== undefined && event.dataTransfer.types.includes(NOTE_DRAG_TYPE);
  return (
    <button
      type="button"
      title={hint}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      onDragOver={(event) => {
        if (!accepts(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false);
        const id = event.dataTransfer.getData(NOTE_DRAG_TYPE);
        if (!dropTo || !id) return;
        event.preventDefault();
        move.mutate(
          { id, folderId: dropTo.folderId },
          { onSuccess: () => toast.success(`Перенесено в «${dropTo.name}»`) },
        );
      }}
      className={cn(
        "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-sm transition-colors",
        FOCUS_RING,
        active ? "bg-raised text-ink" : "text-muted hover:bg-raised/60 hover:text-ink",
        over && "bg-section-notes/15 text-ink ring-1 ring-section-notes/60",
      )}
    >
      {icon}
      <span className="truncate">{children}</span>
      {count !== undefined ? <span className="ml-auto text-xs text-faint">{count}</span> : null}
    </button>
  );
}

interface FolderLinkProps {
  readonly folder: FolderUsage;
  readonly active: boolean;
  readonly onOpen: () => void;
  readonly onDeleted: () => void;
}

function FolderLink({ folder, active, onOpen, onDeleted }: FolderLinkProps) {
  const [renaming, setRenaming] = useState(false);
  const remove = useDeleteFolder();
  if (renaming) {
    return (
      <NameForm
        label="Новое название папки"
        initial={folder.name}
        folderId={folder.id}
        onDone={() => setRenaming(false)}
      />
    );
  }
  return (
    <PlaceRow
      actions={
        <>
          <IconButton
            size="sm"
            label={`Переименовать папку ${folder.name}`}
            onClick={() => setRenaming(true)}
            className={REVEAL_ON_HOVER}
          >
            <Pencil className="size-3" />
          </IconButton>
          <Confirm
            title="Удалить папку?"
            subject={folder.name}
            description="Записи из неё не удалятся, а вернутся во «Входящие»."
            confirmLabel="Удалить папку"
            onConfirm={() => remove.mutate(folder.id, { onSuccess: onDeleted })}
            trigger={
              <IconButton
                size="sm"
                label={`Удалить папку ${folder.name}`}
                className={REVEAL_ON_HOVER}
              >
                <Trash2 className="size-3" />
              </IconButton>
            }
          />
        </>
      }
    >
      <PlaceLink
        icon={<Folder className="size-4" />}
        active={active}
        onClick={onOpen}
        count={folder.count}
        dropTo={{ folderId: folder.id, name: folder.name }}
      >
        {folder.name}
      </PlaceLink>
    </PlaceRow>
  );
}
