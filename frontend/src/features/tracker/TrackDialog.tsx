import { useId, useState } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";

import type { MediaChanges, TrackedMedia } from "./api";
import { useUpdateMedia } from "./hooks";
import { audioLabel, subtitleLabel } from "./media";

/** Выбор основной звуковой дорожки и субтитров по умолчанию */
export function TrackDialog({
  media,
  onClose,
}: {
  readonly media: TrackedMedia;
  readonly onClose: () => void;
}) {
  const update = useUpdateMedia();
  const [audio, setAudio] = useState(media.mainAudio);
  const [subtitle, setSubtitle] = useState(media.defaultSubtitle);
  const audioName = useId();
  const subtitleName = useId();
  const save = async () => {
    const changes: MediaChanges = {
      ...(audio !== null && audio !== media.mainAudio ? { mainAudio: audio } : {}),
      ...(subtitle !== media.defaultSubtitle ? { defaultSubtitle: subtitle } : {}),
    };
    if (Object.keys(changes).length) {
      await update.mutateAsync({ id: media.id, ...changes });
    }
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Дорожки и субтитры"
      description={media.fileName}
    >
      <div className="flex flex-col gap-5">
        {media.audioTracks.length ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-xs font-medium text-muted">Основная озвучка</legend>
            {media.audioTracks.map((track, position) => (
              <Choice
                key={track.index}
                name={audioName}
                checked={audio === track.index}
                onSelect={() => setAudio(track.index)}
                label={audioLabel(track, position)}
                note={track.default ? "по умолчанию в файле" : undefined}
              />
            ))}
          </fieldset>
        ) : null}
        {media.subtitleTracks.length ? (
          <fieldset className="flex flex-col gap-1.5">
            <legend className="mb-1 text-xs font-medium text-muted">Субтитры по умолчанию</legend>
            <Choice
              name={subtitleName}
              checked={subtitle === null}
              onSelect={() => setSubtitle(null)}
              label="Без субтитров"
            />
            {media.subtitleTracks.map((track, position) => (
              <Choice
                key={track.index}
                name={subtitleName}
                checked={subtitle === track.index}
                disabled={!track.text}
                onSelect={() => setSubtitle(track.index)}
                label={subtitleLabel(track, position)}
              />
            ))}
          </fieldset>
        ) : null}
        {audio !== media.mainAudio && media.audioTracks.length > 1 ? (
          <p className="text-xs text-warning">
            Видео перепакуется с выбранной озвучкой: для фильма это займёт несколько минут.
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Оставить как есть</Button>
          <Button variant="primary" disabled={update.isPending} onClick={() => void save()}>
            Сохранить
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

interface ChoiceProps {
  readonly name: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
  readonly label: string;
  readonly note?: string;
}

function Choice({ name, checked, disabled = false, onSelect, label, note }: ChoiceProps) {
  return (
    <label
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-raised",
        disabled && "cursor-not-allowed opacity-50",
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="accent-section-tracker"
      />
      <span>{label}</span>
      {note ? <span className="text-xs text-faint">{note}</span> : null}
    </label>
  );
}
