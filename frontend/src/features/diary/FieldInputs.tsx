import { useMemo } from "react";

import { Field, Input } from "@/components/ui/Field";
import { cn } from "@/lib/cn";

import type { Template } from "./api";
import { useTemplateEntries } from "./hooks";
import { ListInput } from "./ListInput";
import { knownNames, labelWithUnit, type FieldInputs } from "./templates";

/** Поля шаблона: числа с единицей в подписи, текст, выбор варианта и списки строк */
export function TemplateInputs({
  template,
  inputs,
  errors,
  onInput,
}: {
  readonly template: Template;
  readonly inputs: FieldInputs;
  /** Текст ошибки по id поля или ключу ячейки списка (cellKey) */
  readonly errors: Readonly<Record<string, string>>;
  readonly onInput: (id: string, value: FieldInputs[string]) => void;
}) {
  // Прошлые записи нужны только спискам: из них подсказываются знакомые названия
  const hasList = template.fields.some(({ kind }) => kind === "list");
  const { data: entries } = useTemplateEntries(hasList ? template.id : undefined);
  // Подсказки по id поля-списка: пересчитываются при новых записях, а не на каждый ввод
  const names = useMemo(
    () =>
      Object.fromEntries(
        template.fields
          .filter(({ kind }) => kind === "list")
          .map((field) => [field.id, knownNames(field, entries ?? [])]),
      ),
    [template, entries],
  );
  return (
    <fieldset className="grid grid-cols-2 gap-3 rounded-lg border border-line p-3 sm:grid-cols-3">
      <legend className="px-1 text-xs font-medium text-muted">{template.name}</legend>
      {template.fields.map((field) => {
        const input = inputs[field.id];
        if (field.kind === "list") {
          return (
            <ListInput
              key={field.id}
              field={field}
              rows={typeof input === "string" || !input ? [] : input}
              errors={errors}
              names={names[field.id]}
              onRows={(rows) => onInput(field.id, rows)}
            />
          );
        }
        if (field.kind === "choice") {
          return (
            <ChoiceInput
              key={field.id}
              label={field.label}
              options={field.options ?? []}
              value={typeof input === "string" ? input : ""}
              onChange={(value) => onInput(field.id, value)}
            />
          );
        }
        return (
          <Field
            key={field.id}
            label={labelWithUnit(field)}
            error={errors[field.id]}
            // Текст длиннее числа: название песни не должно обрезаться
            className={field.kind === "text" ? "col-span-full" : undefined}
          >
            {(control) => (
              <Input
                {...control}
                value={typeof input === "string" ? input : ""}
                inputMode={field.kind === "number" ? "decimal" : undefined}
                maxLength={field.kind === "number" ? 20 : 2000}
                onChange={(event) => onInput(field.id, event.target.value)}
              />
            )}
          </Field>
        );
      })}
    </fieldset>
  );
}

/**
 * Выбор одного варианта кнопками, например «Ноги: нет · лёгкая · сильная».
 * Повторное нажатие снимает выбор: поле можно оставить незаполненным
 */
function ChoiceInput({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: ReadonlyArray<string>;
  readonly value: string;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="col-span-full flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      <span className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option}
            type="button"
            role="radio"
            aria-checked={value === option}
            onClick={() => onChange(value === option ? "" : option)}
            className={cn(
              "h-8 rounded-md border border-line px-3 text-sm text-muted hover:bg-raised hover:text-ink",
              value === option && "border-accent bg-accent/15 text-ink",
            )}
          >
            {option}
          </button>
        ))}
      </span>
    </div>
  );
}
