import { Send } from "lucide-react";

import { ActionButton } from "@/components/ui";

import { useSendToTelegram, useTelegramReady } from "./hooks";

interface SendToTelegramButtonProps {
  /** Что отправить; возвращает число получателей */
  readonly send: () => Promise<number>;
  readonly className?: string;
}

/** Кнопка отправки в Telegram: видна, только когда бот настроен */
export function SendToTelegramButton({ send, className }: SendToTelegramButtonProps) {
  const ready = useTelegramReady();
  const mutation = useSendToTelegram(send);
  if (!ready) {
    return null;
  }
  return (
    <ActionButton
      className={className}
      icon={Send}
      label="Отправить в Telegram"
      text="В Telegram"
      pendingLabel="Отправляю"
      pending={mutation.isPending}
      onClick={() => mutation.mutate()}
    />
  );
}
