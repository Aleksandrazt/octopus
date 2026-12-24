import { useState } from "react";

import { Button, Input } from "@/components/ui";

/** Совпадает с PROJECT_NAME_LENGTH и AREA_TITLE_LENGTH в services/roadmap/limits.py */
const NAME_LENGTH = 100;

interface NameFormProps {
  readonly label: string;
  readonly submitLabel: string;
  readonly initial?: string;
  readonly pending: boolean;
  /** clear очищает поле, например после добавления части */
  readonly onSubmit: (name: string, clear: () => void) => void;
}

/** Одно поле названия с кнопкой: проект или его часть */
export function NameForm({ label, submitLabel, initial = "", pending, onSubmit }: NameFormProps) {
  const [name, setName] = useState(initial);
  const value = name.trim();
  return (
    <form
      className="flex flex-wrap gap-2 sm:flex-nowrap"
      onSubmit={(event) => {
        event.preventDefault();
        if (value && !pending) onSubmit(value, () => setName(""));
      }}
    >
      <Input
        autoFocus
        aria-label={label}
        placeholder={label}
        maxLength={NAME_LENGTH}
        value={name}
        onChange={(event) => setName(event.target.value)}
        className="min-w-0 flex-1"
      />
      <Button type="submit" variant="primary" disabled={!value || pending}>
        {submitLabel}
      </Button>
    </form>
  );
}
