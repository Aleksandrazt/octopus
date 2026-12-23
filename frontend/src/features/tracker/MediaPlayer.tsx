import { ChevronLeft, ChevronRight, Download, LoaderCircle } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Select } from "@/components/ui/Field";

import { mediaSrc, subtitleSrc, type TrackedItem, type TrackedMedia } from "./api";
import { useUpdateMedia } from "./hooks";
import {
  audioLabel,
  isOpenable,
  isReadable,
  isWatchable,
  mediaTitle,
  subtitleLabel,
} from "./media";

interface MediaPlayerProps {
  readonly item: TrackedItem;
  readonly startId: string;
  readonly onClose: () => void;
}

/**
 * Просмотр прямо в трекере: видео со звуковой дорожкой и субтитрами по умолчанию,
 * PDF — во встроенной читалке. Серии переключаются кнопками и списком, после конца
 * серии сразу включается следующая
 */
export function MediaPlayer({ item, startId, onClose }: MediaPlayerProps) {
  const playlist = item.media.filter(
    (media) => isOpenable(media) || (media.kind === "video" && media.playback === "preparing"),
  );
  const [currentId, setCurrentId] = useState(startId);
  const index = Math.max(
    0,
    playlist.findIndex((media) => media.id === currentId),
  );
  const current = playlist[index];
  const previous = playlist[index - 1];
  const next = playlist[index + 1];

  return (
    <Dialog
      open
      size="wide"
      closeOnOutsideClick
      onOpenChange={(open) => !open && onClose()}
      title={item.title}
      description={current ? mediaTitle(current) : undefined}
    >
      {current ? (
        <div className="flex flex-col gap-3">
          <Viewer key={current.id} media={current} onEnded={() => next && setCurrentId(next.id)} />
          <div className="flex flex-wrap items-center gap-2">
            {playlist.length > 1 ? (
              <>
                <Button
                  disabled={!previous}
                  onClick={() => previous && setCurrentId(previous.id)}
                  aria-label="Предыдущая серия"
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <Select
                  aria-label="Серия"
                  className="w-auto max-w-xs"
                  value={current.id}
                  onChange={(event) => setCurrentId(event.target.value)}
                >
                  {playlist.map((media) => (
                    <option key={media.id} value={media.id}>
                      {mediaTitle(media)}
                    </option>
                  ))}
                </Select>
                <Button
                  disabled={!next}
                  onClick={() => next && setCurrentId(next.id)}
                  aria-label="Следующая серия"
                >
                  <ChevronRight className="size-4" />
                </Button>
              </>
            ) : null}
            {current.audioTracks.length > 1 ? <AudioSwitch media={current} /> : null}
            <a
              href={mediaSrc(current.contentUrl)}
              download={current.fileName}
              className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm text-muted hover:bg-raised hover:text-ink"
            >
              <Download className="size-4" />
              Скачать
            </a>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted">Нечего показать: файлы ещё готовятся или удалены.</p>
      )}
    </Dialog>
  );
}

interface ViewerProps {
  readonly media: TrackedMedia;
  readonly onEnded: () => void;
}

function Viewer({ media, onEnded }: ViewerProps) {
  if (isReadable(media)) {
    return (
      <iframe
        title={media.fileName}
        src={mediaSrc(media.contentUrl)}
        className="h-[75vh] w-full rounded-lg border border-line bg-white"
      />
    );
  }
  if (!isWatchable(media)) {
    return (
      <div className="flex aspect-video items-center justify-center gap-2 rounded-lg bg-black text-sm text-muted">
        <LoaderCircle className="size-4 animate-spin" />
        Готовлю видео к просмотру: перепаковываю и достаю субтитры…
      </div>
    );
  }
  const subtitles = media.subtitleTracks.filter((track) => track.text);
  return (
    // Субтитры подключаются дорожками <track>: включить и выключить их можно в меню видео
    <video
      controls
      autoPlay
      preload="metadata"
      src={mediaSrc(media.streamUrl)}
      onEnded={onEnded}
      className="max-h-[75vh] w-full rounded-lg bg-black"
    >
      {subtitles.map((track, position) => (
        <track
          key={track.index}
          kind="subtitles"
          src={subtitleSrc(media, track)}
          srcLang={track.language ?? undefined}
          label={subtitleLabel(track, position)}
          default={track.index === media.defaultSubtitle}
        />
      ))}
    </video>
  );
}

/**
 * Смена основной дорожки: браузер играет только первую, поэтому видео перепаковывается
 * заново, и пока оно готовится, показывается заглушка
 */
function AudioSwitch({ media }: { readonly media: TrackedMedia }) {
  const update = useUpdateMedia();
  return (
    <Select
      aria-label="Звуковая дорожка"
      className="w-auto max-w-xs"
      value={media.mainAudio ?? ""}
      disabled={update.isPending || media.playback === "preparing"}
      onChange={(event) => update.mutate({ id: media.id, mainAudio: Number(event.target.value) })}
    >
      {media.audioTracks.map((track, position) => (
        <option key={track.index} value={track.index}>
          {audioLabel(track, position)}
        </option>
      ))}
    </Select>
  );
}
