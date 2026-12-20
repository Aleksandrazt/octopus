import { ImageIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { CoverBadge } from "@/components/ui/Cover";
import { Dialog } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";

import type { Entry, Template } from "./api";
import { dayCoverChoice } from "./dayCover";
import { useMakeDayCover } from "./hooks";

/** Обложку выбирают, когда в дне больше одного фото: иначе выбирать не из чего */
const MIN_PICTURES = 2;

interface DayCoverPickerProps {
  readonly entries: ReadonlyArray<Entry>;
  readonly templates: ReadonlyArray<Template>;
}

/** Кнопка «Обложка дня»: окно со всеми фото дня, выбранное станет картинкой дня в календаре */
export function DayCoverPicker({ entries, templates }: DayCoverPickerProps) {
  const [open, setOpen] = useState(false);
  const makeCover = useMakeDayCover();
  const { pictures, currentId } = dayCoverChoice(entries, templates);
  if (pictures.length < MIN_PICTURES) {
    return null;
  }

  return (
    <>
      <Button
        className="shrink-0 whitespace-nowrap"
        aria-label="Обложка дня"
        onClick={() => setOpen(true)}
      >
        <ImageIcon className="size-4" />
        {/* На телефоне рядом с датой помещается только значок */}
        <span className="hidden sm:inline">Обложка дня</span>
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Обложка дня"
        description="Это фото будет на дне в календаре. Можно выбрать из любой записи дня."
        closeOnOutsideClick
      >
        <ul aria-label="Фото дня" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {pictures.map((photo) => {
            const current = photo.id === currentId;
            const label = photo.caption ?? "Фото без подписи";
            return (
              <li key={photo.id} className="relative">
                <button
                  type="button"
                  aria-label={current ? `${label} — обложка дня` : `Сделать обложкой: ${label}`}
                  aria-pressed={current}
                  disabled={makeCover.isPending}
                  onClick={() =>
                    current
                      ? setOpen(false)
                      : makeCover.mutate(photo.id, { onSuccess: () => setOpen(false) })
                  }
                  className={cn(
                    "block aspect-square w-full overflow-hidden rounded-lg border-2 transition-colors",
                    current ? "border-accent" : "border-transparent hover:border-line",
                  )}
                >
                  <img src={photo.src} alt="" loading="lazy" className="size-full object-cover" />
                </button>
                {current ? <CoverBadge /> : null}
              </li>
            );
          })}
        </ul>
      </Dialog>
    </>
  );
}
