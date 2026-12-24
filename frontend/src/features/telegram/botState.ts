import type { BotStatus } from "./api";

/** Состояние бота: работает, настроен, но без связи, или не настроен */
export type BotState = "working" | "broken" | "unconfigured";

export function botState(status: BotStatus): BotState {
  if (!status.configured) {
    return "unconfigured";
  }
  return status.error === null ? "working" : "broken";
}
