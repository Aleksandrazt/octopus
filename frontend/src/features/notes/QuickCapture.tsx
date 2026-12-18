import { Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button, Card, Chip, Textarea } from "@/components/ui";

import { NOTE_KINDS, type NoteKind, type NotePlace } from "./api";
import { useCreateNote } from "./hooks";
import { BODY_LENGTH, hashtags, KIND_VIEWS } from "./options";

interface QuickCaptureProps {
  /** Запись ложится в открытую папку; из «Всех» и «Входящих» — во «Входящие» */
  readonly place: NotePlace;
}

/**
 * Быстрая запись мысли: текст как есть, #слова становятся тегами, как в боте.
 * Ctrl+Enter сохраняет, не отрывая рук от клавиатуры
 */
export function QuickCapture({ place }: QuickCaptureProps) {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<NoteKind>("note");
  const create = useCreateNote();
  const body = text.trim();

  const save = () => {
    if (!body || create.isPending) {
      return;
    }
    create.mutate(
      {
        body,
        kind,
        tags: hashtags(body),
        folderId: typeof place === "string" ? undefined : place.folderId,
      },
      {
        onSuccess: () => {
          setText("");
          toast.success(`${KIND_VIEWS[kind].label} сохранена`);
        },
      },
    );
  };

  return (
    <Card padding="sm" className="flex flex-col gap-2">
      <Textarea
        aria-label="Новая запись"
        placeholder="Запиши мысль, идею или цель. #слова станут тегами"
        maxLength={BODY_LENGTH}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            save();
          }
        }}
        className="min-h-16 border-transparent bg-transparent"
      />
      <div className="flex flex-wrap items-center gap-1">
        <div role="group" aria-label="Вид новой записи" className="flex flex-wrap gap-1">
          {NOTE_KINDS.map((option) => {
            const { label, icon: Icon } = KIND_VIEWS[option];
            return (
              <Chip key={option} pressed={kind === option} onClick={() => setKind(option)}>
                <Icon className="size-3.5" />
                {label}
              </Chip>
            );
          })}
        </div>
        <span className="ml-auto hidden text-xs text-faint sm:inline">Ctrl+Enter</span>
        <Button variant="primary" size="sm" disabled={!body || create.isPending} onClick={save}>
          <Send className="size-3.5" />
          Сохранить
        </Button>
      </div>
    </Card>
  );
}
