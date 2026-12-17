import { zodResolver } from "@hookform/resolvers/zod";
import { ImagePlus, Trash2 } from "lucide-react";
import { useCallback, useRef, useState, type ReactNode } from "react";
import {
  Controller,
  useForm,
  useWatch,
  type UseFormRegister,
  type UseFormReturn,
} from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button, IconButton } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { DropHint, FileDropZone } from "@/components/ui/FileDropZone";
import { QuoteList } from "@/components/ui/QuoteList";
import { SaveState } from "@/components/ui/SaveState";
import { useAutosave, useLeaveWarning } from "@/lib/autosave";
import { telegramApi } from "@/features/telegram/api";
import { SendToTelegramButton } from "@/features/telegram/SendToTelegramButton";
import { imagesOnly } from "@/lib/files";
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
  useDiaryConnected,
  useInvalidateTracker,
  useRemoveImage,
  useUpdateItem,
  useItemQuotes,
} from "./hooks";
import {
  CREATOR_LABELS,
  EPISODIC_KINDS,
  KIND_LABELS,
  MAX_RATING,
  PROGRESS_LABELS,
  type TrackerShelf,
} from "./options";
import { MediaFiles } from "./MediaFiles";
import { RatingPicker } from "./RatingPicker";

/** Ограничения совпадают с CreateItem в services/tracker/schema/item.py */
const TITLE_MAX = 200;
const CREATOR_MAX = 200;
const PERSON_MAX = 100;
const URL_PROTOCOL = /^https?$/;
const COUNT_PATTERN = /^\d{0,6}$/;
const YEAR_PATTERN = /^(\d{4})?$/;
const IMAGE_TYPE_LIST = ["image/jpeg", "image/png", "image/gif", "image/webp"];
const IMAGE_TYPES = IMAGE_TYPE_LIST.join(",");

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
  const [files, setFiles] = useState<File[]>([]);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: emptyForm(shelf),
  });
  const submit = form.handleSubmit(async (values) => {
    const draft = toDraft(values);
    try {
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
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить"));
    }
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={`Добавить: ${shelf.title}`}>
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <ItemFields
          shelf={shelf}
          form={form}
          images={
            <ImagesField
              pendingLabel={files.length ? `Выбрано файлов: ${files.length}` : undefined}
              onAdd={(added) => setFiles((current) => [...current, ...added])}
            />
          }
        />
        <p className="text-xs text-faint">
          Фильм, серии или книгу можно прикрепить после добавления — в окне правки позиции.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => onOpenChange(false)}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={form.formState.isSubmitting}>
            Добавить
          </Button>
        </div>
      </form>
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

/** Правка в виде строки: автосохранение сравнивает значения через === */
const draftKey = (draft: ItemDraft) => JSON.stringify(draft);

/**
 * Правка позиции без кнопки «Сохранить»: поля сохраняются после паузы во вводе,
 * кадры загружаются сразу, а несохранённое досохраняется при закрытии окна
 */
export function EditItemDialog({
  shelf,
  item,
  open,
  onOpenChange,
}: DialogProps & { readonly item: TrackedItem }) {
  const update = useUpdateItem(item.id);
  const addImages = useAddImages(item.id);
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: toFormValues(item),
    mode: "onChange",
  });
  const values = useWatch({ control: form.control });
  const parsed = formSchema.safeParse(values);
  const key = parsed.success ? draftKey(toDraft(parsed.data)) : null;

  const [initialKey] = useState(() => draftKey(toDraft(toFormValues(item))));
  // Пока в полях ошибка, сохраняется последнее верное состояние формы
  const [validKey, setValidKey] = useState(initialKey);
  if (key !== null && key !== validKey) {
    setValidKey(key);
  }
  // Что уже на сервере: от него считается, какие поля изменились
  const sent = useRef(initialKey);
  const save = useCallback(
    async (next: string) => {
      const changes = changedFields(JSON.parse(sent.current), JSON.parse(next));
      await update.mutateAsync(changes);
      sent.current = next;
    },
    [update],
  );
  const autosave = useAutosave(validKey, initialKey, save);
  useLeaveWarning(autosave.dirty || autosave.failed);

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={item.title}
      description={KIND_LABELS[item.kind]}
      status={
        <SaveState
          saving={update.isPending || addImages.isPending}
          failed={autosave.failed}
          dirty={autosave.dirty}
          note={key === null ? "Исправь поля, пока не сохраняется" : undefined}
          onRetry={() => void autosave.flush().catch(() => undefined)}
        />
      }
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => event.preventDefault()} noValidate>
        <ItemFields
          shelf={shelf}
          form={form}
          images={
            <ImagesField
              item={item}
              pendingLabel={addImages.isPending ? "Загружаю…" : undefined}
              onAdd={(added) => addImages.mutate(added)}
            />
          }
        />
      </form>
      <div className="mt-4 flex justify-end">
        <SendToTelegramButton send={() => telegramApi.shareTrackerItem(item.id)} />
      </div>
      <MediaFiles item={item} />
      <ItemQuotes item={item} />
    </Dialog>
  );
}

