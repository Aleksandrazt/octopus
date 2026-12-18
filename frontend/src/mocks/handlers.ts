import { credentialsHandlers } from "./credentials";
import { developmentExtraHandlers, developmentHandlers } from "./development";
import { diaryHandlers } from "./diary";
import { exporterHandlers } from "./exporter";
import { gatewayHandlers } from "./gateway";
import { museumHandlers } from "./museum";
import { notesHandlers } from "./notes";
import { plannerHandlers } from "./planner";
import { publicationsHandlers } from "./publications";
import { roadmapHandlers } from "./roadmap";
import { telegramHandlers } from "./telegram";
import { trackerHandlers } from "./tracker";
import { wishlistHandlers } from "./wishlist";

/** Все обработчики поддельного API: новый раздел добавляет сюда свой массив */
export const handlers = [
  ...gatewayHandlers,
  // Раньше записей Credentials: иначе /credentials/:id перехватит /credentials/env-sets
  ...developmentExtraHandlers,
  ...credentialsHandlers,
  ...developmentHandlers,
  ...diaryHandlers,
  ...wishlistHandlers,
  ...trackerHandlers,
  ...publicationsHandlers,
  ...roadmapHandlers,
  ...notesHandlers,
  ...museumHandlers,
  ...plannerHandlers,
  ...telegramHandlers,
  ...exporterHandlers,
];
