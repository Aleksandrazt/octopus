import { lazy } from "react";

import { registerImageSource } from "./imageSources";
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

// Трекер: новое из публикации в позицию, из которой она создана
registerSlotFill(
  "publicationSourceActions",
  lazy(async () => ({
    default: (await import("@/features/tracker/PublicationSync")).PublicationSyncButton,
  })),
  "tracker",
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

// Плашка бота видна и без сервиса telegram: тогда она говорит, что бота нет
registerSlotFill(
  "centerHeader",
  lazy(async () => ({ default: (await import("@/features/telegram/BotBadge")).BotBadge })),
);

// Перенос данных: вкладка командного центра
registerSlotFill(
  "centerTransfer",
  lazy(async () => ({
    default: (await import("@/features/exporter/ExporterPanel")).ExporterPanel,
  })),
  "exporter",
);

// Картинки разделов для фоторедактора и коллажа: модуль раздела грузится при первом выборе
registerImageSource({
  key: "diary",
  label: "Дневник",
  service: "diary",
  load: async (signal) => (await import("@/features/diary/sharedImages")).recentDiaryImages(signal),
});
registerImageSource({
  key: "museum",
  label: "Музей",
  service: "museum",
  load: async (signal) =>
    (await import("@/features/museum/sharedImages")).recentMuseumImages(signal),
});
registerImageSource({
  key: "tracker",
  label: "Трекер",
  service: "tracker",
  load: async (signal) =>
    (await import("@/features/tracker/sharedImages")).recentTrackerImages(signal),
});
registerImageSource({
  key: "publications",
  label: "Публикации",
  service: "publications",
  load: async (signal) =>
    (await import("@/features/publications/sharedImages")).recentPublicationImages(signal),
});
