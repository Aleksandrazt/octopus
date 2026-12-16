import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { resetSecrets } from "@/mocks/credentials";
import { resetDiary } from "@/mocks/diary";
import { resetPlanner } from "@/mocks/planner";
import { resetPublications } from "@/mocks/publications";
import { resetTracker } from "@/mocks/tracker";
import { resetWishes } from "@/mocks/wishlist";

import { server } from "./server";

// Редактор публикаций (ProseMirror) меряет выделение, а jsdom не считает геометрию
const EMPTY_RECT = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
Range.prototype.getClientRects ??= () => Object.assign([], { item: () => null }) as DOMRectList;
Range.prototype.getBoundingClientRect ??= () => ({ ...EMPTY_RECT, toJSON: () => EMPTY_RECT });

// Запрос без обработчика — ошибка теста, а не тихий поход в сеть
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetSecrets();
  resetDiary();
  resetWishes();
  resetTracker([]);
  resetPublications([]);
  resetPlanner([]);
  localStorage.clear();
});

afterAll(() => server.close());
