import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

/** Дело в формате ReadPlanItem из services/planner/schema/plan.py */
export interface MockPlanItem {
  id_: string;
  day: string;
  title: string;
  notes: string | null;
  start_time: string | null;
  end_time: string | null;
  done: boolean;
  position: number;
  source:
    "manual" | "tracker" | "publication" | "routine" | "diary" | "roadmap" | "notes" | "recipe";
  source_ref: string | null;
  routine_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Регулярное дело в формате ReadRoutine */
export interface MockRoutine {
  id_: string;
  title: string;
  notes: string | null;
  start_time: string | null;
  end_time: string | null;
  frequency: "daily" | "weekly" | "monthly";
  every: number;
  weekdays: number[];
  start_date: string;
  end_date: string | null;
  created_at: string;
  updated_at: string;
}

/** Своя заготовка в формате ReadTemplate */
export interface MockTemplate {
  id_: string;
  title: string;
  notes: string | null;
  start_time: string | null;
  end_time: string | null;
}

export function mockTemplate(
  fields: Partial<MockTemplate> & Pick<MockTemplate, "title">,
): MockTemplate {
  return { id_: crypto.randomUUID(), notes: null, start_time: null, end_time: null, ...fields };
}

/** Событие календаря в формате ReadCalendarEvent */
export interface MockEvent {
  uid: string;
  title: string;
  calendar: string | null;
  location: string | null;
  all_day: boolean;
  start: string | null;
  end: string | null;
}

export interface MockCalendar {
  connected: boolean;
  error: string | null;
  events: MockEvent[];
  synced_at?: string | null;
}

/** Время, которое мок ставит при ручной синхронизации календаря */
export const MOCK_SYNCED_AT = "2026-12-16T12:30:00+00:00";

const STAMP = "2026-12-16T08:00:00+00:00";
const DEMO_DAY = new Date().toISOString().slice(0, 10);

export function mockPlanItem(
  fields: Partial<MockPlanItem> & Pick<MockPlanItem, "title" | "day">,
): MockPlanItem {
  return {
    id_: crypto.randomUUID(),
    notes: null,
    start_time: null,
    end_time: null,
    done: false,
    position: 0,
    source: "manual",
    source_ref: null,
    routine_id: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

export function mockRoutine(
  fields: Partial<MockRoutine> & Pick<MockRoutine, "title" | "frequency">,
): MockRoutine {
  return {
    id_: crypto.randomUUID(),
    notes: null,
    start_time: null,
    end_time: null,
    every: 1,
    weekdays: [],
    start_date: DEMO_DAY,
    end_date: null,
    created_at: STAMP,
    updated_at: STAMP,
    ...fields,
  };
}

const SUGGESTIONS = {
  groups: [
    {
      key: "reading",
      title: "Читаю",
      items: [
        { title: "Почитать «Дюна»", hint: "стр. 120 из 600", source: "tracker", source_ref: "b1" },
      ],
    },
    {
      key: "watching",
      title: "Смотрю",
      items: [{ title: "Посмотреть «Тьма»", hint: "серия 4", source: "tracker", source_ref: "s1" }],
    },
    {
      key: "publications_in_progress",
      title: "Публикации в работе",
      items: [
        { title: "Доработать «Итоги года»", hint: null, source: "publication", source_ref: "p1" },
      ],
    },
    {
      key: "roadmap_in_progress",
      title: "Планы в работе",
      items: [
        {
          title: "Связать планы проекта с планом дня",
          hint: "Планы развития · высокий приоритет",
          source: "roadmap",
          source_ref: "r1",
        },
      ],
    },
    {
      key: "recipes",
      title: "Рецепты",
      items: [
        {
          title: "Приготовить «Сырники»",
          hint: "25 мин",
          source: "recipe",
          source_ref: "0c0c0000-0000-4000-8000-000000000001",
        },
      ],
    },
  ],
  failures: [],
};

function demoItems(): MockPlanItem[] {
  return [
    mockPlanItem({
      day: DEMO_DAY,
      title: "Тренировка",
      start_time: "19:00:00",
      end_time: "20:30:00",
    }),
    mockPlanItem({ day: DEMO_DAY, title: "Разобрать почту", position: 1 }),
  ];
}

const state = {
  items: [] as MockPlanItem[],
  routines: [] as MockRoutine[],
  templates: [] as MockTemplate[],
  calendar: { connected: false, error: null, events: [] } as MockCalendar,
};

export function resetPlanner(
  items: ReadonlyArray<MockPlanItem> = demoItems(),
  routines: ReadonlyArray<MockRoutine> = [],
  calendar: MockCalendar = { connected: false, error: null, events: [] },
  templates: ReadonlyArray<MockTemplate> = [],
): void {
  state.templates = templates.map((template) => ({ ...template }));
  state.items = items.map((item) => ({ ...item }));
  state.routines = routines.map((routine) => ({ ...routine }));
  state.calendar = calendar;
}

export function plannerItems(): MockPlanItem[] {
  return state.items;
}

export function plannerRoutines(): MockRoutine[] {
  return state.routines;
}

export function plannerTemplates(): MockTemplate[] {
  return state.templates;
}

resetPlanner();

const url = (path: string) => apiUrl(`/planner${path}`);
const OK = { status: "ok" };

function byTime(left: MockPlanItem, right: MockPlanItem): number {
  const leftTime = left.start_time ?? "99";
  const rightTime = right.start_time ?? "99";
  return leftTime.localeCompare(rightTime) || left.position - right.position;
}

function nextPosition(day: string): number {
  const positions = state.items.filter((item) => item.day === day).map((item) => item.position);
  return positions.length === 0 ? 0 : Math.max(...positions) + 1;
}

export const plannerHandlers = [
  http.get(url("/days/:day"), ({ params }) => {
    const day = String(params.day);
    return HttpResponse.json({
      day,
      items: state.items.filter((item) => item.day === day).sort(byTime),
      calendar: { synced_at: null, ...state.calendar },
    });
  }),
  http.post(url("/days/:day/calendar-sync"), () => {
    state.calendar = { ...state.calendar, error: null, synced_at: MOCK_SYNCED_AT };
    return HttpResponse.json(state.calendar);
  }),
  http.get(url("/suggestions"), () => HttpResponse.json(SUGGESTIONS)),
  http.post(url("/items"), async ({ request }) => {
    const body = (await request.json()) as Partial<MockPlanItem> & { day: string; title: string };
    // Как в Planner: напоминание дневника с той же ссылкой в день ставится один раз
    const same = state.items.find(
      (item) =>
        body.source === "diary" &&
        item.source === body.source &&
        item.day === body.day &&
        item.source_ref === body.source_ref,
    );
    if (same) {
      return HttpResponse.json({ id: same.id_, created: false }, { status: 201 });
    }
    const item = mockPlanItem({ ...body, position: nextPosition(body.day) });
    state.items.push(item);
    return HttpResponse.json({ id: item.id_, created: true }, { status: 201 });
  }),
  http.patch(url("/items/:id"), async ({ params, request }) => {
    const item = state.items.find((candidate) => candidate.id_ === params.id);
    if (!item) {
      return HttpResponse.json({ detail: "Дело не найдено" }, { status: 404 });
    }
    Object.assign(item, await request.json());
    return HttpResponse.json(OK);
  }),
  http.delete(url("/items/:id"), ({ params }) => {
    state.items = state.items.filter((item) => item.id_ !== params.id);
    return HttpResponse.json(OK);
  }),
  http.get(url("/routines"), () => HttpResponse.json(state.routines)),
  http.post(url("/routines"), async ({ request }) => {
    const body = (await request.json()) as Partial<MockRoutine> &
      Pick<MockRoutine, "title" | "frequency">;
    const routine = mockRoutine(body);
    state.routines.push(routine);
    return HttpResponse.json({ id: routine.id_ }, { status: 201 });
  }),
  http.patch(url("/routines/:id"), async ({ params, request }) => {
    const changes = (await request.json()) as Partial<MockRoutine>;
    const routine = state.routines.find((candidate) => candidate.id_ === params.id);
    if (!routine) {
      return HttpResponse.json({ detail: "Регулярное дело не найдено" }, { status: 404 });
    }
    Object.assign(routine, changes);
    return HttpResponse.json(OK);
  }),
  http.delete(url("/routines/:id"), ({ params }) => {
    state.routines = state.routines.filter((routine) => routine.id_ !== params.id);
    return HttpResponse.json(OK);
  }),
  http.get(url("/templates"), () => HttpResponse.json(state.templates)),
  http.post(url("/templates"), async ({ request }) => {
    const template = mockTemplate((await request.json()) as MockTemplate);
    state.templates.push(template);
    return HttpResponse.json({ id: template.id_ }, { status: 201 });
  }),
  http.delete(url("/templates/:id"), ({ params }) => {
    state.templates = state.templates.filter((template) => template.id_ !== params.id);
    return HttpResponse.json(OK);
  }),
];
