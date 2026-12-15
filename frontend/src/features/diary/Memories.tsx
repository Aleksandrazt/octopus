import { History, ImageOff, Shuffle, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { IconButton } from "@/components/ui/Button";

import type { Entry } from "./api";
import { formatShortDay, yearsAgoLabel, yearsBetween } from "./dates";
import { useOnThisDay, useRandomMemories } from "./hooks";
import { MediaPreview } from "./MediaPreview";

interface OnThisDayProps {
  /** День, для которого ищутся записи прошлых лет */
  readonly on: string;
  readonly title: string;
}

/** Записи прошлых лет за тот же день, как «В этот день» в фотоальбоме телефона */
export function OnThisDay({ on, title }: OnThisDayProps) {
  const { data: entries, isPending, isError, error } = useOnThisDay(on);
  return (
    <MemoriesSection icon={<History className="size-4 text-rose-300" />} title={title}>
      {isPending ? <Hint>Загрузка…</Hint> : null}
      {isError ? <Hint>Не удалось загрузить: {error.message}</Hint> : null}
      {entries?.length === 0 ? <Hint>В этот день в прошлые годы записей нет.</Hint> : null}
      {entries?.map((entry) => (
        <MemoryCard
          key={entry.id}
          entry={entry}
          badge={yearsAgoLabel(yearsBetween(entry.date, on))}
        />
      ))}
    </MemoriesSection>
  );
}

/** Случайная подборка записей; «Перемешать» запрашивает новую */
export function RandomMemories() {
  const { data: entries, isPending, isError, error, refetch, isFetching } = useRandomMemories();
  return (
    <MemoriesSection
      icon={<Sparkles className="size-4 text-amber-300" />}
      title="Воспоминания"
      action={
        <IconButton label="Перемешать" disabled={isFetching} onClick={() => void refetch()}>
          <Shuffle className="size-4" />
        </IconButton>
      }
    >
      {isPending ? <Hint>Загрузка…</Hint> : null}
      {isError ? <Hint>Не удалось загрузить: {error.message}</Hint> : null}
      {entries?.length === 0 ? <Hint>Здесь появятся случайные записи из дневника.</Hint> : null}
      {entries?.map((entry) => (
        <MemoryCard key={entry.id} entry={entry} badge={formatShortDay(entry.date)} />
      ))}
    </MemoriesSection>
  );
}

interface MemoriesSectionProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

function MemoriesSection({ icon, title, action, children }: MemoriesSectionProps) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="flex h-8 items-center gap-2 text-sm font-semibold">
        {icon}
        {title}
        <span className="ml-auto">{action}</span>
      </h2>
      {children}
    </section>
  );
}

function Hint({ children }: { readonly children: ReactNode }) {
  return <p className="text-sm text-muted">{children}</p>;
}

/** Карточка записи: обложка, метка времени, заголовок и начало текста */
function MemoryCard({ entry, badge }: { readonly entry: Entry; readonly badge: string }) {
  // Видео обложкой — только если в записи нет ни одного фото
  const cover = entry.photos.find((photo) => photo.kind === "photo") ?? entry.photos[0];
  const summary = entry.title ?? entry.text ?? cover?.caption ?? "Без заголовка";
  return (
    <Link
      to={`/diary/day/${entry.date}`}
      aria-label={`${badge}: ${summary}`}
      className="group flex gap-3 overflow-hidden rounded-xl border border-line bg-panel p-2 hover:border-rose-400/60"
    >
      <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-raised">
        {cover ? (
          <MediaPreview media={cover} alt="" className="size-full" />
        ) : (
          <ImageOff className="size-5 text-faint" />
        )}
      </span>
      <span className="min-w-0 py-0.5">
        <span className="block text-xs text-rose-300">{badge}</span>
        <span className="mt-0.5 line-clamp-2 block text-sm group-hover:text-ink">{summary}</span>
      </span>
    </Link>
  );
}
