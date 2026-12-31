import { zodResolver } from "@hookform/resolvers/zod";
import { ImagePlus, X } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { useForm, useWatch, type UseFormReturn } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { FileDropZone } from "@/components/ui/FileDropZone";
import { SaveState } from "@/components/ui/SaveState";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { changedFields } from "@/lib/changes";
import { today } from "@/lib/dates";
import { imagesOnly } from "@/lib/files";
import { ignoreHandled } from "@/lib/promises";
import { parseTags } from "@/lib/tags";

import { WORK_KINDS, type Work, type WorkDraft } from "./api";
import { useAddImages, useCreateWork, useHalls, useOverview, useUpdateWork } from "./hooks";
import { IMAGE_TYPES, KIND_LABELS } from "./options";

/** Ограничения совпадают с CreateWork в services/museum/schema/work.py */
const TITLE_MAX = 300;
const AUTHOR_MAX = 200;
const ERA_MAX = 100;
const PLACE_MAX = 300;
/** Тот же текст, что FUTURE_SEEN_ON в services/museum/schema/work.py */
const FUTURE_SEEN_ON = "Дата встречи с работой не может быть в будущем";

const formSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(TITLE_MAX, "Слишком длинное название"),
  author: z.string().trim().max(AUTHOR_MAX, "Слишком длинное имя"),
  kind: z.enum(WORK_KINDS),
  era: z.string().trim().max(ERA_MAX, "Слишком длинно"),
  seenAt: z.string().trim().max(PLACE_MAX, "Слишком длинно"),
  // Даты ГГГГ-ММ-ДД сравниваются как строки; пустое поле — дата не указана
  seenOn: z.string().refine((value) => !value || value <= today(), FUTURE_SEEN_ON),
  tags: z.string(),
  notes: z.string(),
});

type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  title: "",
  author: "",
  kind: "painting",
  era: "",
  seenAt: "",
  seenOn: "",
  tags: "",
  notes: "",
};

function toFormValues(work: Work): FormValues {
  return {
    title: work.title,
    author: work.author ?? "",
    kind: work.kind,
    era: work.era ?? "",
    seenAt: work.seenAt ?? "",
    seenOn: work.seenOn ?? "",
    tags: work.tags.join(", "),
    notes: work.notes,
  };
}

/** Пустые необязательные поля уходят как null: так их можно и очистить */
function toDraft(values: FormValues): WorkDraft {
  return {
    title: values.title,
    author: values.author || null,
    kind: values.kind,
    era: values.era || null,
    seenAt: values.seenAt || null,
    seenOn: values.seenOn || null,
    tags: parseTags(values.tags),
    notes: values.notes,
  };
}

interface DialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

interface CreateWorkDialogProps extends DialogProps {
  /** Зал, выбранный заранее: окно открыто из зала */
  readonly initialHallId?: string;
  /** Что сделать после добавления, например открыть страницу работы */
  readonly onCreated?: (workId: string) => void;
}

