import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { ChoiceSelect, Field, Input, Select } from "@/components/ui/Field";

import type { Template } from "./api";
import { useCreateTemplate, useTemplates, useUpdateTemplate } from "./hooks";
import {
  DISPLAY_CHOICES,
  DISPLAY_LABELS,
  MEDIA_CHOICES,
  MEDIA_LABELS,
  problemsOf,
  rowsOf,
  type Settings,
  toDraft,
} from "./templateForm";
import { TemplateFields } from "./TemplateFields";

const TITLE_HINT_ID = "template-title-hint";

/**
 * Создание и правка шаблона особой записи: название, поля и списки с колонками,
 * группы и план списка, обязательное фото или видео, вид показа, показ в воспоминаниях
 * и запись, которую нужно заполнить на следующий день. onSaved получает UUID шаблона
 */
export function TemplateDialog({
  template,
  onClose,
  onSaved,
}: {
  readonly template?: Template;
  readonly onClose: () => void;
  readonly onSaved?: (id: string) => void;
}) {
  const [settings, setSettings] = useState<Settings>({
    name: template?.name ?? "",
    showInMemories: template?.showInMemories ?? false,
    requiredMedia: template?.requiredMedia ?? null,
    display: template?.display ?? "default",
    titlePattern: template?.titlePattern ?? "",
    followUpTemplateId: template?.followUpTemplateId ?? "",
  });
  const [rows, setRows] = useState(() => rowsOf(template));
  const { data: templates = [] } = useTemplates();
  const create = useCreateTemplate();
  const update = useUpdateTemplate(template?.id ?? "");
  const pending = create.isPending || update.isPending;
  const built = toDraft(settings, rows);
  const { draft } = built;
  const problems = problemsOf(built);
  const canSave = Boolean(draft.name) && draft.fields.length > 0 && !problems.length && !pending;

  const changeSettings = (changes: Partial<Settings>) =>
    setSettings((current) => ({ ...current, ...changes }));

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (template) {
      update.mutate(draft, { onSuccess: () => (onSaved?.(template.id), onClose()) });
    } else {
      create.mutate(draft, { onSuccess: (id) => (onSaved?.(id), onClose()) });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={template ? "Шаблон записи" : "Новый шаблон"}
      description="Особый тип записи со своими полями: замеры, упражнения, автор цитаты"
    >
      <form className="flex flex-col gap-4" onSubmit={handleSubmit}>
        <Field label="Название" required>
          {(control) => (
            <Input
              {...control}
              value={settings.name}
              maxLength={100}
              autoFocus
              placeholder="Прогресс в спорте"
              onChange={(event) => changeSettings({ name: event.target.value })}
            />
          )}
        </Field>
        <TemplateFields
          rows={rows}
          onRows={setRows}
          problems={problems}
          presetErrors={built.presetErrors}
          editing={Boolean(template)}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Фото или видео">
            {(control) => (
              <ChoiceSelect
                {...control}
                choices={MEDIA_CHOICES}
                label={(media) => MEDIA_LABELS[media]}
                value={settings.requiredMedia ?? ""}
                onChoose={(media) => changeSettings({ requiredMedia: media || null })}
              />
            )}
          </Field>
          <Field label="Вид записи">
            {(control) => (
              <ChoiceSelect
                {...control}
                choices={DISPLAY_CHOICES}
                label={(display) => DISPLAY_LABELS[display]}
                value={settings.display}
                onChoose={(display) => changeSettings({ display })}
              />
            )}
          </Field>
        </div>
        <Field label="Заголовок записи">
          {(control) => (
            <Input
              {...control}
              // Подсказка видна всегда: всплывающая закрывала бы флажок ниже
              aria-describedby={TITLE_HINT_ID}
              value={settings.titlePattern}
              maxLength={200}
              placeholder="Например, Замер от {дата}"
              onChange={(event) => changeSettings({ titlePattern: event.target.value })}
            />
          )}
        </Field>
        <p id={TITLE_HINT_ID} className="-mt-2 text-xs text-muted">
          Пусто — заголовок вводится вручную. {"{дата}"} подставит дату записи, {"{Подпись поля}"} —
          значение поля.
        </p>
        <Field label="На следующий день напомнить заполнить">
          {(control) => (
            <Select
              {...control}
              value={settings.followUpTemplateId}
              onChange={(event) => changeSettings({ followUpTemplateId: event.target.value })}
            >
              <option value="">Не напоминать</option>
              {templates
                .filter(({ id }) => id !== template?.id)
                .map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
            </Select>
          )}
        </Field>
        <p className="-mt-2 text-xs text-muted">
          После новой записи в планировщике на следующий день появится дело со ссылкой на черновик,
          например отметить крепатуру после тренировки.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.showInMemories}
            className="size-4 accent-accent"
            onChange={(event) => changeSettings({ showInMemories: event.target.checked })}
          />
          Фото записей могут быть обложкой дня в календаре
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={!canSave}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
