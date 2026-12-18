import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадают с PlanSource и Frequency в services/planner/enums.py */
export const PLAN_SOURCES = [
  "manual",
  "tracker",
  "publication",
  "routine",
  "diary",
  "roadmap",
  "notes",
  "recipe",
] as const;
export type PlanSource = (typeof PLAN_SOURCES)[number];

export const FREQUENCIES = ["daily", "weekly", "monthly"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

/** Сервис отдаёт время как «09:30:00»; в интерфейсе нужны часы и минуты */
const timeSchema = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/)
  .transform((value) => value.slice(0, 5));
const isoDateSchema = z.iso.date();
const moment = z.iso.datetime({ offset: true });

const planItemSchema = z
  .object({
    id_: z.uuid(),
    day: isoDateSchema,
    title: z.string(),
    notes: z.string().nullable(),
    start_time: timeSchema.nullable(),
    end_time: timeSchema.nullable(),
    done: z.boolean(),
    position: z.number().int(),
    source: z.enum(PLAN_SOURCES),
    source_ref: z.string().nullable(),
    routine_id: z.uuid().nullable(),
  })
  .transform(({ id_, start_time, end_time, source_ref, routine_id, ...rest }) => ({
    ...rest,
    id: id_,
    startTime: start_time,
    endTime: end_time,
    sourceRef: source_ref,
    routineId: routine_id,
  }));

export type PlanItem = z.output<typeof planItemSchema>;

/** Добавленное дело: created=false — такое напоминание в этот день уже было */
const createdItemSchema = z.object({ id: z.uuid(), created: z.boolean().default(true) });
export type CreatedItem = z.output<typeof createdItemSchema>;

const calendarEventSchema = z
  .object({
    uid: z.string(),
    title: z.string(),
    calendar: z.string().nullable(),
    location: z.string().nullable(),
    all_day: z.boolean(),
    start: moment.nullable(),
    end: moment.nullable(),
  })
  .transform(({ all_day, start, end, ...rest }) => ({
    ...rest,
    allDay: all_day,
    start: start === null ? null : new Date(start),
    end: end === null ? null : new Date(end),
  }));

export type CalendarEvent = z.output<typeof calendarEventSchema>;

const calendarStateSchema = z
  .object({
    connected: z.boolean(),
    error: z.string().nullable(),
    events: z.array(calendarEventSchema),
    synced_at: moment.nullable(),
  })
  .transform(({ synced_at, ...rest }) => ({
    ...rest,
    syncedAt: synced_at === null ? null : new Date(synced_at),
  }));

/** События дня из календаря Apple и время, когда их последний раз получили */
export type CalendarState = z.output<typeof calendarStateSchema>;

const dayPlanSchema = z.object({
  day: isoDateSchema,
  items: z.array(planItemSchema),
  calendar: calendarStateSchema,
});

export type DayPlan = z.output<typeof dayPlanSchema>;

const suggestionSchema = z
  .object({
    title: z.string(),
    hint: z.string().nullable(),
    source: z.enum(PLAN_SOURCES),
    source_ref: z.string(),
  })
  .transform(({ source_ref, ...rest }) => ({ ...rest, sourceRef: source_ref }));

export type Suggestion = z.output<typeof suggestionSchema>;

const suggestionsSchema = z.object({
  groups: z.array(
    z.object({ key: z.string(), title: z.string(), items: z.array(suggestionSchema) }),
  ),
  failures: z.array(z.object({ source: z.string(), error: z.string() })),
});

export type Suggestions = z.output<typeof suggestionsSchema>;
export type SuggestionGroup = Suggestions["groups"][number];

const routineSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    notes: z.string().nullable(),
    start_time: timeSchema.nullable(),
    end_time: timeSchema.nullable(),
    frequency: z.enum(FREQUENCIES),
    every: z.number().int(),
    weekdays: z.array(z.number().int()),
    start_date: isoDateSchema,
    end_date: isoDateSchema.nullable(),
  })
  .transform(({ id_, start_time, end_time, start_date, end_date, ...rest }) => ({
    ...rest,
    id: id_,
    startTime: start_time,
    endTime: end_time,
    startDate: start_date,
    endDate: end_date,
  }));

export type Routine = z.output<typeof routineSchema>;

const templateSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    notes: z.string().nullable(),
    start_time: timeSchema.nullable(),
    end_time: timeSchema.nullable(),
  })
  .transform(({ id_, start_time, end_time, ...rest }) => ({
    ...rest,
    id: id_,
    startTime: start_time,
    endTime: end_time,
  }));

