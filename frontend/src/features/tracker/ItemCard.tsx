import {
  BookHeart,
  BookPlus,
  Check,
  ExternalLink,
  FilePen,
  FilePlus2,
  MonitorPlay,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Star,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";
import { formatShortDay } from "@/lib/dates";
import { safeHref } from "@/lib/safeHref";

import { imageSrc, type TrackedItem } from "./api";
import { CompleteDialog } from "./CompleteDialog";
import { distinction } from "./duplicates";
import {
  useAddToDiary,
  useCreatePublicationDraft,
  useDeleteItem,
  useDiaryConnected,
  usePublicationsConnected,
  useRestartItem,
  useShownPass,
  useUpdateItem,
} from "./hooks";
import { EditItemDialog } from "./ItemForm";
import { startMedia } from "./media";
import { MediaPlayer } from "./MediaPlayer";
import { PassSelect } from "./PassSelect";
import {
  KIND_LABELS,
  MAX_RATING,
  NEXT_STEP_LABELS,
  isFinished,
  progressText,
  RESTART_LABELS,
  STATUS_TONES,
  type TrackerShelf,
} from "./options";

interface ItemCardProps {
  readonly item: TrackedItem;
  readonly shelf: TrackerShelf;
  /** В списке есть позиция с тем же названием: карточке нужна примета, чем они отличаются */
  readonly repeated?: boolean;
}

/** Карточка позиции: обложка из первого кадра, оценка, прогресс и быстрые действия */
export function ItemCard({ item, shelf, repeated = false }: ItemCardProps) {
  const [editing, setEditing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [watching, setWatching] = useState<string | null>(null);
  // Прошлый раз показывается поверх общих полей позиции и только для просмотра
  const { pass, shown, passId, setPassId } = useShownPass(item);
  const current = pass === undefined;
  const firstMedia = startMedia(item);
  const itemHref = safeHref(shown.url);
  const update = useUpdateItem(item.id);
  const remove = useDeleteItem();
  const addToDiary = useAddToDiary();
  const restart = useRestartItem();
  const diaryConnected = useDiaryConnected();
  const [cover] = item.images;
  const Icon = shelf.icon;
  const progress = progressText(shown.kind, shown.season, shown.progress, shown.progressTotal);
  const nextStep =
    current && item.status === "in_progress" ? NEXT_STEP_LABELS[item.kind] : undefined;
  // Импортированное — прошлое: запись в дневник задним числом не предлагаем
  const canAddToDiary =
    current &&
    diaryConnected &&
    item.status === "completed" &&
    !item.diaryEntryId &&
    !item.imported;

  return (
    <li
      aria-label={item.title}
      className="group flex flex-col overflow-hidden rounded-xl border border-line bg-panel hover:border-section-tracker/50"
    >
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={`Открыть: ${item.title}`}
        className="relative aspect-video bg-raised"
      >
        {cover ? (
          <img src={imageSrc(cover)} alt="" className="size-full object-cover" loading="lazy" />
        ) : (
          <Icon className="absolute inset-0 m-auto size-10 text-faint" />
        )}
        <span
          className={cn(
            "absolute top-2 left-2 rounded px-1.5 py-0.5 text-[11px] backdrop-blur",
            STATUS_TONES[shown.status],
          )}
        >
          {shelf.statuses[shown.status]}
        </span>
        {shown.rating !== null ? (
          <span
            aria-label={`Оценка ${shown.rating} из ${MAX_RATING}`}
            className="absolute top-2 right-2 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-xs font-semibold text-rating"
          >
            <Star className="size-3 fill-current" />
            {shown.rating}
          </span>
        ) : null}
      </button>
      <div className="flex flex-1 flex-col gap-1 px-3 py-2.5">
        {item.passes.length ? (
          <PassSelect
            passes={item.passes}
            value={passId}
            onChange={setPassId}
            className="mb-1 self-start"
          />
        ) : null}
        <p className="line-clamp-2 text-sm font-medium">{item.title}</p>
        <p className="line-clamp-2 text-xs break-words text-muted">
          {[
            shelf.kinds.length > 1 ? KIND_LABELS[item.kind] : null,
            repeated ? distinction(item) : item.creator,
            shown.platform,
            item.year,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {progress ? <p className="text-xs text-info">{progress}</p> : null}
        {shown.finishedAt ? (
          <p className="text-xs text-faint">
            {shelf.statuses[shown.status]} {formatShortDay(shown.finishedAt)}
            {shown.diaryEntryId ? (
              <BookHeart
                aria-label="Есть запись в дневнике"
                className="ml-1 inline size-3 text-danger"
              />
            ) : null}
          </p>
        ) : null}
        <div className="mt-auto flex items-center justify-end pt-1">
          {itemHref ? (
            <a
              href={itemHref}
              target="_blank"
              rel="noreferrer noopener"
              aria-label={`Ссылка: ${item.title}`}
              className="mr-auto inline-flex size-8 items-center justify-center text-muted hover:text-ink"
            >
              <ExternalLink className="size-3.5" />
            </a>
          ) : null}
          {firstMedia ? (
            <IconButton
              label={`${firstMedia.kind === "video" ? "Смотреть" : "Читать"}: ${item.title}`}
              className="hover:text-success"
              onClick={() => setWatching(firstMedia.id)}
            >
              <MonitorPlay className="size-4" />
            </IconButton>
          ) : null}
          {nextStep ? (
            <IconButton
              label={`${nextStep}: ${item.title}`}
              disabled={update.isPending}
              onClick={() => update.mutate({ progress: (item.progress ?? 0) + 1 })}
            >
              <Plus className="size-4" />
            </IconButton>
          ) : null}
          {current && item.status === "planned" ? (
            <IconButton
              label={`${shelf.statuses.in_progress}: ${item.title}`}
              disabled={update.isPending}
              onClick={() => update.mutate({ status: "in_progress" })}
            >
              <Play className="size-4" />
            </IconButton>
          ) : null}
          {current && item.status === "in_progress" ? (
            <IconButton
              label={`${shelf.statuses.completed}: ${item.title}`}
              disabled={update.isPending}
              className="hover:text-success"
              onClick={() => setCompleting(true)}
            >
              <Check className="size-4" />
            </IconButton>
          ) : null}
          {current && isFinished(item.status) ? (
            <Confirm
              trigger={
                <IconButton
                  label={`${RESTART_LABELS[item.kind]}: ${item.title}`}
                  disabled={restart.isPending}
                >
                  <RotateCcw className="size-4" />
                </IconButton>
              }
              title={`${RESTART_LABELS[item.kind]}?`}
              subject={item.title}
              description="Этот раз целиком — оценка, мысли, даты, прогресс, запись в дневнике и пост — сохранится в истории, его можно будет открыть на карточке. Позиция начнётся заново с сегодняшнего дня."
              confirmLabel={RESTART_LABELS[item.kind]}
              confirmVariant="primary"
              onConfirm={() => restart.mutate(item.id)}
            />
          ) : null}
          {canAddToDiary ? (
            <IconButton
              label={`Добавить в дневник: ${item.title}`}
              disabled={addToDiary.isPending}
              className="hover:text-danger"
              onClick={() => addToDiary.mutate(item.id)}
            >
              <BookPlus className="size-4" />
            </IconButton>
          ) : null}
          <PublicationDraftLink item={shown} canCreate={current} />
          <IconButton label={`Изменить: ${item.title}`} onClick={() => setEditing(true)}>
            <Pencil className="size-3.5" />
          </IconButton>
          <Confirm
            trigger={
              <IconButton label={`Удалить: ${item.title}`}>
                <Trash2 className="size-3.5" />
              </IconButton>
            }
            title="Удалить из трекера?"
            subject={item.title}
            description="Запись трекера, кадры и прикреплённые файлы удалятся без возможности восстановления. Запись в дневнике останется."
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(item.id)}
          />
        </div>
      </div>
      {editing ? (
        <EditItemDialog
          shelf={shelf}
          item={item}
          initialPassId={passId}
          open
          onOpenChange={setEditing}
        />
      ) : null}
      {watching ? (
        <MediaPlayer item={item} startId={watching} onClose={() => setWatching(null)} />
      ) : null}
      {completing ? (
        <CompleteDialog item={item} shelf={shelf} onClose={() => setCompleting(false)} />
      ) : null}
    </li>
  );
}

interface PublicationDraftLinkProps {
  readonly item: TrackedItem;
  /** У прошлого раза заготовку только открывают: новая создаётся для нынешнего */
  readonly canCreate: boolean;
}

/** Ссылка на заготовку поста или кнопка, которая её создаёт, если публикации подключены */
function PublicationDraftLink({ item, canCreate }: PublicationDraftLinkProps) {
  const publicationsConnected = usePublicationsConnected();
  const createDraft = useCreatePublicationDraft();
  if (item.publicationId) {
    return (
      <Link
        to={`/publications/${item.publicationId}`}
        aria-label={`Открыть заготовку поста: ${item.title}`}
        title="Открыть заготовку поста"
        className="inline-flex size-8 items-center justify-center rounded-md text-rating hover:bg-raised"
      >
        <FilePen className="size-4" />
      </Link>
    );
  }
  return canCreate && publicationsConnected && !item.imported ? (
    <IconButton
      label={`Создать заготовку поста: ${item.title}`}
      disabled={createDraft.isPending}
      className="hover:text-rating"
      onClick={() => createDraft.mutate(item.id)}
    >
      <FilePlus2 className="size-4" />
    </IconButton>
  ) : null;
}
