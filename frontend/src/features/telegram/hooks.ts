import { useQuery } from "@tanstack/react-query";

import { useSectionMutation } from "@/api/mutations";

import { telegramApi, type BotStatus } from "./api";

const telegramKeys = {
  all: ["telegram"] as const,
  status: () => [...telegramKeys.all, "status"] as const,
};

/** Настройка бота меняется редко: состояние не перечитывается при каждом открытии окна */
const STATUS_STALE_MS = 5 * 60_000;
/** В командном центре состояние бота обновляется само, чтобы видеть связь с телефоном */
const LIVE_REFRESH_MS = 5_000;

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

/** Включить или выключить бота на этом компьютере */
export function useTurnBot() {
  return useSectionMutation((enabled: boolean) => telegramApi.turn(enabled), {
    invalidate: telegramKeys.status(),
    success: (enabled) =>
      enabled ? "Бот включён на этом компьютере" : "Бот выключен на этом компьютере",
    optimistic: {
      queryKey: telegramKeys.status(),
      update: (status: BotStatus | undefined, enabled) => status && { ...status, enabled },
    },
  });
}

/** Отправка в бота с итогом во всплывающем сообщении; журнал сразу показывает отправку */
export function useSendToTelegram(send: () => Promise<number>) {
  return useSectionMutation(() => send(), {
    invalidate: ["monitoring"],
    refreshOnError: true,
    success: "Отправлено в Telegram",
  });
}
