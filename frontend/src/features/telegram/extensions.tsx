import { browserTimeZone } from "@/lib/dates";

import { telegramApi } from "./api";
import { BotPanel } from "./BotPanel";
import { SendToTelegramButton } from "./SendToTelegramButton";

/** Имя сервиса бота в командном центре */
const TELEGRAM_SERVICE = "telegram";

/** «В Telegram» в шапке плана дня: план с кнопками отметки дел */
export function ShareDayButton({ day }: { readonly day: string }) {
  return <SendToTelegramButton send={() => telegramApi.shareDay(day, browserTimeZone())} />;
}

/** «В Telegram» в форме позиции трекера: карточка с кадрами и кнопками файлов */
export function ShareTrackerItemButton({ itemId }: { readonly itemId: string }) {
  return <SendToTelegramButton send={() => telegramApi.shareTrackerItem(itemId)} />;
}

/** Состояние бота и отправка сообщения над журналом сервиса telegram */
export function TelegramLogPanel({ service }: { readonly service: string }) {
  return service === TELEGRAM_SERVICE ? <BotPanel /> : null;
}
