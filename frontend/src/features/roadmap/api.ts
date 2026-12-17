import { z } from "zod";

import { createdRecordSchema, operationStatusSchema } from "@/api/common";
import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадает с Progress в services/roadmap/schema.py */
export const PROGRESS_STATES = ["done", "in_progress", "planned", "notes"] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];

/** Совпадает с ItemStatus в services/roadmap/enums.py */
export const ITEM_STATUSES = ["planned", "in_progress", "done", "cancelled"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];

/** Совпадает с ItemPriority в services/roadmap/enums.py */
export const ITEM_PRIORITIES = ["high", "medium", "low"] as const;
export type ItemPriority = (typeof ITEM_PRIORITIES)[number];

const countsSchema = z.object({
  done: z.number().int(),
  total: z.number().int(),
  percent: z.number().int(),
});

const itemSchema = z.object({
  id_: z.uuid(),
  text: z.string(),
  status: z.enum(ITEM_STATUSES),
  priority: z.enum(ITEM_PRIORITIES).nullable(),
  done: z.boolean(),
});

const sectionSchema = z.object({
  id_: z.uuid(),
  title: z.string(),
  items: z.array(itemSchema),
  counts: countsSchema,
  progress: z.enum(PROGRESS_STATES),
});

const partSchema = z.object({
  id_: z.uuid(),
  title: z.string(),
  sections: z.array(sectionSchema),
  counts: countsSchema,
});

const roadmapSchema = z
  .object({
    modified_at: z.iso.datetime({ offset: true }).nullable(),
    stages: z.array(z.object({ title: z.string(), status: z.string(), result: z.string() })),
    parts: z.array(partSchema),
    counts: countsSchema,
  })
  .transform(({ modified_at, ...rest }) => ({
    ...rest,
    modifiedAt: modified_at ? new Date(modified_at) : null,
  }));

const importResultSchema = z.object({
  imported: z.boolean(),
  parts: z.number().int(),
  sections: z.number().int(),
  items: z.number().int(),
});

const exportSchema = z.object({ markdown: z.string() }).transform(({ markdown }) => markdown);

export type Roadmap = z.output<typeof roadmapSchema>;
export type PlanPart = z.output<typeof partSchema>;
export type PlanSection = z.output<typeof sectionSchema>;
export type PlanItem = z.output<typeof itemSchema>;
export type Counts = z.output<typeof countsSchema>;
export type ImportResult = z.output<typeof importResultSchema>;

/** Новое место среди соседей; число больше их количества ставит запись в конец */
interface Placement {
  readonly position?: number;
}

export interface PartChanges extends Placement {
  readonly title?: string;
}

export interface SectionChanges extends Placement {
  readonly title?: string;
  readonly part_id?: string;
}

export interface NewItem {
  readonly section_id: string;
  readonly text: string;
  readonly status?: ItemStatus;
  readonly priority?: ItemPriority | null;
}

export interface ItemChanges extends Placement {
  readonly text?: string;
  readonly status?: ItemStatus;
  readonly priority?: ItemPriority | null;
  readonly section_id?: string;
}

/** Коллекции, у которых одинаковые маршруты создания, изменения и удаления */
export type Collection = "parts" | "sections" | "items";

/** Планы проекта через Gateway */
export class RoadmapApi {
  constructor(private readonly client: HttpClient) {}

  read(signal?: AbortSignal): Promise<Roadmap> {
    return this.client.get("/roadmap", roadmapSchema, { signal });
  }

  importDocument(): Promise<ImportResult> {
    return this.client.post("/roadmap/import", importResultSchema);
  }

  exportMarkdown(): Promise<string> {
    return this.client.get("/roadmap/export", exportSchema);
  }

  create(collection: Collection, body: object): Promise<string> {
    return this.client.post(`/roadmap/${collection}`, createdRecordSchema, { body });
  }

  update(collection: Collection, id: string, body: object): Promise<void> {
    return this.client.patch(`/roadmap/${collection}/${id}`, operationStatusSchema, { body });
  }

  remove(collection: Collection, id: string): Promise<void> {
    return this.client.delete(`/roadmap/${collection}/${id}`, operationStatusSchema);
  }
}

export const roadmapApi = new RoadmapApi(gateway);
