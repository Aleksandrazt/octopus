import { z } from "zod";

import { gateway } from "@/api/gateway";
import type { HttpClient } from "@/api/http";

/**
 * Ачивка в формате ReadAchievement из services/achievements/schema/achievement.py.
 * У закрытой ачивки нет названия, условия и значка: она сюрприз
 */
const achievementSchema = z
  .object({
    id_: z.uuid(),
    source: z.string(),
    unlocked: z.boolean(),
    unlocked_on: z.iso.date().nullable(),
    title: z.string().nullable(),
    description: z.string().nullable(),
    icon: z.string().nullable(),
  })
  .transform(({ id_, unlocked_on, ...rest }) => ({ ...rest, id: id_, unlockedOn: unlocked_on }));

export type Achievement = z.output<typeof achievementSchema>;

const boardSchema = z.object({
  unlocked: z.number().int(),
  total: z.number().int(),
  items: z.array(achievementSchema),
});

export type AchievementBoard = z.output<typeof boardSchema>;

const syncSchema = z.object({
  unlocked: z.array(achievementSchema),
  unreachable: z.array(z.string()),
});

export type SyncResult = z.output<typeof syncSchema>;

/** Ачивки: страница и опрос разделов */
class AchievementsApi {
  constructor(private readonly client: HttpClient) {}

  board(signal?: AbortSignal): Promise<AchievementBoard> {
    return this.client.get("/achievements", boardSchema, { signal });
  }

  /** Опросить разделы сейчас: ответ — ачивки, полученные при этом опросе */
  sync(): Promise<SyncResult> {
    return this.client.post("/achievements/sync", syncSchema);
  }
}

export const achievementsApi = new AchievementsApi(gateway);
