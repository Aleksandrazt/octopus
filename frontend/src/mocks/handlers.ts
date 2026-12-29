import { achievementsHandlers } from "./achievements";
import { credentialsHandlers } from "./credentials";
import { developmentExtraHandlers, developmentHandlers } from "./development";
import { diaryHandlers } from "./diary";
import { exporterHandlers } from "./exporter";
import { gatewayHandlers } from "./gateway";
import { careHandlers } from "./care";
import { moodboardsHandlers } from "./moodboards";
import { museumHandlers } from "./museum";
import { notesHandlers } from "./notes";
import { plannerHandlers } from "./planner";
import { publicationsHandlers } from "./publications";
import { monitoringHandlers } from "./monitoring";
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
  ...monitoringHandlers,
  ...notesHandlers,
  ...museumHandlers,
  ...moodboardsHandlers,
  ...careHandlers,
  ...plannerHandlers,
  ...telegramHandlers,
  ...exporterHandlers,
  ...achievementsHandlers,
];
