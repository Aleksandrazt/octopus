import { credentialsHandlers } from "./credentials";
import { gatewayHandlers } from "./gateway";

/** Все обработчики поддельного API: новый раздел добавляет сюда свой массив */
export const handlers = [...gatewayHandlers, ...credentialsHandlers];
