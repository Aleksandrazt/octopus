import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { telegramApi } from "./api";

export const telegramKeys = {
  all: ["telegram"] as const,
  status: () => [...telegramKeys.all, "status"] as const,
  journal: () => [...telegramKeys.all, "journal"] as const,
};

/** Настройка бота меняется редко: состояние не перечитывается при каждом открытии окна */
const STATUS_STALE_MS = 5 * 60_000;
/** На странице бота состояние и журнал обновляются сами, чтобы видеть нажатия с телефона */
const LIVE_REFRESH_MS = 5_000;
const JOURNAL_LIMIT = 100;

function useBotStatus(live: boolean) {
  return useQuery({
    queryKey: telegramKeys.status(),
    queryFn: ({ signal }) => telegramApi.status(signal),
    staleTime: live ? 0 : STATUS_STALE_MS,
    refetchInterval: live ? LIVE_REFRESH_MS : false,
    retry: false,
  });
}

/**
 * Настроен ли бот; пока ответа нет или сервис недоступен, кнопки отправки не показываются
 */
export function useTelegramReady(): boolean {
  return useBotStatus(false).data?.configured ?? false;
}

/** Состояние бота для раздела «Telegram», обновляется само */
export function useLiveBotStatus() {
  return useBotStatus(true);
}

/** Журнал работы бота, обновляется сам */
export function useJournal() {
  return useQuery({
    queryKey: telegramKeys.journal(),
    queryFn: ({ signal }) => telegramApi.journal(JOURNAL_LIMIT, signal),
    refetchInterval: LIVE_REFRESH_MS,
  });
}

/** Отправка в бота с итогом во всплывающем сообщении; журнал сразу показывает отправку */
export function useSendToTelegram(send: () => Promise<number>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: send,
    onSuccess: () => toast.success("Отправлено в Telegram"),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => queryClient.invalidateQueries({ queryKey: telegramKeys.journal() }),
  });
}
