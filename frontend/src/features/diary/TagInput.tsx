import { X } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";

import type { ControlProps } from "@/components/ui/Field";
import { Input } from "@/components/ui/Field";

import { useTags } from "./hooks";
import { addTags, MAX_TAGS } from "./tags";

interface TagInputProps {
  readonly value: ReadonlyArray<string>;
  readonly onChange: (tags: string[]) => void;
  readonly control: ControlProps;
}

/** Теги чипами: Enter или запятая добавляют, Backspace в пустом поле убирает последний */
export function TagInput({ value, onChange, control }: TagInputProps) {
  const [draft, setDraft] = useState("");
  const suggestionsId = useId();
  const { data: known = [] } = useTags();

  const commit = () => {
    if (draft.trim()) {
      onChange(addTags(value, draft));
    }
    setDraft("");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && !draft && value.length) {
      onChange(value.slice(0, -1));
    }
  };

  return (
    <div className="flex flex-col gap-2">
      {value.length ? (
        <ul aria-label="Теги фото" className="flex flex-wrap gap-1.5">
          {value.map((tag) => (
            <li
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-section-diary-deep/15 py-0.5 pr-1 pl-2.5 text-xs text-section-diary"
            >
              #{tag}
              <button
                type="button"
                aria-label={`Убрать тег ${tag}`}
                className="rounded-full p-0.5 hover:bg-section-diary-deep/30"
                onClick={() => onChange(value.filter((item) => item !== tag))}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        {...control}
        list={suggestionsId}
        value={draft}
        disabled={value.length >= MAX_TAGS}
        placeholder="море, семья, кот — Enter добавляет"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={commit}
      />
      <datalist id={suggestionsId}>
        {known
          .filter(({ name }) => !value.includes(name))
          .map(({ name }) => (
            <option key={name} value={name} />
          ))}
      </datalist>
    </div>
  );
}
