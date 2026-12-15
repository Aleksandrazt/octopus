import { http, HttpResponse } from "msw";

import { apiUrl } from "./url";

interface MockItem {
  text: string;
  done: boolean;
}

/** Раздел в формате PlanSection из services/roadmap/schema.py, счётчики считаются здесь */
function section(title: string, items: MockItem[]) {
  const done = items.filter((item) => item.done).length;
  const total = items.length;
  const progress = !total ? "notes" : done === total ? "done" : done ? "in_progress" : "planned";
  return { title, items, counts: counts(done, total), progress };
}

function counts(done: number, total: number) {
  return { done, total, percent: total ? Math.floor((done * 100) / total) : 0 };
}

const item = (text: string, done = false): MockItem => ({ text, done });

function part(title: string, sections: ReturnType<typeof section>[]) {
  const done = sections.reduce((sum, { counts: c }) => sum + c.done, 0);
  const total = sections.reduce((sum, { counts: c }) => sum + c.total, 0);
  return { title, sections, counts: counts(done, total) };
}

export function mockRoadmap() {
  const parts = [
    part("Что сделано", [
      section("Web UI: дневник", [item("Календарь месяца", true), item("Видео в записях", true)]),
      section("Web UI: покупки", [
        item("Сортировка по цене внутри валюты", true),
        item("Экспорт в `CSV`"),
      ]),
    ]),
    part("Планы развития", [
      section("Списки дел на день с ChatGPT", [item("Список дел"), item("План вместе с ChatGPT")]),
      section("Только текст", []),
    ]),
  ];
  const done = parts.reduce((sum, { counts: c }) => sum + c.done, 0);
  const total = parts.reduce((sum, { counts: c }) => sum + c.total, 0);
  return {
    title: "Этапы и прогресс «Дирижёра»",
    updated: "15 декабря 2026 года",
    modified_at: "2026-12-15T10:30:00Z",
    stages: [
      { title: "1. Минимальная инфраструктура", status: "Реализовано", result: "Gateway и CI" },
      { title: "6. Новые личные модули", status: "Запланировано", result: "Дела и книги" },
    ],
    parts,
    counts: counts(done, total),
  };
}

export const roadmapHandlers = [
  http.get(apiUrl("/roadmap"), () => HttpResponse.json(mockRoadmap())),
];
