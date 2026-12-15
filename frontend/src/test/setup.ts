import "@testing-library/jest-dom/vitest";

import { cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { resetSecrets } from "@/mocks/credentials";
import { resetDiary } from "@/mocks/diary";
import { resetWishes } from "@/mocks/wishlist";

import { server } from "./server";

// Запрос без обработчика — ошибка теста, а не тихий поход в сеть
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));

afterEach(() => {
  cleanup();
  server.resetHandlers();
  resetSecrets();
  resetDiary();
  resetWishes();
  localStorage.clear();
});

afterAll(() => server.close());
