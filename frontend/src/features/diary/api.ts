import { z } from "zod";

import { createdRecordSchema, type CursorPage, operationStatusSchema } from "@/api/common";
import { CrudClient } from "@/api/crud";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Дата без времени в формате YYYY-MM-DD, как entry_date в services/diary */
const isoDateSchema = z.iso.date();

const photoSchema = z
  .object({
    id_: z.uuid(),
    content_type: z.string(),
    size: z.number().int(),
    caption: z.string().nullable(),
    position: z.number().int(),
    tags: z.array(z.string()),
    /** Фото выбрано обложкой дня в календаре */
    day_cover: z.boolean().default(false),
    created_at: z.iso.datetime({ offset: true }),
    content_url: z.string(),
    kind: z.enum(["photo", "video"]),
  })
  .transform(({ id_, content_type, content_url, created_at, day_cover, ...rest }) => ({
    ...rest,
    id: id_,
    contentType: content_type,
    dayCover: day_cover,
    src: photoSrc(content_url),
    createdAt: new Date(created_at),
  }));

export type Photo = z.output<typeof photoSchema>;

const scalarValueSchema = z.union([z.number(), z.string()]);
/** Строка поля-списка: значения колонок по их идентификаторам */
const listRowSchema = z.record(z.string(), scalarValueSchema);
/** Значение поля шаблона в записи: число, текст или строки списка */
const fieldValueSchema = z.union([scalarValueSchema, z.array(listRowSchema)]);

export type ScalarValue = z.output<typeof scalarValueSchema>;
export type ListRow = z.output<typeof listRowSchema>;
export type FieldValue = z.output<typeof fieldValueSchema>;
export type FieldValues = Readonly<Record<string, FieldValue>>;

const COLUMN_KINDS = ["number", "text", "choice"] as const;
const FIELD_KINDS = [...COLUMN_KINDS, "list"] as const;
export type ColumnKind = (typeof COLUMN_KINDS)[number];
export type FieldKind = (typeof FIELD_KINDS)[number];

const REQUIRED_MEDIA = ["photo", "video"] as const;
export type RequiredMedia = (typeof REQUIRED_MEDIA)[number];
const DISPLAYS = ["default", "quote"] as const;
export type Display = (typeof DISPLAYS)[number];

/** Варианты выбора, например группы мышц; у других видов их нет */
const optionsSchema = z.array(z.string()).nullable().default(null);

const columnSchema = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(COLUMN_KINDS),
  unit: z.string().nullable(),
  options: optionsSchema,
});

export type Column = z.output<typeof columnSchema>;

const templateFieldSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    kind: z.enum(FIELD_KINDS),
    unit: z.string().nullable(),
    options: optionsSchema,
    columns: z.array(columnSchema).nullable().default(null),
    // Колонка-выбор, по которой строки списка делятся на группы, например группа мышц
    group_by: z.string().nullable().default(null),
    // План: строки, которые подставляются в новую запись, например программа тренировки
    preset: z.array(listRowSchema).nullable().default(null),
  })
  .transform(({ group_by, ...rest }) => ({ ...rest, groupBy: group_by }));

export type TemplateField = z.output<typeof templateFieldSchema>;

const templateSchema = z
  .object({
    id_: z.uuid(),
    name: z.string(),
    fields: z.array(templateFieldSchema),
    show_in_memories: z.boolean(),
    // Служебный тип, например «Ачивка»: его записи пишут другие сервисы, это не активность
    counts_as_activity: z.boolean().default(true),
    required_media: z.enum(REQUIRED_MEDIA).nullable(),
    display: z.enum(DISPLAYS),
    // Шаблон заголовка, например «Замер от {дата}»; без него заголовок вводится вручную
    title_pattern: z.string().nullable().default(null),
    // Тип записи, которую нужно заполнить на следующий день, например крепатура
    follow_up_template_id: z.uuid().nullable().default(null),
  })
  .transform(
    ({
      id_,
      show_in_memories,
      counts_as_activity,
      required_media,
      title_pattern,
      follow_up_template_id,
      ...rest
    }) => ({
      ...rest,
      id: id_,
      showInMemories: show_in_memories,
      countsAsActivity: counts_as_activity,
      requiredMedia: required_media,
      titlePattern: title_pattern,
      followUpTemplateId: follow_up_template_id,
    }),
  );

export type Template = z.output<typeof templateSchema>;

type WithOptionalId<T> = Omit<T, "id"> & { readonly id?: string };

