import { z } from "zod";

import { createdRecordSchema, type CursorPage, operationStatusSchema } from "@/api/common";
import { CrudClient } from "@/api/crud";
import { API_BASE_URL, gateway } from "@/api/gateway";
import type { HttpClient, Query } from "@/api/http";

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

type Ingredient = z.output<typeof ingredientSchema>;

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

const prescriptionSchema = z
  .object({
    id_: z.uuid(),
    title: z.string(),
    doctor: z.string().nullable(),
    issued_on: z.iso.date(),
    instructions: z.string().nullable(),
    images: z.array(z.object({ id_: z.uuid() }).transform(({ id_ }) => ({ id: id_ }))),
  })
  .transform(({ id_, issued_on, ...rest }) => ({ ...rest, id: id_, issuedOn: issued_on }));

export type Prescription = z.output<typeof prescriptionSchema>;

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

/** Поля назначения врача; null очищает поле */
export interface PrescriptionDraft {
  readonly title?: string;
  readonly doctor?: string | null;
  readonly issuedOn?: string;
  readonly instructions?: string | null;
}

export interface IntakeMark {
  readonly medicineId: string;
  readonly day: string;
  readonly time: string;
  readonly taken: boolean;
}

const BASE_PATH = "/care";
const PRESCRIPTION_IMAGES_PATH = `${BASE_PATH}/prescription-images`;
// Средств, лекарств и рецептов немного: список читается одной страницей
const LIST_LIMIT = 100;

/** Имена полей в API: остальные совпадают */
const FIELD_NAMES: Readonly<Record<string, string>> = {
  inUse: "in_use",
  startsOn: "starts_on",
  endsOn: "ends_on",
  cookMinutes: "cook_minutes",
  issuedOn: "issued_on",
};

/** Тело запроса в именах API: пропущенные поля не отправляются */
function toPayload(changes: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [FIELD_NAMES[key] ?? key, value]),
  );
}

/** Записи одной сущности: общие маршруты CRUD и список одной страницей по названию */
class Collection<T, D extends object> extends CrudClient<T, D, D> {
  async list(query: Query, signal?: AbortSignal): Promise<ReadonlyArray<T>> {
    const page = await this.page({ sort_by: "title", limit: LIST_LIMIT, ...query }, signal);
    return page.items;
  }

  protected override toPayload(fields: D): Record<string, unknown> {
    return toPayload(fields);
  }
}

/** Назначения копятся годами, поэтому читаются страницами: свежие первыми */
class PrescriptionsClient extends CrudClient<Prescription, PrescriptionDraft, PrescriptionDraft> {
  list(
    search: string,
    cursor: string | undefined,
    signal?: AbortSignal,
  ): Promise<CursorPage<Prescription>> {
    return this.page(
      { sort_by: "issued_on", direction: "desc", search: search || undefined, cursor },
      signal,
    );
  }

  addImage(id: string, file: File): Promise<string> {
    const form = new FormData();
    form.append("file", file);
    return this.client.post(`${this.itemPath(id)}/images`, createdRecordSchema, { body: form });
  }

  removeImage(imageId: string): Promise<void> {
    return this.client.delete(`${PRESCRIPTION_IMAGES_PATH}/${imageId}`, operationStatusSchema);
  }

  protected override toPayload(fields: PrescriptionDraft): Record<string, unknown> {
    return toPayload(fields);
  }
}

/** Адрес файла фотографии назначения */
export function prescriptionImageSrc(imageId: string): string {
  return `${API_BASE_URL}${PRESCRIPTION_IMAGES_PATH}/${imageId}/content`;
}

/** Клиент маршрутов /care в Gateway */
class CareApi {
  readonly products: Collection<Product, ProductDraft>;
  readonly medicines: Collection<Medicine, MedicineDraft>;
  readonly recipes: Collection<Recipe, RecipeDraft>;
  readonly prescriptions: PrescriptionsClient;

  constructor(private readonly client: HttpClient) {
    this.products = new Collection(client, `${BASE_PATH}/skin/products`, productSchema);
    this.medicines = new Collection(client, `${BASE_PATH}/medicines`, medicineSchema);
    this.recipes = new Collection(client, `${BASE_PATH}/recipes`, recipeSchema);
    this.prescriptions = new PrescriptionsClient(
      client,
      `${BASE_PATH}/prescriptions`,
      prescriptionSchema,
    );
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
