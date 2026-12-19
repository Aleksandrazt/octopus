import { lazy } from "react";

import { registerSlotFill } from "./slotRegistry";

/**
 * Встраивания между разделами: какой раздел что показывает в слотах других разделов.
 * Компоненты гостей грузятся лениво, отдельными чанками своих разделов. Последний аргумент —
 * сервис гостя: пока он отключён на стенде, слот гостя не показывает. Чтобы убрать
 * раздел, достаточно удалить его папку и его строки здесь, в sections.ts и routes.tsx
 */

// Личный музей: работа дня в календаре дневника
registerSlotFill(
  "diaryCalendarAside",
  lazy(async () => ({
    default: (await import("@/features/museum/ArtworkOfTheDay")).ArtworkOfTheDay,
  })),
  "museum",
);

// Ачивки: вкладка дневника
registerSlotFill(
  "diaryAchievements",
  lazy(async () => ({
    default: (await import("@/features/achievements/AchievementsPanel")).AchievementsPanel,
  })),
  "achievements",
);

// Публикации: изображения работы музея в картинки публикации
registerSlotFill(
  "museumWorkActions",
  lazy(async () => ({
    default: (await import("@/features/publications/ToPublication")).ToPublicationButton,
  })),
  "publications",
);

// Telegram: отправка плана дня и позиции трекера, состояние бота у журнала сервиса
registerSlotFill(
  "plannerDayActions",
  lazy(async () => ({
    default: (await import("@/features/telegram/extensions")).ShareDayButton,
  })),
  "telegram",
);
registerSlotFill(
  "trackerItemActions",
  lazy(async () => ({
    default: (await import("@/features/telegram/extensions")).ShareTrackerItemButton,
  })),
  "telegram",
);
registerSlotFill(
  "centerServiceLog",
  lazy(async () => ({
    default: (await import("@/features/telegram/extensions")).TelegramLogPanel,
  })),
  "telegram",
);

// Перенос данных: вкладка командного центра
registerSlotFill(
  "centerTransfer",
  lazy(async () => ({
    default: (await import("@/features/exporter/ExporterPanel")).ExporterPanel,
  })),
  "exporter",
);
