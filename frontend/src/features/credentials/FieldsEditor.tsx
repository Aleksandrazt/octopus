import { Plus, X } from "lucide-react";
import type { FieldArrayWithId, FieldErrors, UseFormRegisterReturn } from "react-hook-form";

import { Button, IconButton } from "@/components/ui/Button";
import { FieldMessage, Input, REQUIRED } from "@/components/ui/Field";

/** Поля формы, которые нужны редактору доп. полей */
export interface FieldsFormValues {
  fields: { name: string; value: string }[];
}

interface FieldsEditorProps {
  readonly rows: ReadonlyArray<FieldArrayWithId<FieldsFormValues, "fields">>;
  /** Регистрирует название или значение поля строки в форме */
  readonly fieldProps: (index: number, part: "name" | "value") => UseFormRegisterReturn;
  readonly errors?: FieldErrors<FieldsFormValues>["fields"];
  /** Названия, которые предлагаются для вида записи и ещё не добавлены */
  readonly suggestions: ReadonlyArray<string>;
  readonly onAdd: (name: string) => void;
  readonly onRemove: (index: number) => void;
  /** Вызывается, когда пользователь закончил ввод значения поля */
  readonly onValueBlur: (index: number) => void;
}

/** Список открытых доп. полей «название — значение» с подсказками для вида записи */
export function FieldsEditor({
  rows,
  fieldProps,
  errors,
  suggestions,
  onAdd,
  onRemove,
  onValueBlur,
}: FieldsEditorProps) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-medium text-muted">Доп. поля</legend>
      {rows.map((row, index) => {
        const valueField = fieldProps(index, "value");
        const nameError = errors?.[index]?.name?.message;
        // Пустое название только краснеет, а текст показывается для повтора
        const nameText = nameError === REQUIRED ? undefined : nameError;
        const errorId = `${row.id}-error`;
        return (
          <div key={row.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] gap-1">
            <div className="group relative">
              <Input
                aria-label={`Название поля ${index + 1}`}
                aria-invalid={nameError !== undefined}
                aria-describedby={nameText ? errorId : undefined}
                placeholder="Название"
                {...fieldProps(index, "name")}
              />
              {nameText ? (
                <FieldMessage id={errorId} error>
                  {nameText}
                </FieldMessage>
              ) : null}
            </div>
            <Input
              aria-label={`Значение поля ${index + 1}`}
              autoComplete="off"
              spellCheck={false}
              placeholder="Значение"
              {...valueField}
              onBlur={(event) => {
                void valueField.onBlur(event);
                onValueBlur(index);
              }}
            />
            <IconButton label={`Удалить поле ${index + 1}`} onClick={() => onRemove(index)}>
              <X className="size-4" />
            </IconButton>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => onAdd("")}>
          <Plus className="size-3.5" />
          Поле
        </Button>
        {suggestions.map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => onAdd(name)}
            className="rounded-full border border-dashed border-line px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-ink"
          >
            + {name}
          </button>
        ))}
      </div>
      <p className="text-xs text-faint">
        Доп. поля хранятся открыто и видны в списке. Секрет указывай в основном значении.
      </p>
    </fieldset>
  );
}
