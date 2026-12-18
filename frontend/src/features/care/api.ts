import { z } from "zod";

import {
  createdRecordSchema,
  cursorPageSchema,
  deletedRecordsSchema,
  operationStatusSchema,
} from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадают с CarePeriod и MedicineKind в services/care/enums.py */
export const CARE_PERIODS = ["morning", "evening"] as const;
export type CarePeriod = (typeof CARE_PERIODS)[number];

export const MEDICINE_KINDS = ["vitamin", "supplement", "medicine"] as const;
export type MedicineKind = (typeof MEDICINE_KINDS)[number];

/** Сервис отдаёт время как «09:30:00»; в интерфейсе нужны часы и минуты */
const timeSchema = z
  .string()
  .regex(/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/)
  .transform((value) => value.slice(0, 5));
const moment = z.iso.datetime({ offset: true });

const stepSchema = z
  .object({ id_: z.uuid(), title: z.string(), accent: z.boolean() })
  .transform(({ id_, ...rest }) => ({ ...rest, id: id_ }));

export type SkinStep = z.output<typeof stepSchema>;

const slotSchema = z.object({
  weekday: z.number().int().min(1).max(7),
  period: z.enum(CARE_PERIODS),
  steps: z.array(stepSchema),
});

export type CareSlot = z.output<typeof slotSchema>;

const scheduleSchema = z.object({ slots: z.array(slotSchema) }).transform(({ slots }) => slots);

const productSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    purpose: z.string().nullable(),
    notes: z.string().nullable(),
    in_use: z.boolean(),
  })
  .transform(({ id_, in_use, ...rest }) => ({ ...rest, id: id_, inUse: in_use }));

export type Product = z.output<typeof productSchema>;

const medicineSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    kind: z.enum(MEDICINE_KINDS),
    dose: z.string().nullable(),
    notes: z.string().nullable(),
    times: z.array(timeSchema),
    weekdays: z.array(z.number().int()),
    starts_on: z.iso.date().nullable(),
    ends_on: z.iso.date().nullable(),
    active: z.boolean(),
  })
  .transform(({ id_, starts_on, ends_on, ...rest }) => ({
    ...rest,
    id: id_,
    startsOn: starts_on,
    endsOn: ends_on,
  }));

export type Medicine = z.output<typeof medicineSchema>;

const doseSchema = z
  .object({
    medicine_id: z.uuid(),
    title: z.string(),
    kind: z.enum(MEDICINE_KINDS),
    dose: z.string().nullable(),
    time: timeSchema,
    taken: z.boolean(),
    taken_at: moment.nullable(),
  })
  .transform(({ medicine_id, taken_at, ...rest }) => ({
    ...rest,
    medicineId: medicine_id,
    takenAt: taken_at ? new Date(taken_at) : null,
  }));

export type Dose = z.output<typeof doseSchema>;

const careDaySchema = z.object({
  day: z.iso.date(),
  skin: z.array(slotSchema),
  doses: z.array(doseSchema),
});

export type CareDay = z.output<typeof careDaySchema>;

const ingredientSchema = z.object({ name: z.string(), amount: z.string() });

export type Ingredient = z.output<typeof ingredientSchema>;

const recipeSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    description: z.string().nullable(),
    servings: z.number().int().nullable(),
    cook_minutes: z.number().int().nullable(),
    ingredients: z.array(ingredientSchema),
    steps: z.array(z.string()),
    updated_at: moment,
  })
  .transform(({ id_, cook_minutes, updated_at, ...rest }) => ({
    ...rest,
    id: id_,
    cookMinutes: cook_minutes,
    updatedAt: new Date(updated_at),
  }));

export type Recipe = z.output<typeof recipeSchema>;

export interface StepDraft {
  readonly title: string;
  readonly accent: boolean;
}

/** Поля средства; null очищает поле */
export interface ProductDraft {
  readonly title?: string;
  readonly purpose?: string | null;
  readonly notes?: string | null;
  readonly inUse?: boolean;
}