/** Поле шаблона, как его отправляет форма: у нового поля идентификатора ещё нет */
export type FieldDraft = WithOptionalId<Omit<TemplateField, "columns">> & {
  readonly columns: ReadonlyArray<WithOptionalId<Column>> | null;
};

/** Шаблон, как его отправляет форма */
export interface TemplateDraft {
  readonly name: string;
  readonly fields: ReadonlyArray<FieldDraft>;
  readonly showInMemories: boolean;
  readonly requiredMedia: RequiredMedia | null;
  readonly display: Display;
  readonly titlePattern: string | null;
  readonly followUpTemplateId: string | null;
}

function templateBody({
  showInMemories,
  requiredMedia,
  titlePattern,
  followUpTemplateId,
  fields,
  ...rest
}: TemplateDraft) {
  return {
    ...rest,
    fields: fields.map(({ groupBy, ...field }) => ({ ...field, group_by: groupBy })),
    show_in_memories: showInMemories,
    required_media: requiredMedia,
    title_pattern: titlePattern,
    follow_up_template_id: followUpTemplateId,
  };
}

const entrySchema = z
  .object({
    id_: z.uuid(),
    entry_date: isoDateSchema,
    title: z.string().nullable(),
    text: z.string().nullable(),
    // Старый Diary без шаблонов не присылает этих полей: тогда запись обычная
    template_id: z.uuid().nullable().default(null),
    values: z.record(z.string(), fieldValueSchema).default({}),
    photos: z.array(photoSchema),
    created_at: z.iso.datetime({ offset: true }),
    updated_at: z.iso.datetime({ offset: true }),
  })
  .transform(({ id_, entry_date, template_id, created_at, updated_at, ...rest }) => ({
    ...rest,
    id: id_,
    date: entry_date,
    templateId: template_id,
    createdAt: new Date(created_at),
    updatedAt: new Date(updated_at),
  }));

export type Entry = z.output<typeof entrySchema>;

const entriesSchema = z.array(entrySchema);

const calendarDaySchema = z
  .object({
    entry_date: isoDateSchema,
    entries: z.number().int(),
    photos: z.number().int(),
    videos: z.number().int(),
    cover_url: z.string().nullable(),
  })
  .transform(({ entry_date, cover_url, ...rest }) => ({
    ...rest,
    date: entry_date,
    coverSrc: cover_url === null ? null : photoSrc(cover_url),
  }));

export type CalendarDay = z.output<typeof calendarDaySchema>;

const calendarSchema = z.array(calendarDaySchema);

const foundPhotoSchema = z
  .intersection(photoSchema, z.object({ entry_id: z.uuid(), entry_date: isoDateSchema }))
  .transform(({ entry_id, entry_date, ...photo }) => ({
    ...photo,
    entryId: entry_id,
    entryDate: entry_date,
  }));

export type FoundPhoto = z.output<typeof foundPhotoSchema>;

const tagsSchema = z.array(z.object({ name: z.string(), count: z.number().int() }));

export type TagUsage = z.output<typeof tagsSchema>[number];

/** Поля записи, которые пользователь меняет в редакторе дня */
export interface EntryDraft {
  readonly title: string | null;
  readonly text: string | null;
  /** Шаблон особой записи; null — обычная запись */
  readonly templateId: string | null;
  readonly values: FieldValues;
}

/** Новая запись: черновик и день, к которому она относится */
export interface DatedEntryDraft extends EntryDraft {
  /** День записи в формате YYYY-MM-DD */
  readonly date: string;
}

export interface PhotoChanges {
  readonly caption?: string | null;
  readonly tags?: ReadonlyArray<string>;
  /** Место в записи: 0 делает фото обложкой */
  readonly position?: number;
}

export interface NewPhoto {
  readonly file: Blob;
  readonly caption?: string;
  readonly tags?: ReadonlyArray<string>;
}

/** Записей за один день немного; страница с запасом забирает их одним запросом */
const DAY_PAGE_SIZE = 100;
/** Наибольшая страница истории в services/common/schemas/schema.py */
const MAX_PAGE_SIZE = 100;

/**
 * По дням, внутри дня — по времени создания. Сервис упорядочивает записи одного дня по
 * случайному UUID, и без этого новая запись вставала бы в произвольное место дня
 */
function chronological(entries: ReadonlyArray<Entry>): Entry[] {
  return [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.createdAt.getTime() - b.createdAt.getTime(),
  );
}

/** Адрес файла фотографии для img: сервис отдаёт путь от корня Gateway */
export function photoSrc(contentUrl: string): string {
  return `${API_BASE_URL}${contentUrl}`;
}

