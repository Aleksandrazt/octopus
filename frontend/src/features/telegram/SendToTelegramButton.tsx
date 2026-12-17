import { Send } from "lucide-react";

import { Button } from "@/components/ui/Button";

import { useSendToTelegram, useTelegramReady } from "./hooks";

interface SendToTelegramButtonProps {
  /** Что отправить; возвращает число получателей */
  readonly send: () => Promise<number>;
  readonly className?: string;
}

/** Кнопка «В Telegram»: видна, только когда бот настроен */
export function SendToTelegramButton({ send, className }: SendToTelegramButtonProps) {
  const ready = useTelegramReady();
  const mutation = useSendToTelegram(send);
  if (!ready) {
    return null;
  }
  return (
    <Button
      className={className}
      aria-label="Отправить в Telegram"
      title="Отправить в Telegram"
      disabled={mutation.isPending}
      onClick={() => mutation.mutate()}
    >
      <Send className="size-4" />
      <span className="hidden sm:inline">{mutation.isPending ? "Отправляю…" : "В Telegram"}</span>
    </Button>
  );
}