/**
 * Цитаты позиции: сохраняются сразу, как и остальные поля. Стоят после формы,
 * потому что вложить одну форму в другую нельзя
 */
function ItemQuotes({ item }: { readonly item: TrackedItem }) {
  const { add, update, remove, toDiary } = useItemQuotes(item.id);
  const diaryConnected = useDiaryConnected();
  return (
    <section aria-label="Цитаты" className="mt-6 flex flex-col gap-2 border-t border-line pt-4">
      <h3 className="text-xs font-medium text-muted">Цитаты</h3>
      <QuoteList
        quotes={item.quotes}
        onAdd={(draft) => add.mutateAsync(draft)}
        onUpdate={(id, draft) => update.mutateAsync({ id, ...draft })}
        onRemove={(id) => remove.mutateAsync(id)}
        onSendToDiary={diaryConnected ? (id) => toDiary.mutateAsync(id) : undefined}
        sourcePlaceholder="Персонаж, глава, страница или таймкод"
        emptyText="Цитат пока нет. Сохрани фразы, которые хочется запомнить: они уйдут и в заготовку поста."
      />
    </section>
  );
}

interface ItemFieldsProps {
  readonly shelf: TrackerShelf;
  readonly form: UseFormReturn<FormValues>;
  /** Поле кадров: при создании копит файлы, при правке загружает сразу */
  readonly images: ReactNode;
}

/** Поля позиции, общие для создания и правки */
function ItemFields({ shelf, form, images }: ItemFieldsProps) {
  const {
    register,
    control,
    formState: { errors },
  } = form;
  const kind = useWatch({ control, name: "kind" });
  const status = useWatch({ control, name: "status" });
  const progressLabels = PROGRESS_LABELS[kind];
  const finished = status === "completed" || status === "dropped";
  // У того, что ещё не начато, нет ни прогресса, ни даты начала
  const started = status !== "planned";

  return (
    <>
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
      {images}
    </>
  );
}

interface ImagesFieldProps {
  readonly item?: TrackedItem;
  /** Подпись кнопки вместо «Добавить кадры»: выбранные файлы или загрузка */
  readonly pendingLabel?: string;
  readonly onAdd: (files: File[]) => void;
}

/** Сохранённые кадры с удалением и добавление новых кнопкой, перетаскиванием или вставкой */
function ImagesField({ item, pendingLabel, onAdd }: ImagesFieldProps) {
  const removeImage = useRemoveImage();
  const addFiles = (added: ReadonlyArray<File>) => {
    const images = imagesOnly(added, IMAGE_TYPE_LIST);
    if (images.length) {
      onAdd(images);
    }
  };
  return (
    <FileDropZone pasteAnywhere dropLabel="Отпусти, чтобы добавить кадры" onFiles={addFiles}>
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
          {pendingLabel ?? "Добавить кадры"}
          <input
            type="file"
            accept={IMAGE_TYPES}
            multiple
            aria-label="Добавить кадры"
            className="sr-only"
            onChange={(event) => {
              addFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </label>
        <DropHint />
      </fieldset>
    </FileDropZone>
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
