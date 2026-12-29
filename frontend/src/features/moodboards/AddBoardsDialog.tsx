import { ImagePlus, X } from "lucide-react";
import { useState } from "react";

import { Slot } from "@/app/Slot";
import {
  Button,
  buttonClassName,
  Dialog,
  DropHint,
  FileDropZone,
  IconButton,
  Input,
} from "@/components/ui";
import { imagesOnly } from "@/lib/files";

import { useFolderChoice } from "./folderChoice";
import { FolderField } from "./FolderField";
import { useAddBoards } from "./hooks";
import { BOARD_TITLE_MAX, IMAGE_TYPE_LIST, IMAGE_TYPES, titleFromFile } from "./options";

interface PendingBoard {
  readonly key: string;
  readonly file: File;
  readonly title: string;
}

let pendingCount = 0;

function pendingBoards(files: ReadonlyArray<File>): PendingBoard[] {
  return imagesOnly(files, IMAGE_TYPE_LIST).map((file) => ({
    key: String((pendingCount += 1)),
    file,
    title: titleFromFile(file.name),
  }));
}

interface AddBoardsDialogProps {
  /** Открытая папка: новые мудборды по умолчанию попадут в неё */
  readonly folderId: string | null;
  /** Файлы, брошенные или вставленные на страницу */
  readonly files: ReadonlyArray<File>;
  readonly onClose: () => void;
}

/** Новые мудборды: несколько картинок сразу, у каждой своё название, папка и связь общие */
export function AddBoardsDialog({ folderId, files, onClose }: AddBoardsDialogProps) {
  const [boards, setBoards] = useState(() => pendingBoards(files));
  const [trackerItemId, setTrackerItemId] = useState<string | null>(null);
  const folder = useFolderChoice(folderId);
  const add = useAddBoards();
  const [saving, setSaving] = useState(false);
  const append = (added: ReadonlyArray<File>) =>
    setBoards((current) => [...current, ...pendingBoards(added)]);
  const ready = boards.length > 0 && boards.every((board) => board.title.trim()) && folder.ready;

  const save = async () => {
    setSaving(true);
    try {
      const target = await folder.resolve();
      const { failed } = await add.mutateAsync(
        boards.map(({ file, title }) => ({
          file,
          draft: { title: title.trim(), folderId: target, trackerItemId },
        })),
      );
      // Повтор безопасен: уже сохранённые картинки сервис узнает и не задвоит
      if (!failed) {
        onClose();
      }
    } catch {
      // Уведомление об ошибке папки уже показала мутация; выбранные файлы остаются в окне
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} title="Новые мудборды">
      <FileDropZone pasteAnywhere disabled={saving} onFiles={append}>
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="flex flex-wrap items-center gap-2">
            <label className={buttonClassName({ className: "cursor-pointer" })}>
              <ImagePlus className="size-4" />
              Выбрать картинки
              <input
                type="file"
                accept={IMAGE_TYPES}
                multiple
                aria-label="Выбрать картинки"
                className="sr-only"
                onChange={(event) => {
                  append([...(event.target.files ?? [])]);
                  event.target.value = "";
                }}
              />
            </label>
            <DropHint />
          </div>
          {boards.length ? (
            <ul aria-label="Выбранные картинки" className="flex flex-col gap-2">
              {boards.map((board) => (
                <li key={board.key} className="flex items-center gap-2">
                  <Input
                    aria-label={`Название: ${board.file.name}`}
                    value={board.title}
                    maxLength={BOARD_TITLE_MAX}
                    onChange={({ target }) =>
                      setBoards((current) =>
                        current.map((other) =>
                          other.key === board.key ? { ...other, title: target.value } : other,
                        ),
                      )
                    }
                  />
                  <IconButton
                    label={`Убрать: ${board.file.name}`}
                    onClick={() =>
                      setBoards((current) => current.filter((other) => other.key !== board.key))
                    }
                  >
                    <X className="size-4" />
                  </IconButton>
                </li>
              ))}
            </ul>
          ) : null}
          <FolderField choice={folder} />
          <Slot
            name="moodboardTrackerPicker"
            props={{ itemId: trackerItemId, onChange: setTrackerItemId }}
          />
          <div className="flex justify-end gap-2">
            <Button onClick={onClose}>Отмена</Button>
            <Button type="submit" variant="primary" disabled={!ready || saving}>
              {saving ? "Сохраняю…" : "Добавить"}
            </Button>
          </div>
        </form>
      </FileDropZone>
    </Dialog>
  );
}
