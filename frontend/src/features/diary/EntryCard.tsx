import { Eye, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";

import { Button, IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";

import type { Entry, EntryDraft, RequiredMedia, Template, TemplateField } from "./api";
import { EntryView } from "./EntryView";
import {
  useAddPhotos,
  useCreateEntry,
  useDeleteEntry,
  useTemplates,
  useUpdateEntry,
} from "./hooks";
import { ACCEPTED_MEDIA_TYPES, kindOf, selectMedia, type MediaKind } from "./media";
import { PhotoCard } from "./PhotoCard";
import {
  inputsFromValues,
  sameInputs,
  titleFromPattern,
  titleMode,
  valuesFromInputs,
  type FieldInputs,
  type RowInput,
} from "./templates";

/** Значение списка «Тип записи» для произвольной записи без шаблона */
const PLAIN = "";

const MEDIA_NOUNS: Readonly<Record<RequiredMedia, string>> = { photo: "фото", video: "видео" };

/** Чего не хватает записи по шаблону: обязательное фото или видео, если его нет среди файлов */
function missingMedia(
  template: Template | undefined,
  kinds: ReadonlyArray<MediaKind>,
): RequiredMedia | null {
  const required = template?.requiredMedia ?? null;
  return required && !kinds.includes(required) ? required : null;
}

function requirementText(template: Template, media: RequiredMedia): string {
  return `Для записи «${template.name}» нужно ${MEDIA_NOUNS[media]}`;
}

/**
 * Почему файл нельзя удалить: он последний обязательного вида. Без запрета запись
 * «Танцы» могла бы остаться без видео, ведь сервер это правило не проверяет
 */
function lockedReason(
  template: Template | undefined,
  photos: ReadonlyArray<Entry["photos"][number]>,
  photo: Entry["photos"][number],
): string | undefined {
  const required = template?.requiredMedia;
  if (!template || photo.kind !== required) {
    return undefined;
  }
  const sameKind = photos.filter(({ kind }) => kind === required).length;
  return sameKind === 1
    ? `${requirementText(template, required)}: сначала добавь другое ${MEDIA_NOUNS[required]}`
    : undefined;
}

interface EntryFields {
  readonly title: string;
  readonly text: string;
  readonly templateId: string;
  readonly inputs: FieldInputs;
}

/** Состояние полей формы записи и их изменение */
function useEntryFields(initial: EntryFields) {
  const [fields, setFields] = useState(initial);
  const change = (changes: Partial<EntryFields>) =>
    setFields((current) => ({ ...current, ...changes }));
  return { fields, change };
}

type EntryFieldsState = ReturnType<typeof useEntryFields>;

function fieldsOf(entry: Entry, templates: ReadonlyArray<Template>): EntryFields {
  const template = templates.find(({ id }) => id === entry.templateId);
  return {
    title: entry.title ?? "",
    text: entry.text ?? "",
    templateId: entry.templateId ?? PLAIN,
    inputs: template ? inputsFromValues(template.fields, entry.values) : {},
  };
}

interface BuiltDraft {
  readonly draft: EntryDraft;
  /** Подписи числовых полей, где набрано не число */
  readonly invalid: string[];
}

/** Черновик для API: пустая строка — нет заголовка или текста, значения — по полям шаблона */
function buildDraft(fields: EntryFields, templates: ReadonlyArray<Template>): BuiltDraft {
  const template = templates.find(({ id }) => id === fields.templateId);
  const { values, invalid } = template
    ? valuesFromInputs(template.fields, fields.inputs)
    : { values: {}, invalid: [] };
  return {
    draft: {
      // Заголовок по шаблону типа собирает Diary, а цитате он не нужен
      title: titleMode(template) === "manual" ? fields.title.trim() || null : null,
      text: fields.text.trim() ? fields.text : null,
      templateId: template?.id ?? null,
      values,
    },
    invalid,
  };
}

function hasContent({ title, text, values }: EntryDraft): boolean {
  return Boolean(title ?? text) || Object.keys(values).length > 0;
}

/** Сообщить о числовых полях с ошибкой; true — черновик можно сохранять */
function checkNumbers(invalid: ReadonlyArray<string>): boolean {
  if (invalid.length) {
    toast.error(`Нужно число: ${invalid.join(", ")}`);
  }
  return !invalid.length;
}

/**
 * Запись дня. Открывается для чтения, чтобы случайно ничего не изменить,
 * а «Изменить» переключает её в редактор
 */
export function EntryCard({ entry }: { readonly entry: Entry }) {
  const [editing, setEditing] = useState(false);
  const { data: templates = [], isSuccess } = useTemplates();
  const template = templates.find(({ id }) => id === entry.templateId);
  return editing ? (
    <EntryEditor
      // Редактор пересоздаётся один раз, когда шаблоны загрузились и поля можно заполнить;
      // изменение списка шаблонов во время правки не сбрасывает набранное
      key={isSuccess ? "loaded" : "loading"}
      entry={entry}
      templates={templates}
      onDone={() => setEditing(false)}
    />
  ) : (
    <EntryView entry={entry} template={template} onEdit={() => setEditing(true)} />
  );
}

/** Редактор существующей записи; сохранение возвращает запись к просмотру */
function EntryEditor({
  entry,
  templates,
  onDone,
}: {
  readonly entry: Entry;
  readonly templates: ReadonlyArray<Template>;
  readonly onDone: () => void;
}) {
  const initial = fieldsOf(entry, templates);
  const state = useEntryFields(initial);
  const { fields } = state;
  const update = useUpdateEntry(entry.id);
  const remove = useDeleteEntry();
  const addPhotos = useAddPhotos(entry.id);
  const dirty =
    fields.title !== initial.title ||
    fields.text !== initial.text ||
    fields.templateId !== initial.templateId ||
    !sameInputs(fields.inputs, initial.inputs);

  const template = templates.find(({ id }) => id === fields.templateId);
  const missing = missingMedia(
    template,
    entry.photos.map(({ kind }) => kind),
  );

  const save = () => {
    const { draft, invalid } = buildDraft(fields, templates);
    if (checkNumbers(invalid)) {
      update.mutate(draft, { onSuccess: onDone });
    }
  };

  return (
    <EntryForm
      label={entry.title ?? "Запись"}
      day={entry.date}
      state={state}
      templates={templates}
      requirement={
        template && missing
          ? `${requirementText(template, missing)}: добавь файл, затем сохрани`
          : undefined
      }
      canSave={dirty && !missing && !update.isPending}
      uploading={addPhotos.isPending}
      onSave={save}
      onFiles={(files) => addPhotos.mutate(files.map((file) => ({ file })))}
      end={
        <span className="flex gap-1">
          <IconButton label="Закончить редактирование" onClick={onDone}>
            <Eye className="size-4" />
          </IconButton>
          <Confirm
            trigger={
              <IconButton label="Удалить запись">
                <Trash2 className="size-4" />
              </IconButton>
            }
            title="Удалить запись?"
            description="Заметка и все её фото и видео будут удалены без возможности восстановления."
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(entry.id)}
          />
        </span>
      }
    >
      {entry.photos.length ? (
        <ul aria-label="Фото и видео записи" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {entry.photos.map((photo) => (
            <li key={photo.id}>
              <PhotoCard photo={photo} lockedReason={lockedReason(template, entry.photos, photo)} />
            </li>
          ))}
        </ul>
      ) : null}
    </EntryForm>
  );
}

/**
 * Черновик новой записи. На сервере запись появляется только с текстом, значениями
 * или файлами, поэтому открытый и брошенный черновик не оставляет пустых записей
 */
export function DraftEntryCard({
  date,
  templateId = PLAIN,
  onClose,
}: {
  readonly date: string;
  /** Шаблон, выбранный заранее, например со страницы прогресса */
  readonly templateId?: string;
  readonly onClose: () => void;
}) {
  const { data: templates = [] } = useTemplates();
  const state = useEntryFields({ title: "", text: "", templateId, inputs: {} });
  const create = useCreateEntry(date);
  const { draft, invalid } = buildDraft(state.fields, templates);
  const template = templates.find(({ id }) => id === state.fields.templateId);
  const required = missingMedia(template, []);

  const saveWithFiles = (files: File[]) => {
    const missing = missingMedia(
      template,
      files.map(({ type }) => kindOf(type)),
    );
    if (template && missing) {
      toast.error(requirementText(template, missing));
      return;
    }
    if (checkNumbers(invalid)) {
      create.mutate({ draft, photos: files.map((file) => ({ file })) }, { onSuccess: onClose });
    }
  };

  return (
    <EntryForm
      label="Новая запись"
      day={date}
      autoFocus
      state={state}
      templates={templates}
      requirement={
        template && required
          ? `${requirementText(template, required)}: запись сохранится вместе с выбранным файлом`
          : undefined
      }
      // Запись с обязательным вложением сохраняется только выбором файла
      canSave={(hasContent(draft) || invalid.length > 0) && !required && !create.isPending}
      uploading={create.isPending}
      onSave={() => checkNumbers(invalid) && create.mutate({ draft }, { onSuccess: onClose })}
      onFiles={saveWithFiles}
      end={
        <IconButton label="Отменить запись" disabled={create.isPending} onClick={onClose}>
          <X className="size-4" />
        </IconButton>
      }
    />
  );
}

interface EntryFormProps {
  readonly label: string;
  /** День записи: из него собирается заголовок вида «Замер от 15 декабря 2026» */
  readonly day: string;
  readonly state: EntryFieldsState;
  readonly templates: ReadonlyArray<Template>;
  /** Подсказка об обязательном фото или видео */
  readonly requirement?: string;
  readonly canSave: boolean;
  readonly uploading: boolean;
  readonly onSave: () => void;
  readonly onFiles: (files: File[]) => void;
  readonly end: ReactNode;
  readonly autoFocus?: boolean;
  readonly children?: ReactNode;
}

/** Тип записи, поля, сохранение, выбор файлов и действия в правом углу */
function EntryForm({
  label,
  day,
  state: { fields, change },
  templates,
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
        <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
          {templates.length ? (
            <Field label="Тип записи">
              {(control) => (
                <Select
                  {...control}
                  value={fields.templateId}
                  onChange={(event) => change({ templateId: event.target.value })}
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
            <p role="note" className="rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {requirement}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" disabled={!canSave}>
              Сохранить
            </Button>
            <MediaPicker uploading={uploading} onFiles={onFiles} />
            <DropHint className="hidden sm:inline" />
            <span className="ml-auto">{end}</span>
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

function labelWithUnit({ label, unit }: { readonly label: string; readonly unit: string | null }) {
  return unit ? `${label}, ${unit}` : label;
}

/** Поля шаблона: числа с единицей в подписи, текст и списки строк с колонками */
function TemplateInputs({
  template,
  inputs,
  onInput,
}: {
  readonly template: Template;
  readonly inputs: FieldInputs;
  readonly onInput: (id: string, value: FieldInputs[string]) => void;
}) {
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
              onRows={(rows) => onInput(field.id, rows)}
            />
          );
        }
        return (
          <Field
            key={field.id}
            label={labelWithUnit(field)}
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

/** Список строк с колонками, например упражнения: название, подходы, повторы и вес */
function ListInput({
  field,
  rows,
  onRows,
}: {
  readonly field: TemplateField;
  readonly rows: ReadonlyArray<RowInput>;
  readonly onRows: (rows: RowInput[]) => void;
}) {
  const columns = field.columns ?? [];
  // Пустая строка в конце не нужна: новую добавляет кнопка, а начинается список с одной
  const shown = rows.length ? rows : [{}];
  const changeCell = (index: number, column: string, value: string) =>
    onRows(shown.map((row, position) => (position === index ? { ...row, [column]: value } : row)));

  return (
    <div role="group" aria-label={field.label} className="col-span-full flex flex-col gap-2">
      <span className="text-xs font-medium text-muted">{field.label}</span>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-faint">
            <tr>
              {columns.map((column) => (
                <th key={column.id} scope="col" className="pr-2 pb-1 font-normal">
                  {labelWithUnit(column)}
                </th>
              ))}
              <th aria-hidden />
            </tr>
          </thead>
          <tbody>
            {shown.map((row, index) => (
              <tr key={index}>
                {columns.map((column) => (
                  <td
                    key={column.id}
                    className={column.kind === "text" ? "min-w-36 pr-2 pb-1.5" : "w-24 pr-2 pb-1.5"}
                  >
                    <Input
                      aria-label={`${column.label}, строка ${index + 1}`}
                      value={row[column.id] ?? ""}
                      inputMode={column.kind === "number" ? "decimal" : undefined}
                      maxLength={column.kind === "number" ? 20 : 2000}
                      onChange={(event) => changeCell(index, column.id, event.target.value)}
                    />
                  </td>
                ))}
                <td className="pb-1.5">
                  <IconButton
                    label={`Убрать строку ${index + 1}`}
                    onClick={() => onRows(shown.filter((_, position) => position !== index))}
                  >
                    <X className="size-4" />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button className="w-fit" onClick={() => onRows([...shown, {}])}>
        <Plus className="size-4" />
        Добавить строку
      </Button>
    </div>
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
        <ImagePlus className="size-4" />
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
