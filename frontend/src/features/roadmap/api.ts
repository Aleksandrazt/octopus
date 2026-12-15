import { z } from "zod";

import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/** Совпадает с Progress в services/roadmap/schema.py */
export const PROGRESS_STATES = ["done", "in_progress", "planned", "notes"] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];

const countsSchema = z.object({
  done: z.number().int(),
  total: z.number().int(),
  percent: z.number().int(),
});

const sectionSchema = z.object({
  title: z.string(),
  items: z.array(z.object({ text: z.string(), done: z.boolean() })),
  counts: countsSchema,
  progress: z.enum(PROGRESS_STATES),
});

const roadmapSchema = z
  .object({
    title: z.string(),
    updated: z.string().nullable(),
    modified_at: z.iso.datetime({ offset: true }),
    stages: z.array(z.object({ title: z.string(), status: z.string(), result: z.string() })),
    parts: z.array(
      z.object({ title: z.string(), sections: z.array(sectionSchema), counts: countsSchema }),
    ),
    counts: countsSchema,
  })
  .transform(({ modified_at, ...rest }) => ({ ...rest, modifiedAt: new Date(modified_at) }));

export type Roadmap = z.output<typeof roadmapSchema>;
export type PlanSection = z.output<typeof sectionSchema>;
export type Counts = z.output<typeof countsSchema>;

/** Планы проекта из docs/progress.md через Gateway */
export class RoadmapApi {
  constructor(private readonly client: HttpClient) {}

  read(signal?: AbortSignal): Promise<Roadmap> {
    return this.client.get("/roadmap", roadmapSchema, { signal });
  }
}

export const roadmapApi = new RoadmapApi(gateway);
