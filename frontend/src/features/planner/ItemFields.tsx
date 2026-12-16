import { Field, Input, Textarea } from "@/components/ui/Field";

import type { ItemErrors, ItemValues } from "./itemForm";

interface ItemFieldsProps {
  readonly values: ItemValues;
  readonly errors: ItemErrors;
  readonly onChange: (changes: Partial<ItemValues>) => void;
}

/** Название, время и заметка дела; время можно не указывать */
export function ItemFields({ values, errors, onChange }: ItemFieldsProps) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="Что сделать" required error={errors.title} className="col-span-2">
        {(control) => (
          <Input
            {...control}
            value={values.title}
            placeholder="Например, генуборка"
            onChange={(event) => onChange({ title: event.target.value })}
          />
        )}
      </Field>
      <Field label="Начало" error={errors.startTime} hint="Без времени — в список дня">
        {(control) => (
          <Input
            {...control}
            type="time"
            value={values.startTime}
            onChange={(event) => onChange({ startTime: event.target.value })}
          />
        )}
      </Field>
      <Field label="Конец" error={errors.endTime}>
        {(control) => (
          <Input
            {...control}
            type="time"
            value={values.endTime}
            onChange={(event) => onChange({ endTime: event.target.value })}
          />
        )}
      </Field>
      <Field label="Заметка" error={errors.notes} className="col-span-2">
        {(control) => (
          <Textarea
            {...control}
            className="min-h-14"
            value={values.notes}
            onChange={(event) => onChange({ notes: event.target.value })}
          />
        )}
      </Field>
    </div>
  );
}