/** Новая работа: поля, зал и изображения */
export function CreateWorkDialog({
  open,
  onOpenChange,
  initialHallId = "",
  onCreated,
}: CreateWorkDialogProps) {
  const create = useCreateWork();
  const [files, setFiles] = useState<File[]>([]);
  const [hallId, setHallId] = useState(initialHallId);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: EMPTY_FORM,
  });
  const submit = form.handleSubmit(async (values) => {
    try {
      const id = await create.mutateAsync({
        draft: toDraft(values),
        files,
        hallId: hallId || null,
      });
      onOpenChange(false);
      onCreated?.(id);
    } catch {
      // Уведомление об ошибке уже показала мутация; форма остаётся открытой для правки
    }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Новая работа">
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <WorkFields form={form} />
        <HallField value={hallId} onChange={setHallId} />
        <ImagePicker files={files} saving={form.formState.isSubmitting} onChange={setFiles} />
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={form.formState.isSubmitting}>
            Добавить в музей
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Зал новой работы; пока залов нет, выбирать не из чего */
function HallField({
  value,
  onChange,
}: {
  readonly value: string;
  readonly onChange: (hallId: string) => void;
}) {
  const halls = useHalls().data;
  if (!halls?.length) {
    return null;
  }
  return (
    <Field label="Зал">
      {(control) => (
        <Select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">Без зала</option>
          {halls.map((hall) => (
            <option key={hall.id} value={hall.id}>
              {hall.title}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** Правка в виде строки: автосохранение сравнивает значения через === */
const draftKey = (values: FormValues) => JSON.stringify(toDraft(values));

/**
 * Правка работы без кнопки «Сохранить»: поля сохраняются после паузы во вводе,
 * а несохранённое досохраняется при закрытии окна. Вставленные изображения загружаются сразу
 */
export function EditWorkDialog({
  work,
  open,
  onOpenChange,
}: DialogProps & { readonly work: Work }) {
  const { mutateAsync, isPending } = useUpdateWork(work.id);
  const images = useAddImages(work.id, { announce: true });
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(work),
    mode: "onChange",
  });
  const parsed = formSchema.safeParse(useWatch({ control: form.control }));
  const key = parsed.success ? draftKey(parsed.data) : null;

  const [initialKey] = useState(() => draftKey(toFormValues(work)));
  // Пока в полях ошибка, сохраняется последнее верное состояние формы
  const [validKey, setValidKey] = useState(initialKey);
  if (key !== null && key !== validKey) {
    setValidKey(key);
  }
  // Что уже на сервере: от него считается, какие поля изменились
  const sent = useRef(initialKey);
  const save = useCallback(
    async (next: string) => {
      await mutateAsync(changedFields<WorkDraft>(JSON.parse(sent.current), JSON.parse(next)));
      sent.current = next;
    },
    [mutateAsync],
  );
  const autosave = useAutosave(validKey, initialKey, save);
  useLeaveWarning(autosave.dirty || autosave.failed);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Работа"
      description={work.title}
      status={
        <SaveState
          saving={isPending || images.isPending}
          failed={autosave.failed}
          dirty={autosave.dirty}
          note={key === null ? "Исправь поля, пока не сохраняется" : undefined}
          onRetry={() => ignoreHandled(autosave.flush())}
        />
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => event.preventDefault()} noValidate>
        <FileDropZone
          pasteAnywhere
          dropLabel="Отпусти, чтобы добавить изображения"
          className="flex flex-col gap-4"
          onFiles={images.addFiles}
        >
          <WorkFields form={form} />
          <p className="text-xs text-muted">
            Изображение можно перетащить сюда или вставить Ctrl+V
          </p>
        </FileDropZone>
      </form>
    </Dialog>
  );
}

/** Выбор изображений новой работы: первое станет обложкой */
function ImagePicker({
  files,
  saving,
  onChange,
}: {
  readonly files: ReadonlyArray<File>;
  /** Работа уже сохраняется: новые изображения в неё не попадут */
  readonly saving: boolean;
  readonly onChange: (files: File[]) => void;
}) {
  const inputId = useId();
  const add = (picked: File[]) => {
    if (saving) {
      toast.error("Работа уже сохраняется. Добавь изображение на её странице");
      return;
    }
    onChange([...files, ...imagesOnly(picked, IMAGE_TYPES)]);
  };
  return (
    <FileDropZone pasteAnywhere onFiles={add} dropLabel="Отпусти, чтобы добавить изображения">
      <div className="flex flex-col gap-2 rounded-lg border border-dashed border-line p-3">
        <label
          htmlFor={inputId}
          className="flex cursor-pointer items-center gap-2 text-sm text-muted"
        >
          <ImagePlus className="size-4" />
          Изображения: выбери, перетащи или вставь из буфера. Первое станет обложкой
        </label>
        <input
          id={inputId}
          type="file"
          accept={IMAGE_TYPES.join(",")}
          multiple
          className="sr-only"
          aria-label="Изображения работы"
          onChange={(event) => {
            add(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        {files.length ? (
          <ul className="flex flex-wrap gap-2">
            {files.map((file, index) => (
              <li
                key={`${file.name}-${index}`}
                className="flex items-center gap-1 rounded-md bg-black/20 px-2 py-1 text-xs"
              >
                {index === 0 ? <span className="text-section-museum">обложка · </span> : null}
                {file.name}
                <IconButton
                  label={`Убрать ${file.name}`}
                  size="sm"
                  onClick={() => onChange(files.filter((_, other) => other !== index))}
                >
                  <X className="size-3" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </FileDropZone>
  );
}

/** Поля работы: общие для добавления и правки */
function WorkFields({ form }: { readonly form: UseFormReturn<FormValues> }) {
  const authorsId = useId();
  const placesId = useId();
  const overview = useOverview().data;
  const {
    register,
    formState: { errors },
  } = form;

  return (
    <>
      <Field label="Название" required error={errors.title?.message}>
        {(control) => (
          <Input {...control} {...register("title")} placeholder="Звёздная ночь" autoFocus />
        )}
      </Field>
      <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
        <Field label="Автор" error={errors.author?.message}>
          {(control) => (
            <>
              <Input
                {...control}
                {...register("author")}
                list={authorsId}
                placeholder="Винсент Ван Гог"
              />
              <datalist id={authorsId}>
                {overview?.authors.map(({ key }) => (
                  <option key={key} value={key} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Вид">
          {(control) => (
            <Select {...control} {...register("kind")}>
              {WORK_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field
        label="Год или эпоха"
        hint="Например: 1889, ок. 1503, XVII век. По нему работы группируются по векам"
        error={errors.era?.message}
      >
        {(control) => <Input {...control} {...register("era")} placeholder="1889" />}
      </Field>
      <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
        <Field label="Где увидела" error={errors.seenAt?.message}>
          {(control) => (
            <>
              <Input
                {...control}
                {...register("seenAt")}
                list={placesId}
                placeholder="Пушкинский музей, выставка, сайт"
              />
              <datalist id={placesId}>
                {overview?.places.map(({ key }) => (
                  <option key={key} value={key} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Когда" error={errors.seenOn?.message}>
          {(control) => <Input {...control} {...register("seenOn")} type="date" max={today()} />}
        </Field>
      </div>
      <Field label="Теги" hint="Через запятую или пробел: пейзаж, импрессионизм">
        {(control) => <Input {...control} {...register("tags")} placeholder="пейзаж, ночь" />}
      </Field>
      <Field label="Заметки">
        {(control) => (
          <Textarea
            {...control}
            {...register("notes")}
            rows={4}
            placeholder="Что зацепило, о чём думала, что прочитала рядом"
          />
        )}
      </Field>
    </>
  );
}
