import { zodResolver } from "@hookform/resolvers/zod";
import { ImagePlus, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { z } from "zod";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { FileDropZone } from "@/components/ui/FileDropZone";
import { today } from "@/lib/dates";
import { parseTags } from "@/lib/tags";

import { WORK_KINDS, type Work, type WorkDraft } from "./api";
import { useCreateWork, useOverview, useUpdateWork } from "./hooks";
import { KIND_LABELS } from "./options";

/** Ограничения совпадают с CreateWork в services/museum/schema/work.py */
const TITLE_MAX = 300;
const AUTHOR_MAX = 200;
const ERA_MAX = 100;
const PLACE_MAX = 300;
const IMAGE_TYPES = "image/jpeg,image/png,image/gif,image/webp";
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

/** Новая работа: поля и изображения; после сохранения открывается её страница */
export function CreateWorkDialog({ open, onOpenChange }: DialogProps) {
  const create = useCreateWork();
  const navigate = useNavigate();
  const [files, setFiles] = useState<File[]>([]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Новая работа">
      <WorkForm
        initial={EMPTY_FORM}
        submitLabel="Добавить в музей"
        onCancel={() => onOpenChange(false)}
        images={<ImagePicker files={files} onChange={setFiles} />}
        onSubmit={async (draft) => {
          const id = await create.mutateAsync({ draft, files });
          onOpenChange(false);
          void navigate(`/museum/works/${id}`);
        }}
      />
    </Dialog>
  );
}

export function EditWorkDialog({
  work,
  open,
  onOpenChange,
}: DialogProps & { readonly work: Work }) {
  const update = useUpdateWork(work.id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Работа" description={work.title}>
      <WorkForm
        initial={toFormValues(work)}
        submitLabel="Сохранить"
        onCancel={() => onOpenChange(false)}
        onSubmit={async (draft) => {
          await update.mutateAsync(draft);
          toast.success("Работа сохранена");
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

/** Выбор изображений новой работы: первое станет обложкой */
function ImagePicker({
  files,
  onChange,
}: {
  readonly files: ReadonlyArray<File>;
  readonly onChange: (files: File[]) => void;
}) {
  const inputId = useId();
  const add = (picked: File[]) =>
    onChange([...files, ...picked.filter((file) => file.type.startsWith("image/"))]);
  return (
    <FileDropZone onFiles={add} dropLabel="Отпусти, чтобы добавить изображения">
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
          accept={IMAGE_TYPES}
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

interface WorkFormProps {
  readonly initial: FormValues;
  readonly submitLabel: string;
  readonly images?: ReactNode;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: WorkDraft) => Promise<void>;
}

function WorkForm({ initial, submitLabel, images, onCancel, onSubmit }: WorkFormProps) {
  const authorsId = useId();
  const placesId = useId();
  const overview = useOverview().data;
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: initial });

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(toDraft(values));
    } catch {
      // Уведомление об ошибке уже показала мутация; форма остаётся открытой для правки
    }
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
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
      {images}
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
