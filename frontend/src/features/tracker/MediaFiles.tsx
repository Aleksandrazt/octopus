import { AudioLines, Download, FilePlus2, Play, Trash2 } from "lucide-react";
import { useCallback, useState, type KeyboardEvent } from "react";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Field";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";

import { mediaSrc, type MediaChanges, type TrackedItem, type TrackedMedia } from "./api";
import {
  hasTrackChoice,
  useMediaUploads,
  useRemoveMedia,
  useUpdateMedia,
  type MediaUpload,
} from "./hooks";
import { formatDuration, formatSize, isOpenable, MEDIA_ACCEPT, showsNumbers } from "./media";
import { MediaPlayer } from "./MediaPlayer";
import { DASHED_UPLOAD } from "./options";
import { TrackDialog } from "./TrackDialog";

const NUMBER_PATTERN = /^\d{0,5}$/;

/**
 * Фильмы, серии и книги позиции: загрузка с ходом, номера серий, которые можно поправить
 * руками, выбор основной дорожки и субтитров, просмотр и скачивание
 */
export function MediaFiles({ item }: { readonly item: TrackedItem }) {
  const [choosing, setChoosing] = useState<string[]>([]);
  const [watching, setWatching] = useState<string | null>(null);
  const askTracks = useCallback(
    (media: TrackedMedia) => setChoosing((current) => [...current, media.id]),
    [],
  );
  const { uploads, upload } = useMediaUploads(item.id, askTracks);
  const numbered = showsNumbers(item.kind, item.media);
  // Окно дорожек открывается по очереди для каждого загруженного видео с выбором
  const choosingMedia = item.media.find((media) => media.id === choosing[0]);

  return (
    <section aria-label="Файлы" className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-xs font-medium text-muted">Фильм, серии и книги</h3>
      <FileDropZone
        dropLabel="Отпусти, чтобы прикрепить файлы"
        onFiles={(files) => void upload(files)}
      >
        <div className="flex flex-col gap-2">
          {item.media.length ? (
            <ul className="flex flex-col divide-y divide-line rounded-md border border-line">
              {item.media.map((media) => (
                <MediaRow
                  key={media.id}
                  media={media}
                  numbered={numbered}
                  onWatch={() => setWatching(media.id)}
                  onTracks={() => setChoosing((current) => [...current, media.id])}
                />
              ))}
            </ul>
          ) : (
            <p className="text-xs text-faint">
              Прикрепи фильм, серии или книгу, чтобы смотреть и читать прямо здесь. Номера серий
              возьмутся из имён файлов — их можно поправить.
            </p>
          )}
          {uploads.map((entry) => (
            <UploadProgress key={entry.key} upload={entry} />
          ))}
          <label className={DASHED_UPLOAD}>
            <FilePlus2 className="size-4" />
            Прикрепить файлы
            <input
              type="file"
              accept={MEDIA_ACCEPT}
              multiple
              aria-label="Прикрепить фильм, серии или книгу"
              className="sr-only"
              onChange={(event) => {
                void upload([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </label>
          <DropHint />
        </div>
      </FileDropZone>
      {choosingMedia ? (
        <TrackDialog
          media={choosingMedia}
          onClose={() => setChoosing((current) => current.slice(1))}
        />
      ) : null}
      {watching ? (
        <MediaPlayer item={item} startId={watching} onClose={() => setWatching(null)} />
      ) : null}
    </section>
  );
}

function UploadProgress({ upload }: { readonly upload: MediaUpload }) {
  const percent = Math.round(upload.progress * 100);
  return (
    <div className="flex flex-col gap-1 text-xs text-muted">
      <span className="truncate">
        {percent < 100 ? `Загружаю ${upload.name}: ${percent}%` : `Читаю дорожки ${upload.name}…`}
      </span>
      <progress
        aria-label={`Загрузка ${upload.name}`}
        max={100}
        value={percent}
        className="h-1 w-full overflow-hidden rounded accent-section-tracker"
      />
    </div>
  );
}

const STATE_LABELS: Readonly<Record<TrackedMedia["playback"], string | null>> = {
  ready: null,
  preparing: "готовится к просмотру",
  failed: "не подготовлено",
};

interface MediaRowProps {
  readonly media: TrackedMedia;
  readonly numbered: boolean;
  readonly onWatch: () => void;
  readonly onTracks: () => void;
}

function MediaRow({ media, numbered, onWatch, onTracks }: MediaRowProps) {
  const update = useUpdateMedia();
  const remove = useRemoveMedia();
  const save = (changes: MediaChanges) => update.mutate({ id: media.id, ...changes });
  const state = media.kind === "video" ? STATE_LABELS[media.playback] : null;
  const name = media.title ?? media.fileName;

  return (
    <li className="flex flex-wrap items-center gap-2 px-2 py-1.5" aria-label={name}>
      {numbered ? (
        <div className="flex items-center gap-1">
          <NumberInput
            label={`Сезон: ${name}`}
            placeholder="С"
            value={media.season}
            onSave={(season) => save({ season })}
          />
          <NumberInput
            label={`Серия: ${name}`}
            placeholder="№"
            value={media.episode}
            onSave={(episode) => save({ episode })}
          />
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <TitleInput media={media} onSave={(title) => save({ title })} />
        <span className="truncate text-[11px] text-faint" title={media.playbackError ?? undefined}>
          {[
            media.title ? media.fileName : null,
            formatSize(media.size),
            formatDuration(media.duration),
            state,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      <div className="flex items-center">
        {isOpenable(media) ? (
          <IconButton
            label={`${media.kind === "video" ? "Смотреть" : "Читать"}: ${name}`}
            className="hover:text-success"
            onClick={onWatch}
          >
            <Play className="size-4" />
          </IconButton>
        ) : null}
        {hasTrackChoice(media) ? (
          <IconButton label={`Дорожки и субтитры: ${name}`} onClick={onTracks}>
            <AudioLines className="size-4" />
          </IconButton>
        ) : null}
        <a
          href={mediaSrc(media.contentUrl)}
          download={media.fileName}
          aria-label={`Скачать: ${name}`}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted hover:bg-raised hover:text-ink"
        >
          <Download className="size-3.5" />
        </a>
        <Confirm
          trigger={
            <IconButton label={`Удалить файл: ${name}`}>
              <Trash2 className="size-3.5" />
            </IconButton>
          }
          title="Удалить файл?"
          subject={media.fileName}
          description="Удалится с диска без возможности восстановления."
          confirmLabel="Удалить"
          onConfirm={() => remove.mutate(media.id)}
        />
      </div>
    </li>
  );
}

interface NumberInputProps {
  readonly label: string;
  readonly placeholder: string;
  readonly value: number | null;
  readonly onSave: (value: number | null) => void;
}

/** Номер сезона или серии: сохраняется, когда фокус уходит из поля или нажат Enter */
function NumberInput({ label, placeholder, value, onSave }: NumberInputProps) {
  const [text, setText] = useState(value === null ? "" : String(value));
  const [saved, setSaved] = useState(value);
  // Номер поменялся на сервере (другая вкладка, пересчёт): показать его
  if (saved !== value) {
    setSaved(value);
    setText(value === null ? "" : String(value));
  }
  const commit = () => {
    const next = text.trim() ? Number(text) : null;
    if (next !== value) {
      onSave(next);
    }
  };
  return (
    <Input
      aria-label={label}
      placeholder={placeholder}
      inputMode="numeric"
      value={text}
      className="w-12 px-1.5 text-center"
      onChange={(event) => NUMBER_PATTERN.test(event.target.value) && setText(event.target.value)}
      onBlur={commit}
      onKeyDown={blurOnEnter}
    />
  );
}

function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") {
    event.preventDefault();
    event.currentTarget.blur();
  }
}

/** Название файла: пустое поле возвращает имя файла */
function TitleInput({
  media,
  onSave,
}: {
  readonly media: TrackedMedia;
  readonly onSave: (title: string | null) => void;
}) {
  const [text, setText] = useState(media.title ?? "");
  return (
    <input
      aria-label={`Название: ${media.fileName}`}
      value={text}
      placeholder={media.fileName}
      maxLength={200}
      className="truncate bg-transparent text-sm text-ink placeholder:text-ink focus:outline-none focus:placeholder:text-faint"
      onChange={(event) => setText(event.target.value)}
      onBlur={() => {
        const next = text.trim() || null;
        if (next !== media.title) {
          onSave(next);
        }
      }}
      onKeyDown={blurOnEnter}
    />
  );
}