/** Своя заготовка дела для быстрого добавления */
export type Template = z.output<typeof templateSchema>;

/** Поля дела, которые пользователь задаёт в конструкторе */
export interface ItemDraft {
  readonly title: string;
  readonly notes: string | null;
  readonly startTime: string | null;
  readonly endTime: string | null;
}

/** Новое дело: вписано вручную или взято из подсказки */
export interface NewItem extends ItemDraft {
  readonly day: string;
  readonly source: Exclude<PlanSource, "routine">;
  readonly sourceRef: string | null;
}

export interface ItemChanges extends Partial<ItemDraft> {
  readonly day?: string;
  readonly done?: boolean;
  readonly position?: number;
}

/** Расписание регулярного дела */
export interface RoutineDraft extends ItemDraft {
  readonly frequency: Frequency;
  readonly every: number;
  readonly weekdays: ReadonlyArray<number>;
  readonly startDate: string;
}

const BASE_PATH = "/planner";

/** Тело запроса в формате CreatePlanItem, UpdatePlanItem, CreateRoutine и CreateTemplate */
function toPayload(fields: Partial<NewItem & ItemChanges & RoutineDraft>) {
  const { startTime, endTime, sourceRef, startDate, ...rest } = fields;
  const renamed = { start_time: startTime, end_time: endTime, source_ref: sourceRef };
  const extra = startDate === undefined ? {} : { start_date: startDate };
  return {
    ...rest,
    ...extra,
    ...Object.fromEntries(Object.entries(renamed).filter(([, value]) => value !== undefined)),
  };
}

/** Часовой пояс браузера: в нём сервис показывает события календаря */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** Клиент маршрутов /planner в Gateway */
export class PlannerApi {
  constructor(private readonly client: HttpClient) {}

  day(day: string, signal?: AbortSignal): Promise<DayPlan> {
    const query = new URLSearchParams({ tz: browserTimeZone() });
    return this.client.get(`${BASE_PATH}/days/${day}?${query}`, dayPlanSchema, { signal });
  }

  /** Заново получить события дня из календаря Apple, минуя сохранённые */
  syncCalendar(day: string): Promise<CalendarState> {
    const query = new URLSearchParams({ tz: browserTimeZone() });
    return this.client.post(`${BASE_PATH}/days/${day}/calendar-sync?${query}`, calendarStateSchema);
  }

  suggestions(signal?: AbortSignal): Promise<Suggestions> {
    return this.client.get(`${BASE_PATH}/suggestions`, suggestionsSchema, { signal });
  }

  createItem(item: NewItem): Promise<CreatedItem> {
    return this.client.post(`${BASE_PATH}/items`, createdItemSchema, { body: toPayload(item) });
  }

  updateItem(id: string, changes: ItemChanges): Promise<void> {
    return this.client.patch(`${BASE_PATH}/items/${id}`, operationStatusSchema, {
      body: toPayload(changes),
    });
  }

  deleteItem(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/items/${id}`, operationStatusSchema);
  }

  routines(signal?: AbortSignal): Promise<Routine[]> {
    return this.client.get(`${BASE_PATH}/routines`, z.array(routineSchema), { signal });
  }

  createRoutine(routine: RoutineDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/routines`, createdRecordSchema, {
      body: toPayload(routine),
    });
  }

  /** Пропущенные поля сохраняют значения; невыполненные повторения пересоздаются */
  updateRoutine(id: string, changes: Partial<RoutineDraft>): Promise<void> {
    return this.client.patch(`${BASE_PATH}/routines/${id}`, operationStatusSchema, {
      body: toPayload(changes),
    });
  }

  deleteRoutine(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/routines/${id}`, operationStatusSchema);
  }

  templates(signal?: AbortSignal): Promise<Template[]> {
    return this.client.get(`${BASE_PATH}/templates`, z.array(templateSchema), { signal });
  }

  createTemplate(template: ItemDraft): Promise<string> {
    return this.client.post(`${BASE_PATH}/templates`, createdRecordSchema, {
      body: toPayload(template),
    });
  }

  deleteTemplate(id: string): Promise<void> {
    return this.client.delete(`${BASE_PATH}/templates/${id}`, operationStatusSchema);
  }
}

export const plannerApi = new PlannerApi(gateway);
