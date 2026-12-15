import { credentialsHandlers } from "./credentials";
import { diaryHandlers } from "./diary";
import { gatewayHandlers } from "./gateway";
import { roadmapHandlers } from "./roadmap";
import { wishlistHandlers } from "./wishlist";

/** Все обработчики поддельного API: новый раздел добавляет сюда свой массив */
export const handlers = [
  ...gatewayHandlers,
  ...credentialsHandlers,
  ...diaryHandlers,
  ...wishlistHandlers,
  ...roadmapHandlers,
];
