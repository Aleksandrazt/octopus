import { PlugZap } from "lucide-react";

import { HttpError } from "@/api/http";

/** Код ответа Development, когда входящий вебхук Битрикс24 не задан или некорректен */
const BITRIX_NOT_CONFIGURED = "bitrix_not_configured";

export const BITRIX_SETUP_TITLE = "Битрикс24 не подключён";
export const BitrixSetupIcon = PlugZap;

/** Ошибка исправляется настройкой вебхука, а не повтором запроса */
export function isBitrixNotConfigured(error: unknown): boolean {
  return error instanceof HttpError && error.code === BITRIX_NOT_CONFIGURED;
}
