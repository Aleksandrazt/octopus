import "@testing-library/jest-dom/vitest";

import "./fileUpload";

import { cleanup, configure } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { resetAchievements } from "@/mocks/achievements";
import { resetSecrets } from "@/mocks/credentials";
import { resetCare } from "@/mocks/care";
import { resetDevelopment, resetDevelopmentWorkspace } from "@/mocks/development";
import { resetDiary } from "@/mocks/diary";
import { resetExporter } from "@/mocks/exporter";
import { resetMoodboards } from "@/mocks/moodboards";
import { resetMuseum } from "@/mocks/museum";
import { resetNotes } from "@/mocks/notes";
import { resetPlanner } from "@/mocks/planner";
import { resetPublications } from "@/mocks/publications";
import { resetRoadmap } from "@/mocks/roadmap";
import { resetTelegram } from "@/mocks/telegram";
import { resetTracker } from "@/mocks/tracker";
import { resetWishes } from "@/mocks/wishlist";

import { server } from "./server";

// Редактор публикаций (ProseMirror) меряет выделение, а jsdom не считает геометрию
const EMPTY_RECT = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
Range.prototype.getClientRects ??= () => Object.assign([], { item: () => null }) as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => ({ ...EMPTY_RECT, toJSON: () => EMPTY_RECT });

// Тесты файлов идут параллельно, и под нагрузкой (замер покрытия, тяжёлые компоненты
// с холстом) секунды по умолчанию на findBy и waitFor не хватает: ждём до пяти
configure({ asyncUtilTimeout: 5000 });

// Запрос без обработчика — ошибка теста, а не тихий поход в сеть
beforeAll(() => {
  // Демо-работы музея попали бы в «Работу дня» дневника: тесты других разделов их не ждут
  resetMuseum([]);
  server.listen({ onUnhandledFrame: "error" });
});

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetSecrets();
  resetDevelopment();
  resetDevelopmentWorkspace();
  resetDiary();
  resetWishes();
  resetTracker([]);
  resetPublications([]);
  resetPlanner([]);
  resetNotes([], []);
  resetMuseum([]);
  resetMoodboards([]);
  resetCare();
  resetRoadmap();
  resetTelegram();
  resetExporter();
  resetAchievements();
  localStorage.clear();
});

afterAll(() => server.close());
