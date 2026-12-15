import { zodResolver } from "@hookform/resolvers/zod";
import { ImagePlus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Controller, useForm, useWatch, type UseFormRegister } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { errorText } from "@/lib/errors";

import {
  changedFields,
  imageSrc,
  TITLE_KINDS,
  trackerApi,
  TRACK_STATUSES,
  type ItemDraft,
  type TrackedItem,
} from "./api";
import {
  useAddImages,
  useCreateItem,
  useInvalidateTracker,
  useRemoveImage,
  useUpdateItem,
} from "./hooks";
import {
  CREATOR_LABELS,
  EPISODIC_KINDS,
  KIND_LABELS,
  MAX_RATING,
  PROGRESS_LABELS,
  type TrackerShelf,
} from "./options";
import { RatingPicker } from "./RatingPicker";

/** Ограничения совпадают с CreateItem в services/tracker/schema/item.py */
const TITLE_MAX = 200;
const CREATOR_MAX = 200;
const PERSON_MAX = 100;
const URL_PROTOCOL = /^https?$/;
const COUNT_PATTERN = /^\d{0,6}$/;
const YEAR_PATTERN = /^(\d{4})?$/;
const IMAGE_TYPES = "image/jpeg,image/png,image/gif,image/webp";

const countField = z.string().trim().regex(COUNT_PATTERN, "Целое число");

const formSchema = z.object({
  kind: z.enum(TITLE_KINDS),
  title: z.string().trim().min(1, REQUIRED).max(TITLE_MAX, "Слишком длинное название"),
  status: z.enum(TRACK_STATUSES),
  rating: z.number().int().min(1).max(MAX_RATING).nullable(),
  creator: z.string().trim().max(CREATOR_MAX, "Слишком длинно"),
  year: z.string().trim().regex(YEAR_PATTERN, "Год из четырёх цифр"),
  genres: z.string(),
  platform: z.string().trim().max(PERSON_MAX, "Слишком длинно"),
  season: countField,
  progress: countField,
  progressTotal: countField,
  comment: z.string(),
  url: z
    .string()
    .trim()
    .pipe(
      z.union([
        z.literal(""),
        z.url({ protocol: URL_PROTOCOL, error: "Ссылка должна начинаться с http:// или https://" }),
      ]),
    ),
  recommendedBy: z.string().trim().max(PERSON_MAX, "Слишком длинно"),
  startedAt: z.string(),
  finishedAt: z.string(),
});

type FormValues = z.infer<typeof formSchema>;

function emptyForm(shelf: TrackerShelf): FormValues {
  return {
    kind: shelf.kinds[0] ?? "movie",
    title: "",
    status: "planned",
    rating: null,
    creator: "",
    year: "",
    genres: "",
    platform: "",
    season: "",
    progress: "",
    progressTotal: "",
    comment: "",
    url: "",
    recommendedBy: "",
    startedAt: "",
    finishedAt: "",
  };
}

const text = (value: string | number | null) => (value === null ? "" : String(value));

function toFormValues(item: TrackedItem): FormValues {
  return {
    kind: item.kind,
    title: item.title,
    status: item.status,
    rating: item.rating,
    creator: text(item.creator),
    year: text(item.year),
    genres: item.genres.join(", "),
    platform: text(item.platform),
    season: text(item.season),
    progress: text(item.progress),
    progressTotal: text(item.progressTotal),
    comment: text(item.comment),
    url: text(item.url),
    recommendedBy: text(item.recommendedBy),
    startedAt: text(item.startedAt),
    finishedAt: text(item.finishedAt),
  };
}

const orNull = (value: string) => value.trim() || null;
const numberOrNull = (value: string) => (value.trim() ? Number(value) : null);

