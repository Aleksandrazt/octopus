import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button, Input, Select } from "@/components/ui";

import { pastedImages, type Area, type TaskKind } from "./api";
import { boardScope, useBoard } from "./board";
import { useAddTaskImages, useCreateTask } from "./hooks";
import { PendingImages, PickImages } from "./TaskImages";
import { KIND_VIEWS } from "./kindViews";

function readLastArea(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Быстрая запись: сервис, текст и Enter; выбранный сервис запоминается до следующего раза */
export function QuickAdd({
  kind,
  areas,
  onAdded,
}: {
  readonly kind: TaskKind;
  readonly areas: ReadonlyArray<Area>;
  readonly onAdded: (area: string) => void;
}) {
  const board = useBoard();
  const lastAreaKey = `center.${boardScope(board, "lastArea")}`;
  const [chosen, setChosen] = useState(() => readLastArea(lastAreaKey));
  // Выбранную часть проекта могли удалить: тогда запись идёт в первую
  const area = areas.find((item) => item.area === chosen)?.area ?? areas[0]?.area ?? "general";
  const [text, setText] = useState("");
  const [shots, setShots] = useState<File[]>([]);
  const create = useCreateTask();
  const attach = useAddTaskImages();
  const addShots = (files: File[]) => setShots((current) => [...current, ...files]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    let id: string;
    try {
      id = await create.mutateAsync({ kind, area, text: value });
    } catch {
      // Ошибку показывает мутация, текст остаётся для повтора
      return;
    }
    if (shots.length) attach.mutate({ id, files: shots });
    setShots([]);
    setText("");
    onAdded(area);
    try {
      localStorage.setItem(lastAreaKey, area);
    } catch {
      // Без хранилища выбор живёт до перезагрузки
    }
  }

  return (
    <form onSubmit={submit} aria-label="Быстрая запись" className="flex flex-col gap-2">
      {/* Скриншоты лежат под строкой ввода, чтобы не сжимать поле текста */}
      <div className="flex flex-wrap gap-2 sm:flex-nowrap">
        <Select
          aria-label={board.words.area}
          value={area}
          onChange={(event) => setChosen(event.target.value)}
          className="w-full sm:w-44 sm:shrink-0"
        >
          {areas.map((item) => (
            <option key={item.area} value={item.area}>
              {item.title}
            </option>
          ))}
        </Select>
        <Input
          aria-label={`Новый ${KIND_VIEWS[kind].noun}`}
          placeholder={KIND_VIEWS[kind].placeholder}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onPaste={(event) => pastedImages(event, addShots)}
          className="min-w-0 flex-1"
        />
        <span className="flex items-center">
          <PickImages label="Прикрепить скриншот" onFiles={addShots} />
        </span>
        <Button type="submit" variant="primary" disabled={create.isPending || !text.trim()}>
          <Plus className="size-4" />
          Записать
        </Button>
      </div>
      <PendingImages
        files={shots}
        onRemove={(index) => setShots((current) => current.filter((_, at) => at !== index))}
      />
    </form>
  );
}