/** Ответ загрузки: такой же файл уже был в этом дне — сервис вернул имеющееся фото */
const addedPhotoSchema = z.object({ id: z.uuid(), duplicate: z.boolean().default(false) });

type AddedPhoto = z.output<typeof addedPhotoSchema>;

/**
 * Клиент маршрутов /diary в Gateway. Записи дня ходят по типовым маршрутам CRUD:
 * в теле дата записи — entry_date, шаблон — template_id
 */
class DiaryApi extends CrudClient<Entry, DatedEntryDraft> {
  constructor(client: HttpClient) {
    super(client, "/diary/entries", entrySchema);
  }

  calendar(year: number, month: number, signal?: AbortSignal): Promise<CalendarDay[]> {
    return this.client.get("/diary/calendar", calendarSchema, { query: { year, month }, signal });
  }

  /** Записи одного дня в порядке создания */
  async day(date: string, signal?: AbortSignal): Promise<Entry[]> {
    const query = { date_from: date, date_to: date, direction: "asc", limit: DAY_PAGE_SIZE };
    const page = await this.page(query, signal);
    return chronological(page.items);
  }

  /** Последние записи, новые первыми: из их фото выбирают картинки другие разделы */
  async recent(signal?: AbortSignal): Promise<Entry[]> {
    const page = await this.page({ direction: "desc", limit: MAX_PAGE_SIZE }, signal);
    return [...page.items];
  }

  /** Все записи по шаблону от старых к новым: личный дневник читается целиком постранично */
  async templateEntries(templateId: string, signal?: AbortSignal): Promise<Entry[]> {
    const entries: Entry[] = [];
    let cursor: string | null = null;
    do {
      const query: Record<string, string | number> = {
        template_id: templateId,
        direction: "asc",
        limit: MAX_PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      };
      const page: CursorPage<Entry> = await this.page(query, signal);
      entries.push(...page.items);
      cursor = page.nextCursor;
    } while (cursor);
    return chronological(entries);
  }

  protected override toPayload({ date, templateId, ...rest }: Partial<DatedEntryDraft>) {
    return { entry_date: date, ...rest, template_id: templateId };
  }

  templates(signal?: AbortSignal): Promise<Template[]> {
    return this.client.get("/diary/templates", z.array(templateSchema), { signal });
  }

  createTemplate(draft: TemplateDraft): Promise<string> {
    return this.client.post("/diary/templates", createdRecordSchema, {
      body: templateBody(draft),
    });
  }

  updateTemplate(id: string, draft: TemplateDraft): Promise<void> {
    return this.client.patch(`/diary/templates/${id}`, operationStatusSchema, {
      body: templateBody(draft),
    });
  }

  deleteTemplate(id: string): Promise<void> {
    return this.client.delete(`/diary/templates/${id}`, operationStatusSchema);
  }

  addPhoto(entryId: string, { file, caption, tags = [] }: NewPhoto): Promise<AddedPhoto> {
    const form = new FormData();
    form.set("file", file);
    if (caption) {
      form.set("caption", caption);
    }
    tags.forEach((tag) => form.append("tags", tag));
    return this.client.post(`/diary/entries/${entryId}/photos`, addedPhotoSchema, {
      body: form,
    });
  }

  updatePhoto(id: string, changes: PhotoChanges): Promise<void> {
    return this.client.patch(`/diary/photos/${id}`, operationStatusSchema, { body: changes });
  }

  /** Сделать фото обложкой его дня в календаре вместо первого фото дня */
  makeDayCover(id: string): Promise<void> {
    return this.client.put(`/diary/photos/${id}/day-cover`, operationStatusSchema);
  }

  deletePhoto(id: string): Promise<void> {
    return this.client.delete(`/diary/photos/${id}`, operationStatusSchema);
  }

  /** Записи прошлых лет за тот же день; дату задаёт браузер в часовом поясе пользователя */
  onThisDay(on: string, signal?: AbortSignal): Promise<Entry[]> {
    return this.client.get("/diary/memories/on-this-day", entriesSchema, {
      query: { on },
      signal,
    });
  }

  randomMemories(limit: number, signal?: AbortSignal): Promise<Entry[]> {
    return this.client.get("/diary/memories/random", entriesSchema, { query: { limit }, signal });
  }

  photosWithTag(tag: string, signal?: AbortSignal): Promise<FoundPhoto[]> {
    return this.client.get("/diary/photos", z.array(foundPhotoSchema), {
      query: { tag },
      signal,
    });
  }

  tags(signal?: AbortSignal): Promise<TagUsage[]> {
    return this.client.get("/diary/tags", tagsSchema, { signal });
  }
}

export const diaryApi = new DiaryApi(gateway);