/** Пустые поля уходят как null; поля чужого вида (серии у фильма) очищаются */
function toDraft(values: FormValues): ItemDraft {
  const episodic = EPISODIC_KINDS.has(values.kind);
  const counted = PROGRESS_LABELS[values.kind] !== undefined;
  const finished = values.status === "completed" || values.status === "dropped";
  return {
    kind: values.kind,
    title: values.title.trim(),
    status: values.status,
    rating: values.rating,
    creator: orNull(values.creator),
    year: numberOrNull(values.year),
    genres: [
      ...new Set(
        values.genres
          .split(",")
          .map((genre) => genre.trim())
          .filter(Boolean),
      ),
    ],
    platform: values.kind === "game" ? orNull(values.platform) : null,
    season: episodic ? numberOrNull(values.season) : null,
    progress: counted ? numberOrNull(values.progress) : null,
    progressTotal: counted ? numberOrNull(values.progressTotal) : null,
    comment: orNull(values.comment),
    url: orNull(values.url),
    recommendedBy: orNull(values.recommendedBy),
    startedAt: orNull(values.startedAt),
    finishedAt: finished ? orNull(values.finishedAt) : null,
  };
}

interface DialogProps {
  readonly shelf: TrackerShelf;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CreateItemDialog({ shelf, open, onOpenChange }: DialogProps) {
  const create = useCreateItem();
  const invalidate = useInvalidateTracker();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Добавить: ${shelf.title}`}>
      <ItemForm
        shelf={shelf}
        initial={emptyForm(shelf)}
        submitLabel="Добавить"
        onCancel={() => onOpenChange(false)}
        onSubmit={async (draft, files) => {
          const id = await create.mutateAsync(draft);
          // Позиция уже создана: сбой кадров не должен оставлять форму открытой,
          // иначе повторная отправка создаст дубль
          const failed = await uploadImages(id, files);
          await invalidate();
          toast.success(`«${draft.title}» добавлено`);
          if (failed) {
            toast.error(`Не загрузились кадры: ${failed}. Добавь их в правке`);
          }
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

/** Загрузить кадры по одному, сохраняя порядок; вернуть число незагруженных */
async function uploadImages(itemId: string, files: ReadonlyArray<File>): Promise<number> {
  let failed = 0;
  for (const file of files) {
    try {
      await trackerApi.addImage(itemId, file);
    } catch {
      failed += 1;
    }
  }
  return failed;
}

export function EditItemDialog({
  shelf,
  item,
  open,
  onOpenChange,
}: DialogProps & { readonly item: TrackedItem }) {
  const update = useUpdateItem(item.id);
  const addImages = useAddImages(item.id);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={item.title}
      description={KIND_LABELS[item.kind]}
    >
      <ItemForm
        shelf={shelf}
        initial={toFormValues(item)}
        item={item}
        submitLabel="Сохранить"
        onCancel={() => onOpenChange(false)}
        onSubmit={async (draft, files) => {
          await update.mutateAsync(changedFields(toDraft(toFormValues(item)), draft));
          if (files.length) {
            await addImages.mutateAsync(files);
          }
          toast.success("Сохранено");
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

interface ItemFormProps {
  readonly shelf: TrackerShelf;
  readonly initial: FormValues;
  readonly item?: TrackedItem;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: ItemDraft, files: ReadonlyArray<File>) => Promise<void>;
}

function ItemForm({ shelf, initial, item, submitLabel, onCancel, onSubmit }: ItemFormProps) {
  const [files, setFiles] = useState<File[]>([]);
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: initial });
  const kind = useWatch({ control, name: "kind" });
  const status = useWatch({ control, name: "status" });
  const progressLabels = PROGRESS_LABELS[kind];
  const finished = status === "completed" || status === "dropped";
  // У того, что ещё не начато, нет ни прогресса, ни даты начала
  const started = status !== "planned";

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(toDraft(values), files);
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить"));
    }
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
      <Field label="Название" required error={errors.title?.message}>
        {(props) => <Input {...props} {...register("title")} autoFocus />}
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {shelf.kinds.length > 1 ? (
          <Field label="Вид">
            {(props) => (
              <Select {...props} {...register("kind")}>
                {shelf.kinds.map((option) => (
                  <option key={option} value={option}>
                    {KIND_LABELS[option]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        ) : null}
        <Field label="Статус">
          {(props) => (
            <Select {...props} {...register("status")}>
              {TRACK_STATUSES.map((option) => (
                <option key={option} value={option}>
                  {shelf.statuses[option]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {finished ? (
        // Оценка появляется вместе с отметкой «завершено» или «брошено»
        <Field label="Оценка">
          {(_props, labelId) => (
            <Controller
              control={control}
              name="rating"
              render={({ field }) => (
                <RatingPicker value={field.value} onChange={field.onChange} labelId={labelId} />
              )}
            />
          )}
        </Field>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
        <Field label={CREATOR_LABELS[kind]} error={errors.creator?.message}>
          {(props) => <Input {...props} {...register("creator")} />}
        </Field>
        <Field label="Год" error={errors.year?.message}>
          {(props) => (
            <Input {...props} {...register("year")} inputMode="numeric" placeholder="1979" />
          )}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Жанры" hint="Через запятую">
          {(props) => <Input {...props} {...register("genres")} placeholder="драма, фантастика" />}
        </Field>
        {kind === "game" ? (
          <Field label="Платформа" error={errors.platform?.message}>
            {(props) => <Input {...props} {...register("platform")} placeholder="PC, Switch" />}
          </Field>
        ) : (
          <RecommendedField register={register} error={errors.recommendedBy?.message} />
        )}
      </div>
      {kind === "game" ? (
        <RecommendedField register={register} error={errors.recommendedBy?.message} />
      ) : null}
      {progressLabels && started ? (
        <div className="grid grid-cols-3 gap-3">
          {EPISODIC_KINDS.has(kind) ? (
            <Field label="Сезон" error={errors.season?.message}>
              {(props) => <Input {...props} {...register("season")} inputMode="numeric" />}
            </Field>
          ) : null}
          <Field label={progressLabels.current} error={errors.progress?.message}>
            {(props) => <Input {...props} {...register("progress")} inputMode="numeric" />}
          </Field>
          <Field label={progressLabels.total} error={errors.progressTotal?.message}>
            {(props) => <Input {...props} {...register("progressTotal")} inputMode="numeric" />}
          </Field>
        </div>
      ) : null}
      {started ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Начала">
            {(props) => <Input {...props} {...register("startedAt")} type="date" />}
          </Field>
          {finished ? (
            <Field label={status === "dropped" ? "Бросила" : "Закончила"} hint="Пусто — сегодня">
              {(props) => <Input {...props} {...register("finishedAt")} type="date" />}
            </Field>
          ) : null}
        </div>
      ) : null}
      <Field label="Ссылка" error={errors.url?.message}>
        {(props) => <Input {...props} {...register("url")} type="url" placeholder="https://…" />}
      </Field>
      <Field label="Мысли и впечатления">
        {(props) => <Textarea {...props} {...register("comment")} />}
      </Field>
      <ImagesField item={item} files={files} onFilesChange={setFiles} />
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

interface ImagesFieldProps {
  readonly item?: TrackedItem;
  readonly files: ReadonlyArray<File>;
  readonly onFilesChange: (files: File[]) => void;
}

/** Сохранённые кадры с удалением и новые файлы, которые загрузятся при сохранении */
function ImagesField({ item, files, onFilesChange }: ImagesFieldProps) {
  const removeImage = useRemoveImage();
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-xs font-medium text-muted">Кадры и скриншоты</legend>
      {item?.images.length ? (
        <ul className="grid grid-cols-4 gap-2">
          {item.images.map((image) => (
            <li key={image.id} className="group relative aspect-video overflow-hidden rounded-md">
              <img
                src={imageSrc(image)}
                alt={image.caption ?? item.title}
                className="size-full object-cover"
              />
              <IconButton
                label="Удалить кадр"
                className="absolute top-1 right-1 bg-black/60 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={() => removeImage.mutate(image.id)}
              >
                <Trash2 className="size-3.5" />
              </IconButton>
            </li>
          ))}
        </ul>
      ) : null}
      <label className="inline-flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-md border border-dashed border-line px-3 text-sm text-muted hover:text-ink">
        <ImagePlus className="size-4" />
        {files.length ? `Выбрано файлов: ${files.length}` : "Добавить кадры"}
        <input
          type="file"
          accept={IMAGE_TYPES}
          multiple
          aria-label="Добавить кадры"
          className="sr-only"
          onChange={(event) => onFilesChange([...(event.target.files ?? [])])}
        />
      </label>
    </fieldset>
  );
}

interface RecommendedFieldProps {
  readonly register: UseFormRegister<FormValues>;
  readonly error?: string;
}

function RecommendedField({ register, error }: RecommendedFieldProps) {
  return (
    <Field label="Кто посоветовал" error={error}>
      {(props) => <Input {...props} {...register("recommendedBy")} />}
    </Field>
  );
}
