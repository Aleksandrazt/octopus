import { http, HttpResponse } from "msw";

import { placeholderSvg } from "./museum";
import { apiUrl } from "./url";

/** Форматы совпадают с моделями ответа services/care/schema */
export interface MockStep {
  id_: string;
  title: string;
  accent: boolean;
}

interface MockSlot {
  weekday: number;
  period: "morning" | "evening";
  steps: MockStep[];
}

interface MockProduct {
  id_: string;
  title: string;
  purpose: string | null;
  notes: string | null;
  in_use: boolean;
  created_at: string;
  updated_at: string;
}

interface MockMedicine {
  id_: string;
  title: string;
  kind: "vitamin" | "supplement" | "medicine";
  dose: string | null;
  notes: string | null;
  times: string[];
  weekdays: number[];
  starts_on: string | null;
  ends_on: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

interface MockRecipe {
  id_: string;
  title: string;
  description: string | null;
  servings: number | null;
  cook_minutes: number | null;
  ingredients: { name: string; amount: string }[];
  steps: string[];
  created_at: string;
  updated_at: string;
}

interface MockPrescription {
  id_: string;
  title: string;
  doctor: string | null;
  issued_on: string;
  instructions: string | null;
  images: { id_: string; content_type: string; size: number }[];
  created_at: string;
  updated_at: string;
}

const PERIODS = ["morning", "evening"] as const;
const STAMP = "2026-12-01T09:00:00+00:00";
const ACCENT = "*";

export const DEMO_RECIPE_ID = "0c0c0000-0000-4000-8000-000000000001";
export const DEMO_PRESCRIPTION_ID = "0c0c0000-0000-4000-8000-000000000002";

const MORNING = ["Bioderma", "тоник", "дневной Synergetic", "Nivea SPF 30"];
const EVENING = ["Bioderma", "тоник", "ночной Synergetic"];
const RETINOL = [
  "Bioderma",
  "тоник",
  "дать коже высохнуть",
  "*ретинол KatieMur",
  "ночной Synergetic",
];
const GRACEFACE = ["Bioderma", "тоник", "*Graceface", "дневной Synergetic", "Nivea SPF 30"];
const PATCHES = [
  "Bioderma",
  "*патчи Red Wine Please!, затем снять",
  "тоник",
  "дневной Synergetic",
  "Nivea SPF 30",
];
/** Та же неделя, что заполняет миграция 0002_seed_skin_schedule */
const DEMO_WEEK: Record<number, readonly [string[], string[]]> = {
  1: [MORNING, EVENING],
  2: [MORNING, RETINOL],
  3: [PATCHES, EVENING],
  4: [GRACEFACE, EVENING],
  5: [MORNING, RETINOL],
  6: [GRACEFACE, EVENING],
  7: [MORNING, EVENING],
};

function steps(titles: ReadonlyArray<string>): MockStep[] {
  return titles.map((title) => ({
    id_: crypto.randomUUID(),
    title: title.replace(ACCENT, ""),
    accent: title.startsWith(ACCENT),
  }));
}

function demoWeek(): MockSlot[] {
  return Object.entries(DEMO_WEEK).flatMap(([weekday, periods]) =>
    PERIODS.map((period, index) => ({
      weekday: Number(weekday),
      period,
      steps: steps(periods[index] ?? []),
    })),
  );
}

function mockMedicine(fields: Partial<MockMedicine> & Pick<MockMedicine, "title">) {
  return {
    id_: crypto.randomUUID(),
    kind: "vitamin",
    dose: null,
    notes: null,
    times: [],
    weekdays: [],
    starts_on: null,
    ends_on: null,
    active: true,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  } satisfies MockMedicine;
}

export function mockRecipe(fields: Partial<MockRecipe> & Pick<MockRecipe, "title">): MockRecipe {
  return {
    id_: crypto.randomUUID(),
    description: null,
    servings: null,
    cook_minutes: null,
    ingredients: [],
    steps: [],
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

function mockPhoto(): MockPrescription["images"][number] {
  return { id_: crypto.randomUUID(), content_type: "image/jpeg", size: 1024 };
}

export function mockPrescription(
  fields: Partial<MockPrescription> & Pick<MockPrescription, "title">,
): MockPrescription {
  return {
    id_: crypto.randomUUID(),
    doctor: null,
    issued_on: "2026-12-01",
    instructions: null,
    images: [],
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

function mockProduct(fields: Partial<MockProduct> & Pick<MockProduct, "title">): MockProduct {
  return {
    id_: crypto.randomUUID(),
    purpose: null,
    notes: null,
    in_use: true,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

interface CareData {
  readonly week?: MockSlot[];
  readonly products?: MockProduct[];
  readonly medicines?: MockMedicine[];
  readonly recipes?: MockRecipe[];
  readonly prescriptions?: MockPrescription[];
}

function demoData(): Required<CareData> {
  return {
    week: demoWeek(),
    products: [
      mockProduct({ title: "Bioderma", purpose: "очищение" }),
      mockProduct({ title: "Nivea SPF 30", purpose: "защита от солнца" }),
    ],
    medicines: [
      mockMedicine({ title: "Витамин D", dose: "2000 МЕ", times: ["09:00:00"] }),
      mockMedicine({
        title: "Омега-3",
        kind: "supplement",
        dose: "1 капсула",
        times: ["09:00:00", "21:00:00"],
      }),
    ],
    recipes: [
      mockRecipe({
        id_: DEMO_RECIPE_ID,
        title: "Сырники",
        servings: 2,
        cook_minutes: 25,
        ingredients: [
          { name: "Творог 5%", amount: "400 г" },
          { name: "Яйцо", amount: "1 шт." },
          { name: "Рисовая мука", amount: "2 ст. л." },
        ],
        steps: ["Смешать творог с яйцом и мукой", "Сформировать сырники", "Обжарить по 3 минуты"],
      }),
    ],
    prescriptions: [
      mockPrescription({
        id_: DEMO_PRESCRIPTION_ID,
        title: "Ангина",
        doctor: "Терапевт, районная поликлиника",
        issued_on: "2026-11-20",
        instructions: "Полоскать горло 4 раза в день\nБольше пить\nПовторный приём через неделю",
        images: [mockPhoto()],
      }),
    ],
  };
}

let week: MockSlot[] = [];
const products = new Map<string, MockProduct>();
const medicines = new Map<string, MockMedicine>();
const recipes = new Map<string, MockRecipe>();
const prescriptions = new Map<string, MockPrescription>();
/** Отметки о приёме по ключу «лекарство|день|время» */
const intakes = new Map<string, string>();

function fill<T extends { id_: string }>(store: Map<string, T>, items: ReadonlyArray<T>) {
  store.clear();
  items.forEach((item) => store.set(item.id_, structuredClone(item)));
}

/** Заменить данные раздела; пропущенное — демонстрационное */
export function resetCare(data: CareData = {}): void {
  const demo = demoData();
  week = structuredClone(data.week ?? demo.week);
  fill(products, data.products ?? demo.products);
  fill(medicines, data.medicines ?? demo.medicines);
  fill(recipes, data.recipes ?? demo.recipes);
  fill(prescriptions, data.prescriptions ?? demo.prescriptions);
  intakes.clear();
}

resetCare();

export function careRecipes(): MockRecipe[] {
  return [...recipes.values()];
}

export function carePrescriptions(): MockPrescription[] {
  return [...prescriptions.values()];
}

export function careMedicines(): MockMedicine[] {
  return [...medicines.values()];
}

export function careWeek(): MockSlot[] {
  return week;
}

/** День недели ISO: 1 — понедельник */
function isoWeekday(day: string): number {
  return ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

function normalTime(value: string): string {
  return `${value.slice(0, 5)}:00`;
}

/** Правило services/care/dosing.py */
function dueTimes(medicine: MockMedicine, day: string): string[] {
  const due =
    medicine.active &&
    (!medicine.starts_on || day >= medicine.starts_on) &&
    (!medicine.ends_on || day <= medicine.ends_on) &&
    (!medicine.weekdays.length || medicine.weekdays.includes(isoWeekday(day)));
  return due ? medicine.times.map(normalTime).sort() : [];
}

function doseState(medicine: MockMedicine, day: string, time: string) {
  const takenAt = intakes.get(`${medicine.id_}|${day}|${time}`) ?? null;
  return {
    medicine_id: medicine.id_,
    title: medicine.title,
    kind: medicine.kind,
    dose: medicine.dose,
    time,
    taken: takenAt !== null,
    taken_at: takenAt,
  };
}

function byTitle<T extends { title: string }>(items: Iterable<T>): T[] {
  return [...items].sort((a, b) => a.title.localeCompare(b.title, "ru"));
}

/** Свежие назначения первыми, как при сортировке issued_on по убыванию */
function byIssueDate(items: Iterable<MockPrescription>): MockPrescription[] {
  return [...items].sort((a, b) => b.issued_on.localeCompare(a.issued_on));
}

function photoOwner(imageId: unknown): MockPrescription | undefined {
  return carePrescriptions().find(({ images }) => images.some(({ id_ }) => id_ === imageId));
}

const url = (path: string) => apiUrl(`/care${path}`);
const notFound = (detail: string) => HttpResponse.json({ detail }, { status: 404 });

/** Маршруты списка, создания, чтения, изменения и удаления одной сущности */
function crudHandlers<T extends { id_: string; title: string; updated_at: string }>(
  path: string,
  store: Map<string, T>,
  create: (body: Partial<T> & { title: string }) => T,
  matches: (item: T, params: URLSearchParams) => boolean,
  missing: string,
  order: (items: Iterable<T>) => T[] = byTitle,
) {
  return [
    http.get(url(path), ({ request }) => {
      const params = new URL(request.url).searchParams;
      const items = order(store.values()).filter((item) => matches(item, params));
      return HttpResponse.json({ items, next_cursor: null });
    }),
    http.post(url(path), async ({ request }) => {
      const item = create((await request.json()) as Partial<T> & { title: string });
      store.set(item.id_, item);
      return HttpResponse.json({ id: item.id_ }, { status: 201 });
    }),
    http.post(url(`${path}/bulk-delete`), async ({ request }) => {
      const ids = (await request.json()) as string[];
      return HttpResponse.json({ deleted: ids.filter((id) => store.delete(id)).length });
    }),
    http.get(url(`${path}/:id`), ({ params }) => {
      const item = store.get(String(params.id));
      return item ? HttpResponse.json(item) : notFound(missing);
    }),
    http.patch(url(`${path}/:id`), async ({ params, request }) => {
      const item = store.get(String(params.id));
      if (!item) {
        return notFound(missing);
      }
      const changes = (await request.json()) as Partial<T>;
      store.set(item.id_, { ...item, ...changes, updated_at: new Date().toISOString() });
      return HttpResponse.json({ status: "ok" });
    }),
  ];
}

function textMatches(params: URLSearchParams, ...texts: ReadonlyArray<unknown>): boolean {
  const search = params.get("search")?.toLowerCase();
  return !search || JSON.stringify(texts).toLowerCase().includes(search);
}

/** Поддельный Care API; форматы ответов совпадают с services/care/main.py */
export const careHandlers = [
  http.get(url("/skin/schedule"), () => HttpResponse.json({ slots: week })),
  http.put(url("/skin/schedule/:weekday/:period"), async ({ params, request }) => {
    const weekday = Number(params.weekday);
    const period = String(params.period) as MockSlot["period"];
    const body = (await request.json()) as { steps: { title: string; accent?: boolean }[] };
    const slot: MockSlot = {
      weekday,
      period,
      steps: body.steps.map((step) => ({
        id_: crypto.randomUUID(),
        title: step.title.trim(),
        accent: step.accent ?? false,
      })),
    };
    week = week.map((other) =>
      other.weekday === weekday && other.period === period ? slot : other,
    );
    return HttpResponse.json(slot);
  }),
  http.get(url("/days/:day"), ({ params }) => {
    const day = String(params.day);
    const weekday = isoWeekday(day);
    const doses = byTitle(medicines.values())
      .flatMap((medicine) => dueTimes(medicine, day).map((time) => doseState(medicine, day, time)))
      .sort((a, b) => a.time.localeCompare(b.time));
    return HttpResponse.json({
      day,
      skin: week.filter((slot) => slot.weekday === weekday),
      doses,
    });
  }),
  http.put(url("/medicines/:id/intakes"), async ({ params, request }) => {
    const medicine = medicines.get(String(params.id));
    if (!medicine) {
      return notFound("Лекарство не найдено");
    }
    const body = (await request.json()) as { day: string; time: string; taken?: boolean };
    const time = normalTime(body.time);
    if (!dueTimes(medicine, body.day).includes(time)) {
      return HttpResponse.json({ detail: "В это время приём не запланирован" }, { status: 422 });
    }
    const key = `${medicine.id_}|${body.day}|${time}`;
    if (body.taken === false) {
      intakes.delete(key);
    } else if (!intakes.has(key)) {
      intakes.set(key, new Date().toISOString());
    }
    return HttpResponse.json(doseState(medicine, body.day, time));
  }),
  ...crudHandlers(
    "/skin/products",
    products,
    (body) => mockProduct(body),
    (item, params) => textMatches(params, item.title, item.purpose, item.notes),
    "Средство не найдено",
  ),
  ...crudHandlers(
    "/medicines",
    medicines,
    (body) => mockMedicine({ ...body, times: (body.times ?? []).map(normalTime) }),
    (item, params) => textMatches(params, item.title, item.dose, item.notes),
    "Лекарство не найдено",
  ),
  ...crudHandlers(
    "/recipes",
    recipes,
    (body) => mockRecipe(body),
    (item, params) => textMatches(params, item.title, item.description, item.ingredients),
    "Рецепт не найден",
  ),
  ...crudHandlers(
    "/prescriptions",
    prescriptions,
    (body) => mockPrescription(body),
    (item, params) => textMatches(params, item.title, item.doctor, item.instructions),
    "Назначение не найдено",
    byIssueDate,
  ),
  http.post(url("/prescriptions/:id/images"), ({ params }) => {
    const item = prescriptions.get(String(params.id));
    if (!item) {
      return notFound("Назначение не найдено");
    }
    const photo = mockPhoto();
    prescriptions.set(item.id_, { ...item, images: [...item.images, photo] });
    return HttpResponse.json({ id: photo.id_ }, { status: 201 });
  }),
  http.get(
    url("/prescription-images/:id/content"),
    ({ params }) =>
      new HttpResponse(placeholderSvg(String(params.id)), {
        headers: { "Content-Type": "image/svg+xml" },
      }),
  ),
  http.delete(url("/prescription-images/:id"), ({ params }) => {
    const owner = photoOwner(params.id);
    if (!owner) {
      return notFound("Фотография не найдена");
    }
    prescriptions.set(owner.id_, {
      ...owner,
      images: owner.images.filter(({ id_ }) => id_ !== params.id),
    });
    return HttpResponse.json({ status: "ok" });
  }),
];
