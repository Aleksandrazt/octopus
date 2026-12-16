import { credentialsHandlers } from "./credentials";
import { diaryHandlers } from "./diary";
import { gatewayHandlers } from "./gateway";
import { plannerHandlers } from "./planner";
import { publicationsHandlers } from "./publications";
import { roadmapHandlers } from "./roadmap";
import { trackerHandlers } from "./tracker";
import { wishlistHandlers } from "./wishlist";

/** Все обработчики поддельного API: новый раздел добавляет сюда свой массив */
export const handlers = [
  ...gatewayHandlers,
  ...credentialsHandlers,
  ...diaryHandlers,
  ...wishlistHandlers,
  ...trackerHandlers,
  ...publicationsHandlers,
  ...roadmapHandlers,
  ...plannerHandlers,
];