/** Поля лекарства с расписанием; null очищает поле */
export interface MedicineDraft {
  readonly title?: string;
  readonly kind?: MedicineKind;
  readonly dose?: string | null;
  readonly notes?: string | null;
  readonly times?: ReadonlyArray<string>;
  readonly weekdays?: ReadonlyArray<number>;
  readonly startsOn?: string | null;
  readonly endsOn?: string | null;
  readonly active?: boolean;
}

export interface RecipeDraft {
  readonly title?: string;
  readonly description?: string | null;
  readonly servings?: number | null;
  readonly cookMinutes?: number | null;
  readonly ingredients?: ReadonlyArray<Ingredient>;
  readonly steps?: ReadonlyArray<string>;
}

export interface IntakeMark {
  readonly medicineId: string;
  readonly day: string;
  readonly time: string;
  readonly taken: boolean;
}

const BASE_PATH = "/care";
// Средств, лекарств и рецептов немного: список читается одной страницей
const LIST_LIMIT = 100;

/** Имена полей в API: остальные совпадают */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  inUse: "in_use",
  startsOn: "starts_on",
  endsOn: "ends_on",
  cookMinutes: "cook_minutes",
};

/** Тело запроса в именах API: пропущенные поля не отправляются */
export function toPayload(changes: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [FIELD_NAMES[key] ?? key, value]),
  );
}

/** Записи одной сущности с общими маршрутами списка, создания, изменения и удаления */
class Collection<T, D extends object> {
  constructor(
    private readonly client: HttpClient,
    private readonly path: string,
    private readonly item: z.ZodType<T>,
  ) {}

  list(query: Record<string, string | number | undefined>, signal?: AbortSignal) {
    return this.client
      .get(this.path, cursorPageSchema(this.item), {
        query: { sort_by: "title", limit: LIST_LIMIT, ...query },
        signal,
      })
      .then((page) => page.items);
  }

  get(id: string, signal?: AbortSignal): Promise<T> {
    return this.client.get(`${this.path}/${id}`, this.item, { signal });
  }

  create(draft: D): Promise<string> {
    return this.client.post(this.path, createdRecordSchema, { body: toPayload(draft) });
  }

  update(id: string, draft: D): Promise<void> {
    return this.client.patch(`${this.path}/${id}`, operationStatusSchema, {
      body: toPayload(draft),
    });
  }

  remove(id: string): Promise<number> {
    return this.client.post(`${this.path}/bulk-delete`, deletedRecordsSchema, { body: [id] });
  }
}

/** Клиент маршрутов /care в Gateway */
export class CareApi {
  readonly products: Collection<Product, ProductDraft>;
  readonly medicines: Collection<Medicine, MedicineDraft>;
  readonly recipes: Collection<Recipe, RecipeDraft>;

  constructor(private readonly client: HttpClient) {
    this.products = new Collection(client, `${BASE_PATH}/skin/products`, productSchema);
    this.medicines = new Collection(client, `${BASE_PATH}/medicines`, medicineSchema);
    this.recipes = new Collection(client, `${BASE_PATH}/recipes`, recipeSchema);
  }

  schedule(signal?: AbortSignal): Promise<CareSlot[]> {
    return this.client.get(`${BASE_PATH}/skin/schedule`, scheduleSchema, { signal });
  }

  replaceSteps(weekday: number, period: CarePeriod, steps: ReadonlyArray<StepDraft>) {
    return this.client.put(`${BASE_PATH}/skin/schedule/${weekday}/${period}`, slotSchema, {
      body: { steps },
    });
  }

  day(day: string, signal?: AbortSignal): Promise<CareDay> {
    return this.client.get(`${BASE_PATH}/days/${day}`, careDaySchema, { signal });
  }

  mark({ medicineId, day, time, taken }: IntakeMark): Promise<Dose> {
    return this.client.put(`${BASE_PATH}/medicines/${medicineId}/intakes`, doseSchema, {
      body: { day, time, taken },
    });
  }
}

export const careApi = new CareApi(gateway);
