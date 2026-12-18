import { z } from "zod";

import { gateway } from "./gateway";
import type { HttpClient } from "./http";

/**
 * Узкий контракт сервиса Planner для других разделов: дело в план дня и ключи кэша дня.
 * Раздел «План дня» строит на нём свой клиент; остальные разделы обращаются к плану
 * только отсюда и не зависят от его хуков и страниц
 */

/** Совпадают с PlanSource в services/planner/enums.py */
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

/** Ключи кэша TanStack Query, по которым раздел «План дня» читает день */
export const planKeys = {
  all: ["planner"] as const,
  day: (day: string) => [...planKeys.all, "day", day] as const,
};

/** Добавленное дело: created=false — такое напоминание в этот день уже было */
export const createdItemSchema = z.object({ id: z.uuid(), created: z.boolean().default(true) });
export type CreatedItem = z.output<typeof createdItemSchema>;

export const PLAN_ITEMS_PATH = "/planner/items";

/** Дело, которое другой раздел ставит в план: без времени, со ссылкой на источник */
interface PlanEntry {
  readonly day: string;
  readonly title: string;
  readonly notes: string | null;
  readonly source: Exclude<PlanSource, "routine" | "manual">;
  readonly sourceRef: string;
}

/** Клиент записи дел в план дня для других разделов */
class PlanInbox {
  constructor(private readonly client: HttpClient) {}

  add({ sourceRef, ...entry }: PlanEntry): Promise<CreatedItem> {
    return this.client.post(PLAN_ITEMS_PATH, createdItemSchema, {
      body: { ...entry, start_time: null, end_time: null, source_ref: sourceRef },
    });
  }
}

export const planInbox = new PlanInbox(gateway);
