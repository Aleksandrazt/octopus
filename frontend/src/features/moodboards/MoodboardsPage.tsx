import { ArrowLeft, FolderPlus, Palette, Pencil, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { SECTIONS } from "@/app/sections";
import { Slot } from "@/app/Slot";
import type { SlotContracts } from "@/app/slotRegistry";
import {
  ActionButton,
  Button,
  Confirm,
  EmptyState,
  FileDropZone,
  IconButton,
  InlineNotice,
  LoadingNote,
  NoResults,
  PageTitle,
  SearchInput,
  SectionHeader,
} from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { AddBoardsDialog } from "./AddBoardsDialog";
import type { Folder, FolderList } from "./api";
import { BoardGrid } from "./BoardGrid";
import { FolderCards } from "./FolderCards";
import { FolderDialog } from "./FolderDialog";
import { useDeleteFolder, useFolders } from "./hooks";
import { boardsWord } from "./options";

const SEARCH_DELAY_MS = 300;

/**
 * Открыто ли окно: правка, просмотр или подтверждение. Вставка и перетаскивание в нём
 * не должны открывать поверх ещё и окно добавления
 */
function hasOpenDialog(): boolean {
  return document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

interface MoodboardsProps {
  /** Адрес главной мудбордов; папки открываются под ним */
  readonly basePath: string;
  /** Место для кнопок: шапка раздела или строка над содержимым вкладки */
  readonly renderHeader: (actions: ReactNode) => ReactNode;
}

/** Раздел «Мудборды» со своей шапкой */
export function MoodboardsPage() {
  return (
    <Moodboards
      basePath="/moodboards"
      renderHeader={(actions) => <SectionHeader section={SECTIONS.moodboards} actions={actions} />}
    />
  );
}

/** Мудборды внутри чужого раздела, например вкладкой дневника: шапка у него своя */
export function MoodboardsTab({ basePath }: SlotContracts["diaryMoodboards"]) {
  return (
    <Moodboards
      basePath={basePath}
      renderHeader={(actions) => (
        <div className="mx-auto flex w-full max-w-6xl justify-end gap-2 px-4 pt-4 md:px-8">
          {actions}
        </div>
      )}
    />
  );
}

/** На главной папки и мудборды без папки, по адресу папки — её мудборды */
function Moodboards({ basePath, renderHeader }: MoodboardsProps) {
  const { folderId } = useParams();
  const { data, isPending, isError, error } = useFolders();
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  // Файлы для окна добавления; null — окно закрыто
  const [files, setFiles] = useState<ReadonlyArray<File> | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const folder = data?.folders.find(({ id }) => id === folderId);
  const add = () => setFiles([]);

  const content = (list: FolderList) => {
    if (query) {
      return (
        <BoardGrid
          filter={{ search: query, folderId }}
          ordered={false}
          empty={<NoResults onReset={() => setSearch("")} />}
        />
      );
    }
    if (folderId) {
      return folder ? (
        <FolderView key={folder.id} folder={folder} basePath={basePath} onAdd={add} />
      ) : (
        <InlineNotice>Такой папки нет: возможно, её удалили.</InlineNotice>
      );
    }
    return <Overview list={list} basePath={basePath} onAdd={add} />;
  };

  return (
    <div className="flex h-full flex-col">
      {renderHeader(
        <>
          <ActionButton
            icon={FolderPlus}
            label="Новая папка"
            onClick={() => setCreatingFolder(true)}
          />
          <ActionButton variant="primary" icon={Plus} label="Добавить мудборды" onClick={add} />
        </>,
      )}
      <FileDropZone
        pasteAnywhere
        dropLabel="Отпусти, чтобы добавить мудборды"
        className="min-h-0 flex-1"
        onFiles={(added) => !hasOpenDialog() && setFiles(added)}
      >
        <div className="h-full overflow-y-auto">
          <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-6 md:px-8">
            {folderId ? (
              <Link
                to={basePath}
                className="flex items-center gap-1 self-start text-sm text-muted hover:text-ink"
              >
                <ArrowLeft className="size-4" />
                Все папки
              </Link>
            ) : null}
            {data?.total ? (
              <SearchInput
                value={search}
                onValueChange={setSearch}
                placeholder={folder ? `Поиск в папке «${folder.title}»` : "Название или заметка"}
                aria-label="Поиск по мудбордам"
              />
            ) : null}
            {isPending ? <LoadingNote /> : null}
            {isError ? (
              <InlineNotice>Не удалось загрузить папки: {error.message}</InlineNotice>
            ) : null}
            {data ? content(data) : null}
          </div>
        </div>
      </FileDropZone>
      {files ? (
        <AddBoardsDialog
          folderId={folder?.id ?? null}
          files={files}
          onClose={() => setFiles(null)}
        />
      ) : null}
      {creatingFolder ? <FolderDialog onClose={() => setCreatingFolder(false)} /> : null}
    </div>
  );
}

interface OverviewProps {
  readonly list: FolderList;
  readonly basePath: string;
  readonly onAdd: () => void;
}

/** Главная: папки, а под ними мудборды без папки */
function Overview({ list, basePath, onAdd }: OverviewProps) {
  if (!list.total && !list.folders.length) {
    return (
      <EmptyState
        icon={Palette}
        action={
          <Button variant="primary" onClick={onAdd}>
            <Plus className="size-4" />
            Добавить мудборды
          </Button>
        }
      >
        Здесь живут мудборды по темам. Разложи их по папкам и свяжи с книгой, фильмом или игрой из
        трекера. Уже лежащие в дневнике можно перенести: открой их тег и нажми «В мудборды».
      </EmptyState>
    );
  }
  return (
    <>
      {list.folders.length ? <FolderCards folders={list.folders} basePath={basePath} /> : null}
      {list.unfiled ? (
        <section aria-label="Без папки" className="flex flex-col gap-3">
          <h2 className="flex items-baseline gap-2 font-semibold">
            Без папки
            <span className="text-sm font-normal text-faint">{list.unfiled}</span>
          </h2>
          <BoardGrid filter={{ unfiled: true }} ordered empty={null} />
        </section>
      ) : null}
    </>
  );
}

interface FolderViewProps {
  readonly folder: Folder;
  readonly basePath: string;
  readonly onAdd: () => void;
}

function FolderView({ folder, basePath, onAdd }: FolderViewProps) {
  const [editing, setEditing] = useState(false);
  const remove = useDeleteFolder();
  const navigate = useNavigate();
  const empty: ReactNode = (
    <EmptyState
      icon={Palette}
      action={
        <Button variant="primary" onClick={onAdd}>
          <Plus className="size-4" />
          Добавить мудборды
        </Button>
      }
    >
      В папке пока пусто.
    </EmptyState>
  );
  return (
    <section aria-label={folder.title} className="flex flex-col gap-4 [overflow-wrap:anywhere]">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <PageTitle>{folder.title}</PageTitle>
          <p className="text-sm text-muted">
            {folder.boards} {boardsWord(folder.boards)}
          </p>
          {folder.trackerItemId ? (
            <Slot name="moodboardTrackerLink" props={{ itemId: folder.trackerItemId }} />
          ) : null}
          {folder.description ? (
            <p className="mt-2 max-w-prose text-sm whitespace-pre-wrap">{folder.description}</p>
          ) : null}
        </div>
        <IconButton label="Изменить папку" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label="Удалить папку">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить папку?"
          subject={folder.title}
          description="Мудборды останутся в списке «Без папки»."
          confirmLabel="Удалить"
          onConfirm={() =>
            remove.mutate(folder.id, {
              onSuccess: () => void navigate(basePath, { replace: true }),
            })
          }
        />
      </header>
      <BoardGrid filter={{ folderId: folder.id }} ordered empty={empty} />
      {editing ? <FolderDialog folder={folder} onClose={() => setEditing(false)} /> : null}
    </section>
  );
}
