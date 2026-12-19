import { Check, X } from "lucide-react";
import { useState } from "react";

import { IconButton, Input } from "@/components/ui";
import { FOCUS_RING } from "@/components/ui/styles";
import { cn } from "@/lib/cn";

import type { TagUsage } from "./api";
import { useCreateFolder, useRenameFolder } from "./hooks";

interface NameFormProps {
  readonly label: string;
  readonly initial: string;
  /** Есть — переименование этой папки, нет — новая папка */
  readonly folderId?: string;
  readonly onDone: () => void;
  readonly onCreated?: (id: string) => void;
}

/** Поле названия папки: Enter сохраняет, Esc отменяет */
export function NameForm({ label, initial, folderId, onDone, onCreated }: NameFormProps) {
  const [name, setName] = useState(initial);
  const create = useCreateFolder();
  const rename = useRenameFolder();
  const pending = create.isPending || rename.isPending;

  const save = () => {
    const value = name.trim();
    if (!value || value === initial) {
      onDone();
      return;
    }
    if (folderId) {
      rename.mutate({ id: folderId, name: value }, { onSuccess: onDone });
    } else {
      create.mutate(value, {
        onSuccess: (id) => {
          onCreated?.(id);
          onDone();
        },
      });
    }
  };

  return (
    <form
      className="flex items-center gap-0.5"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <Input
        aria-label={label}
        autoFocus
        maxLength={100}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && onDone()}
      />
      <IconButton size="sm" type="submit" label="Сохранить папку" disabled={pending}>
        <Check className="size-3.5" />
      </IconButton>
      <IconButton size="sm" label="Отменить" onClick={onDone}>
        <X className="size-3.5" />
      </IconButton>
    </form>
  );
}

interface TagCloudProps {
  readonly tags: ReadonlyArray<TagUsage>;
  readonly active: string | undefined;
  readonly onTag: (tag: string | undefined) => void;
}

/** Теги записей: нажатие отбирает записи с тегом, повторное снимает отбор */
export function TagCloud({ tags, active, onTag }: TagCloudProps) {
  return (
    <section aria-label="Теги" className="flex flex-col gap-2">
      <h2 className="px-2 text-xs font-semibold tracking-wide text-faint uppercase">Теги</h2>
      <div className="flex flex-wrap gap-1 px-1">
        {tags.map(({ name, count }) => (
          <button
            key={name}
            type="button"
            aria-pressed={active === name}
            onClick={() => onTag(active === name ? undefined : name)}
            className={cn(
              "rounded-full px-2 py-0.5 text-xs transition-colors",
              FOCUS_RING,
              active === name
                ? "bg-section-notes/20 text-section-notes"
                : "text-muted hover:bg-raised hover:text-ink",
            )}
          >
            #{name} <span className="text-faint">{count}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
