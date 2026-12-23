import { Trash2, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { IconButton } from "@/components/ui/Button";
import { Confirm } from "@/components/ui/Dialog";
import { cn } from "@/lib/cn";
import { useScrollIntoView } from "@/lib/useScrollIntoView";

import type { Entry, Template } from "./api";
import { entryAnchor } from "./dayAnchor";
import {
  buildDraft,
  coverChoice,
  type EntryFields,
  fieldsOf,
  hasContent,
  hasPreset,
  lockedReason,
  missingMedia,
  PLAIN,
  previousEntry,
  requirementText,
  useEntryFields,
  usePrefill,
} from "./entryDraft";
import { EntryForm } from "./EntryForm";
import { EntryView } from "./EntryView";
import {
  useAddPhotos,
  useCreateEntry,
  useDeleteEntry,
  useTemplateEntries,
  useTemplates,
  useUpdateEntry,
} from "./hooks";
import { kindOf } from "./media";
import { PhotoCard } from "./PhotoCard";
import { presetInputs, sameInputs } from "./templates";

/**
 * Запись дня. Открывается для чтения, чтобы случайно ничего не изменить,
 * а «Изменить» переключает её в редактор
 */
export function EntryCard({
  entry,
  startEditing = false,
  focused = false,
  startPhotoId,
}: {
  readonly entry: Entry;
  /** Открыть сразу в редакторе: запись только что создана из черновика вместе с файлами */
  readonly startEditing?: boolean;
  /** К записи перешли по ссылке: страница прокручивается к ней, а рамка её выделяет */
  readonly focused?: boolean;
  /** Фото, на котором открыть карусель записи */
  readonly startPhotoId?: string;
}) {
  const card = useRef<HTMLDivElement>(null);
  useScrollIntoView(card, focused);
  const [editing, setEditing] = useState(startEditing);
  const { data: templates = [], isSuccess } = useTemplates();
  const template = templates.find(({ id }) => id === entry.templateId);
  const content = editing ? (
    <EntryEditor
      // Редактор пересоздаётся один раз, когда шаблоны загрузились и поля можно заполнить;
      // изменение списка шаблонов во время правки не сбрасывает набранное
      key={isSuccess ? "loaded" : "loading"}
      entry={entry}
      templates={templates}
      onDone={() => setEditing(false)}
    />
  ) : (
    <EntryView
      entry={entry}
      template={template}
      startPhotoId={startPhotoId}
      onEdit={() => setEditing(true)}
    />
  );
  return (
    <div
      ref={card}
      id={entryAnchor(entry.id)}
      aria-current={focused || undefined}
      className={cn("scroll-mt-14 rounded-xl", focused && "ring-2 ring-section-diary/60")}
    >
      {content}
    </div>
  );
}

/** Как назвать запись в подтверждении удаления: по названию, иначе по типу записи */
function entryName(entry: Entry, template: Template | undefined): string {
  return entry.title ?? template?.name ?? "Без названия";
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
    if (state.check(invalid)) {
      update.mutate(draft, { onSuccess: onDone });
    }
  };

  return (
    <EntryForm
      label={entry.title ?? "Запись"}
      heading="Редактирование"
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
        <>
          <Confirm
            trigger={
              <IconButton label="Удалить запись">
                <Trash2 className="size-4" />
              </IconButton>
            }
            title="Удалить запись?"
            subject={entryName(entry, template)}
            description="Запись и все её фото и видео будут удалены без возможности восстановления."
            confirmLabel="Удалить"
            onConfirm={() => remove.mutate(entry)}
          />
          <IconButton label="Закончить редактирование" onClick={onDone}>
            <X className="size-4" />
          </IconButton>
        </>
      }
    >
      {entry.photos.length ? (
        <ul aria-label="Фото и видео записи" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {entry.photos.map((photo) => (
            <li key={photo.id}>
              <PhotoCard
                photo={photo}
                lockedReason={lockedReason(template, entry.photos, photo)}
                cover={coverChoice(entry.photos, photo)}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </EntryForm>
  );
}

/**
 * Черновик новой записи. На сервере запись появляется только с текстом, значениями
 * или файлами, поэтому открытый и брошенный черновик не оставляет пустых записей.
 * Тип, выбранный заранее, сразу получает свой план, например упражнения тренировки
 */
export function DraftEntryCard({
  date,
  templateId = PLAIN,
  onClose,
}: {
  readonly date: string;
  /** Шаблон, выбранный заранее, например со страницы прогресса или из планировщика */
  readonly templateId?: string;
  /** Черновик закрыт; createdId — запись, созданная вместе с файлами: её правят дальше */
  readonly onClose: (createdId?: string) => void;
}) {
  const templates = useTemplates();
  const template = templates.data?.find(({ id }) => id === templateId);
  const entries = useTemplateEntries(hasPreset(template) ? templateId : undefined);
  const ready = templates.isSuccess && (!hasPreset(template) || !entries.isPending);
  const inputs =
    template && ready ? presetInputs(template, previousEntry(entries.data ?? [], date)) : {};
  return (
    <DraftEntryForm
      // Форма пересоздаётся один раз, когда план и прошлые веса загрузились
      key={ready ? "ready" : "loading"}
      date={date}
      // Служебные типы вроде «Ачивки» заполняют другие сервисы, вручную их не выбирают
      templates={(templates.data ?? []).filter(
        (choice) => choice.countsAsActivity || choice.id === templateId,
      )}
      initial={{ title: "", text: "", templateId, inputs }}
      onClose={onClose}
    />
  );
}

function DraftEntryForm({
  date,
  templates,
  initial,
  onClose,
}: {
  readonly date: string;
  readonly templates: ReadonlyArray<Template>;
  readonly initial: EntryFields;
  readonly onClose: (createdId?: string) => void;
}) {
  const state = useEntryFields(initial);
  const create = useCreateEntry(date);
  const prefill = usePrefill(date);
  const { draft, invalid } = buildDraft(state.fields, templates);
  const template = templates.find(({ id }) => id === state.fields.templateId);
  const required = missingMedia(template, []);

  const chooseTemplate = async (templateId: string) => {
    state.change({ templateId, inputs: {} });
    const inputs = await prefill(templates.find(({ id }) => id === templateId));
    // Пока план грузился, тип могли сменить ещё раз или начать заполнять поля
    state.update((current) =>
      current.templateId === templateId && !Object.keys(current.inputs).length
        ? { ...current, inputs }
        : current,
    );
  };

  const saveWithFiles = (files: File[]) => {
    const missing = missingMedia(
      template,
      files.map(({ type }) => kindOf(type)),
    );
    if (template && missing) {
      toast.error(requirementText(template, missing));
      return;
    }
    if (state.check(invalid)) {
      // После первого файла запись остаётся открытой: дописать текст и добавить ещё фото
      create.mutate(
        { draft, photos: files.map((file) => ({ file })) },
        { onSuccess: ({ id }) => onClose(id ?? undefined) },
      );
    }
  };

  return (
    <EntryForm
      label="Новая запись"
      heading="Новая запись"
      day={date}
      autoFocus
      state={state}
      templates={templates}
      onTemplate={(templateId) => void chooseTemplate(templateId)}
      requirement={
        template && required
          ? `${requirementText(template, required)}: запись сохранится вместе с выбранным файлом`
          : undefined
      }
      // Запись с обязательным вложением сохраняется только выбором файла
      canSave={(hasContent(draft) || invalid.length > 0) && !required && !create.isPending}
      uploading={create.isPending}
      onSave={() =>
        state.check(invalid) && create.mutate({ draft }, { onSuccess: () => onClose() })
      }
      onFiles={saveWithFiles}
      end={
        <IconButton label="Отменить запись" disabled={create.isPending} onClick={() => onClose()}>
          <X className="size-4" />
        </IconButton>
      }
    />
  );
}
