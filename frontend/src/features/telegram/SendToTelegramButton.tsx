import { Send } from "lucide-react";

import { IconButton } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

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
    <IconButton
      variant="secondary"
      className={className}
      label="Отправить в Telegram"
      disabled={mutation.isPending}
      onClick={() => mutation.mutate()}
    >
      {mutation.isPending ? <Spinner label="Отправляю" /> : <Send className="size-4" />}
    </IconButton>
  );
}
