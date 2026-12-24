import type { BotStatus } from "./api";

/** Состояние бота: выключен на этом компьютере, работает, настроен, но без связи, или не настроен */
export type BotState = "off" | "working" | "broken" | "unconfigured";

export function botState(status: BotStatus): BotState {
  if (!status.enabled) {
    return "off";
  }
  if (!status.configured) {
    return "unconfigured";
  }
  return status.error === null ? "working" : "broken";
}
