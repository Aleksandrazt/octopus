import { ImagePlus } from "lucide-react";
import { useRef, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/Button";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { Spinner } from "@/components/ui/Spinner";

import type { Template } from "./api";
import { type EntryFieldsState, PLAIN } from "./entryDraft";
import { TemplateInputs } from "./FieldInputs";
import { ACCEPTED_MEDIA_TYPES, selectMedia } from "./media";
import { titleFromPattern, titleMode, valuesFromInputs, type FieldInputs } from "./templates";

interface EntryFormProps {
  readonly label: string;
  /** Заголовок формы, рядом с ним справа стоят действия с записью */
  readonly heading: string;
  /** День записи: из него собирается заголовок вида «Замер от 15 декабря 2026» */
  readonly day: string;
  readonly state: EntryFieldsState;
  readonly templates: ReadonlyArray<Template>;
  /** Выбор типа записи; без обработчика меняется только тип */
  readonly onTemplate?: (templateId: string) => void;
  /** Подсказка об обязательном фото или видео */
  readonly requirement?: string;
  readonly canSave: boolean;
  readonly uploading: boolean;
  readonly onSave: () => void;
  readonly onFiles: (files: File[]) => void;
  /** Значки в правом верхнем углу: там же, где карандаш у записи в просмотре */
  readonly end: ReactNode;
  readonly autoFocus?: boolean;
  readonly children?: ReactNode;
}

/** Тип записи, поля, сохранение, выбор файлов и действия в правом углу */
export function EntryForm({
  label,
  heading,
  day,
  state: { fields, change, checked },
  templates,
  onTemplate = (templateId) => change({ templateId }),
  requirement,
  canSave,
  uploading,
  onSave,
  onFiles,
  end,
  autoFocus,
  children,
}: EntryFormProps) {
  const template = templates.find(({ id }) => id === fields.templateId);
  const mode = titleMode(template);
  const errors = template && checked ? valuesFromInputs(template.fields, fields.inputs).errors : {};
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave();
  };

  return (
    <FileDropZone
      disabled={uploading}
      dropLabel="Отпусти, чтобы добавить фото или видео"
      onFiles={(files) => acceptMedia(files, onFiles)}
    >
      <article
        aria-label={label}
        className="flex flex-col gap-4 rounded-xl border border-line bg-panel p-4"
      >
        <header className="flex items-center gap-1">
          <h2 className="mr-auto text-sm font-semibold">{heading}</h2>
          {end}
        </header>
        <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
          {templates.length ? (
            <Field label="Тип записи">
              {(control) => (
                <Select
                  {...control}
                  value={fields.templateId}
                  onChange={(event) => onTemplate(event.target.value)}
                >
                  <option value={PLAIN}>Произвольная</option>
                  {templates.map(({ id, name }) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          {mode === "none" ? (
            <QuoteTextField
              value={fields.text}
              autoFocus={autoFocus}
              onChange={(text) => change({ text })}
            />
          ) : null}
          {mode === "manual" ? (
            <Field label="Заголовок">
              {(control) => (
                <Input
                  {...control}
                  value={fields.title}
                  maxLength={200}
                  autoFocus={autoFocus}
                  placeholder="Как прошёл день"
                  onChange={(event) => change({ title: event.target.value })}
                />
              )}
            </Field>
          ) : null}
          {template ? (
            <TemplateInputs
              template={template}
              inputs={fields.inputs}
              errors={errors}
              onInput={(id, value) => change({ inputs: { ...fields.inputs, [id]: value } })}
            />
          ) : null}
          {template && mode === "pattern" ? (
            <AutoTitle template={template} day={day} inputs={fields.inputs} />
          ) : null}
          {mode === "none" ? null : (
            <Field label="Заметка">
              {(control) => (
                <Textarea
                  {...control}
                  value={fields.text}
                  rows={5}
                  placeholder="Что запомнилось сегодня"
                  onChange={(event) => change({ text: event.target.value })}
                />
              )}
            </Field>
          )}
          {requirement ? (
            <p role="note" className="rounded-md bg-warning/10 px-3 py-2 text-xs text-warning">
              {requirement}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" disabled={!canSave}>
              Сохранить
            </Button>
            <MediaPicker uploading={uploading} onFiles={onFiles} />
            <DropHint className="hidden sm:inline" />
          </div>
        </form>
        {children}
      </article>
    </FileDropZone>
  );
}

/** Текст цитаты вместо заголовка: у цитаты главное — сами слова */
function QuoteTextField({
  value,
  autoFocus,
  onChange,
}: {
  readonly value: string;
  readonly autoFocus?: boolean;
  readonly onChange: (text: string) => void;
}) {
  return (
    <Field label="Текст цитаты">
      {(control) => (
        <Textarea
          {...control}
          value={value}
          rows={3}
          autoFocus={autoFocus}
          placeholder="Понравившаяся цитата"
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

/** Каким получится заголовок, который соберёт Diary по шаблону типа */
function AutoTitle({
  template,
  day,
  inputs,
}: {
  readonly template: Template;
  readonly day: string;
  readonly inputs: FieldInputs;
}) {
  const title = titleFromPattern(template, day, valuesFromInputs(template.fields, inputs).values);
  return (
    <p className="text-xs text-muted">
      Заголовок: <span className="text-ink">{title ?? "появится, когда заполнишь поля"}</span>
    </p>
  );
}

/** Отсеять неподходящие файлы с объяснением и передать остальные в загрузку */
function acceptMedia(files: Iterable<File>, onFiles: (files: File[]) => void) {
  const { accepted, problems } = selectMedia(files);
  problems.forEach((problem) => toast.error(problem));
  if (accepted.length) {
    onFiles(accepted);
  }
}

/** Кнопка выбора фото и видео; неподходящие файлы отсеиваются с объяснением */
function MediaPicker({
  uploading,
  onFiles,
}: {
  readonly uploading: boolean;
  readonly onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    // Выбор «Все файлы» в диалоге обходит accept, поэтому список проверяется ещё раз
    acceptMedia(files ?? [], onFiles);
    if (input.current) {
      input.current.value = "";
    }
  };

  return (
    <>
      <Button disabled={uploading} onClick={() => input.current?.click()}>
        {uploading ? <Spinner /> : <ImagePlus className="size-4" />}
        {uploading ? "Загрузка…" : "Фото или видео"}
      </Button>
      <input
        ref={input}
        type="file"
        accept={ACCEPTED_MEDIA_TYPES}
        multiple
        hidden
        aria-label="Файлы фото и видео"
        onChange={(event) => handleFiles(event.target.files)}
      />
    </>
  );
}
