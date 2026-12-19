import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/app/App";
import { applyChosenTheme, createThemeRegistry } from "@/theme";

import "./index.css";

/** В режиме mock запросы к /api перехватывает Service Worker MSW, бэкенд не нужен */
async function enableMocks(): Promise<void> {
  if (import.meta.env.MODE !== "mock") {
    return;
  }
  const { worker } = await import("@/mocks/browser");
  await worker.start({ onUnhandledFrame: "bypass" });
}

const root = document.getElementById("root");
if (!root) {
  throw new Error("Нет элемента #root в index.html");
}

// Тема — до ожидания моков и первой отрисовки, чтобы фон не мелькнул цветами по умолчанию
applyChosenTheme(createThemeRegistry(), document.documentElement);
await enableMocks();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
