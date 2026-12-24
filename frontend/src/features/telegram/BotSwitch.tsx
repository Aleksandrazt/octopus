import { Switch } from "@/components/ui";

import type { BotStatus } from "./api";
import { useTurnBot } from "./hooks";

interface BotSwitchProps {
  readonly status: BotStatus;
  readonly compact?: boolean;
}

/** Выключатель бота на этом компьютере: Telegram отдаёт сообщения только одному */
export function BotSwitch({ status, compact }: BotSwitchProps) {
  const turn = useTurnBot();
  return (
    <Switch
      compact={compact}
      label="Бот на этом компьютере"
      hint="Если «Осьминог» стоит на нескольких компьютерах, включи бота только на одном. Выключенный бот не отвечает на сообщения, но отправка из приложения работает."
      checked={status.enabled}
      disabled={turn.isPending}
      onChange={(enabled) => turn.mutate(enabled)}
    />
  );
}
