import { Archive, CalendarCheck, NotebookPen, Tag } from "lucide-react";
import { useState } from "react";

import { SECTIONS } from "@/app/sections";
import { WritingTabs } from "@/components/layout/WritingTabs";
import {
  Button,
  EmptyState,
  FilterBar,
  FilterGroup,
  FilterMenu,
  FilterOption,
  InlineNotice,
  NoResults,
  SearchInput,
  SectionHeader,
  LoadingNote,
  SideFilters,
} from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import { NOTE_KINDS, type Note, type NoteFilter, type NoteKind } from "./api";
import { FolderNav } from "./FolderNav";
import { useNoteList, usePlaceTitle } from "./hooks";
import { NoteCard } from "./NoteCard";
import { NoteEditor } from "./NoteEditor";
import { KIND_VIEWS } from "./options";
import { placeParam, useNoteParams } from "./params";
import { QuickCapture } from "./QuickCapture";

const SEARCH_DELAY_MS = 300;

/**
 * Раздел заметок: быстрая запись, папки и теги, поиск и список записей. Запись
 * открывается в окне редактора по ?note=, поэтому на неё можно сослаться из плана дня
 */
export function NotesPage() {
  const { filter: params, openNoteId, update } = useNoteParams();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const filter: NoteFilter = { ...params, search: debouncedSearch || undefined };
  const kinds = params.kinds ?? [];
  const placeTitle = usePlaceTitle(params.place);

  const toggleKind = (kind: NoteKind) => {
    const next = kinds.includes(kind) ? kinds.filter((item) => item !== kind) : [...kinds, kind];
    update({ kind: next.join(",") });
  };
  const chosen = [
    ...NOTE_KINDS.filter((kind) => kinds.includes(kind)).map((kind) => KIND_VIEWS[kind].plural),
    filter.dayPlan && "В плане дня",
    filter.archived && "Архив",
    filter.tag && `#${filter.tag}`,
  ].filter(Boolean);
  const openNote = (id: string) => update({ note: id });
  const showTag = (tag: string | undefined) => update({ tag: tag ?? "" });

  return (
    <div className="flex h-full flex-col">
      <SectionHeader section={SECTIONS.notes} tabs={<WritingTabs />} />
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 md:grid-cols-[13rem_1fr] md:px-8">
          <aside className="md:sticky md:top-0 md:self-start">
            <SideFilters
              label="Папки и теги"
              sideFrom="md"
              choice={`${placeParam(params.place)}#${params.tag ?? ""}`}
              chosen={placeTitle}
            >
              <FolderNav
                place={filter.place}
                tag={filter.tag}
                onPlace={(place) => update({ place: placeParam(place) })}
                onTag={showTag}
              />
            </SideFilters>
          </aside>
          <div className="flex min-w-0 flex-col gap-4">
            <QuickCapture place={filter.place} />
            <FilterBar
              active={chosen.length > 0}
              onReset={() => update({ kind: "", tag: "", day: "", archived: "" })}
              lead={
                <SearchInput
                  value={search}
                  onValueChange={setSearch}
                  clearable
                  placeholder="Поиск по словам, началу слова и шагам целей"
                  aria-label="Поиск"
                />
              }
            >
              <FilterMenu label="Отбор" chosen={chosen.join(", ")}>
                <FilterGroup label="Показать">
                  {NOTE_KINDS.map((kind) => {
                    const { plural, icon: Icon } = KIND_VIEWS[kind];
                    return (
                      <FilterOption
                        key={kind}
                        selected={kinds.includes(kind)}
                        onSelect={() => toggleKind(kind)}
                      >
                        <Icon className="size-3.5" />
                        {plural}
                      </FilterOption>
                    );
                  })}
                  <FilterOption
                    selected={Boolean(filter.dayPlan)}
                    onSelect={() => update({ day: filter.dayPlan ? "" : "1" })}
                  >
                    <CalendarCheck className="size-3.5" />В плане дня
                  </FilterOption>
                  <FilterOption
                    selected={Boolean(filter.archived)}
                    onSelect={() => update({ archived: filter.archived ? "" : "1" })}
                  >
                    <Archive className="size-3.5" />
                    Архив
                  </FilterOption>
                  {filter.tag ? (
                    <FilterOption selected onSelect={() => showTag(undefined)}>
                      <Tag className="size-3.5" />#{filter.tag}
                    </FilterOption>
                  ) : null}
                </FilterGroup>
              </FilterMenu>
            </FilterBar>
            <NoteList
              filter={filter}
              onOpen={openNote}
              onTag={showTag}
              onReset={() => {
                setSearch("");
                update({ kind: "", tag: "", day: "" });
              }}
            />
          </div>
        </div>
      </div>
      {openNoteId ? (
        <NoteEditor key={openNoteId} id={openNoteId} onClose={() => update({ note: "" })} />
      ) : null}
    </div>
  );
}

interface NoteListProps {
  readonly filter: NoteFilter;
  readonly onOpen: (id: string) => void;
  readonly onTag: (tag: string) => void;
  /** Сбрасывает поиск, виды, тег и отметку плана дня; папка и архив остаются */
  readonly onReset: () => void;
}

/** Закреплённые записи идут отдельной группой над остальными */
function groups(notes: ReadonlyArray<Note>) {
  const pinned = notes.filter((note) => note.pinned);
  const rest = notes.filter((note) => !note.pinned);
  return [
    { title: "Закреплённые", notes: pinned },
    { title: pinned.length ? "Остальные" : null, notes: rest },
  ].filter((group) => group.notes.length);
}

function NoteList({ filter, onOpen, onTag, onReset }: NoteListProps) {
  const { notes, isPending, isError, error, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useNoteList(filter);

  if (isPending) {
    return <LoadingNote />;
  }
  if (isError) {
    return <InlineNotice>Не удалось загрузить заметки: {error.message}</InlineNotice>;
  }
  if (!notes.length) {
    if (filter.search || filter.tag || filter.kinds?.length || filter.dayPlan) {
      return <NoResults onReset={onReset} />;
    }
    return (
      <EmptyState icon={NotebookPen}>
        {filter.archived
          ? "В архиве пусто."
          : "Здесь пусто. Запиши мысль в поле выше или просто напиши боту в Telegram."}
      </EmptyState>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      {groups(notes).map((group) => (
        <section key={group.title ?? "all"} aria-label={group.title ?? "Записи"}>
          {group.title ? (
            <h2 className="mb-2 text-xs font-semibold tracking-wide text-faint uppercase">
              {group.title}
            </h2>
          ) : null}
          <ul className="flex flex-col gap-1.5">
            {group.notes.map((note) => (
              <NoteCard key={note.id} note={note} onOpen={() => onOpen(note.id)} onTag={onTag} />
            ))}
          </ul>
        </section>
      ))}
      {hasNextPage ? (
        <Button
          className="self-center"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {isFetchingNextPage ? "Загрузка…" : "Показать ещё"}
        </Button>
      ) : null}
    </div>
  );
}
