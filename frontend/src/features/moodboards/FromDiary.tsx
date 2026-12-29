import { Palette } from "lucide-react";
import { useState } from "react";

import type { SlotContracts } from "@/app/slotRegistry";
import { Button, Dialog, Input, Switch } from "@/components/ui";
import { formatShortDay } from "@/lib/dates";

import { useFolderChoice } from "./folderChoice";
import { FolderField } from "./FolderField";
import { useAddBoards } from "./hooks";
import { BOARD_TITLE_MAX } from "./options";

type FromDiaryProps = SlotContracts["diaryTaggedPhotosActions"];
type DiaryPhoto = FromDiaryProps["photos"][number];

/** Файл фото из дневника: картинка забирается в браузер и уходит в мудборды */
async function photoFile(photo: DiaryPhoto): Promise<File> {
  const response = await fetch(photo.src);
  if (!response.ok) {
    throw new Error("не удалось взять фото из дневника");
  }
  return new File([await response.arrayBuffer()], photo.id, { type: photo.contentType });
}

/** Название из подписи; подпись дневника бывает длиннее, чем название мудборда */
const defaultTitle = (photo: DiaryPhoto) =>
  photo.caption.slice(0, BOARD_TITLE_MAX).trim() || `Мудборд от ${formatShortDay(photo.day)}`;

/** Подпись, которая не попала в название целиком, уходит в заметки, чтобы не потеряться */
const notesOf = (photo: DiaryPhoto, title: string) =>
  photo.caption === title ? undefined : photo.caption;

/** Кнопка у фото с тегом: переносит выбранные фото дневника в мудборды */
export function FromDiaryButton(props: FromDiaryProps) {
  const [open, setOpen] = useState(false);
  return props.photos.length ? (
    <>
      <Button onClick={() => setOpen(true)}>
        <Palette className="size-4" />В мудборды
      </Button>
      {open ? <FromDiaryDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  ) : null;
}

function FromDiaryDialog({
  tag,
  photos,
  removePhoto,
  refresh,
  onClose,
}: FromDiaryProps & { readonly onClose: () => void }) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(
    () => new Set(photos.map(({ id }) => id)),
  );
  const [titles, setTitles] = useState<Readonly<Record<string, string>>>({});
  const [removing, setRemoving] = useState(true);
  const [saving, setSaving] = useState(false);
  // Сколько фото осталось в дневнике, потому что такие картинки уже были в мудбордах
  const [kept, setKept] = useState(0);
  const [removingKept, setRemovingKept] = useState(false);
  const folder = useFolderChoice(null);
  const add = useAddBoards();
  const titleOf = (photo: DiaryPhoto) => titles[photo.id] ?? defaultTitle(photo);
  // Перенесённые фото пропадают из дневника, поэтому счёт идёт по тем, что ещё показаны
  const selected = photos.filter(({ id }) => chosen.has(id));
  const ready = selected.length > 0 && selected.every((photo) => titleOf(photo).trim());

  const toggle = (id: string) =>
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });

  const send = async () => {
    setSaving(true);
    let duplicatesKept = 0;
    const removeStored = (photo: DiaryPhoto) => async (duplicate: boolean) => {
      if (duplicate && !removingKept) {
        duplicatesKept += 1;
        return;
      }
      await removePhoto(photo.id);
    };
    try {
      const folderId = await folder.resolve();
      const { failed } = await add.mutateAsync(
        // Свежие фото идут первыми, а новый мудборд встаёт в конец папки: порядок сохраняется
        selected.map((photo) => {
          const title = titleOf(photo).trim();
          return {
            file: () => photoFile(photo),
            draft: { title, notes: notesOf(photo, title), folderId, madeOn: photo.day },
            onStored: removing ? removeStored(photo) : undefined,
          };
        }),
      );
      if (removing) {
        await refresh();
      }
      setKept(duplicatesKept);
      if (!failed && !duplicatesKept) {
        onClose();
      }
    } catch {
      // Уведомление об ошибке папки уже показала мутация; выбор остаётся в окне
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !saving && onClose()}
      title="В мудборды"
      description={`Фото с тегом #${tag}`}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Button
          size="sm"
          className="self-start"
          onClick={() => setChosen(new Set(selected.length ? [] : photos.map(({ id }) => id)))}
        >
          {selected.length ? "Снять выбор" : "Выбрать все"}
        </Button>
        <ul aria-label="Фото" className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">
          {photos.map((photo) => (
            <li key={photo.id} className="flex items-center gap-3">
              <input
                type="checkbox"
                aria-label={`Выбрать: ${defaultTitle(photo)}`}
                checked={chosen.has(photo.id)}
                className="size-4 shrink-0 accent-accent"
                onChange={() => toggle(photo.id)}
              />
              <img
                src={photo.src}
                alt=""
                loading="lazy"
                className="size-16 shrink-0 rounded-md bg-black/30 object-contain"
              />
              <Input
                aria-label={`Название: ${defaultTitle(photo)}`}
                value={titleOf(photo)}
                maxLength={BOARD_TITLE_MAX}
                disabled={!chosen.has(photo.id)}
                onChange={({ target }) =>
                  setTitles((current) => ({ ...current, [photo.id]: target.value }))
                }
              />
            </li>
          ))}
        </ul>
        <FolderField choice={folder} />
        <Switch
          checked={removing}
          disabled={saving}
          onChange={setRemoving}
          label="Убрать из дневника"
          hint="Фото удалится из записи только после того, как сохранится в мудбордах. Сами записи останутся"
        />
        {removing && kept ? (
          <Switch
            checked={removingKept}
            disabled={saving}
            onChange={setRemovingKept}
            label="Убрать и дубли"
            hint={`Осталось в дневнике: ${kept}. Такие картинки уже есть в мудбордах со своими названиями. Подпись фото из дневника удалится вместе с ним`}
          />
        ) : null}
        <div className="flex justify-end gap-2">
          <Button disabled={saving} onClick={onClose}>
            Отмена
          </Button>
          <Button type="submit" variant="primary" disabled={!ready || !folder.ready || saving}>
            {saving ? "Переношу…" : `${removing ? "Перенести" : "Скопировать"}: ${selected.length}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
