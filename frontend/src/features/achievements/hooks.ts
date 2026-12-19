import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "sonner";

import { several, useSectionMutation } from "@/api/mutations";

import { achievementsApi, type SyncResult } from "./api";

export const achievementKeys = {
  board: ["achievements", "board"] as const,
};

/**
 * Все данные дневника: ключи его запросов начинаются с "diary". Ачивка пишет запись в
 * дневник, а раздел дневника не импортируется, поэтому ключ задан здесь
 */
const DIARY_QUERIES = ["diary"] as const;

export function useAchievementBoard() {
  return useQuery({
    queryKey: achievementKeys.board,
    queryFn: ({ signal }) => achievementsApi.board(signal),
  });
}

/** Поздравить с каждой ачивкой, полученной при опросе */
function congratulate({ unlocked }: SyncResult): void {
  for (const achievement of unlocked) {
    toast.success(`${achievement.icon ?? "🏆"} Новая ачивка: ${achievement.title ?? ""}`, {
      description: achievement.description ?? undefined,
    });
  }
}

/**
 * Опрос разделов при открытии страницы: новые ачивки появляются сразу, а не ждут фонового
 * опроса. Ачивка пишет запись в дневник, поэтому перечитываются и данные дневника
 */
export function useSyncOnOpen() {
  const sync = useSectionMutation(() => achievementsApi.sync(), {
    invalidate: (_, result) =>
      result?.unlocked.length
        ? several(achievementKeys.board, DIARY_QUERIES)
        : achievementKeys.board,
    onSuccess: congratulate,
    // Без опроса страница всё равно покажет сохранённые ачивки
    silent: true,
  });
  const { mutate } = sync;
  useEffect(() => mutate(), [mutate]);
  return sync;
}
