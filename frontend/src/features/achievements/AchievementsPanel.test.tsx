import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GATEWAY_SERVICE } from "@/api/gateway";
import { SERVICES } from "@/api/services";
import { resetAchievements, secretAchievement, unlockedAchievement } from "@/mocks/achievements";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { achievementsWord } from "./words";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ачивки", () => {
  it("показывает полученные ачивки целиком, а закрытые только числом по разделам", async () => {
    renderApp("/diary/achievements");

    expect(await screen.findByRole("heading", { name: "Дорогой дневник" })).toBeInTheDocument();
    expect(screen.getByText("Описание: Дорогой дневник")).toBeInTheDocument();
    expect(screen.getByText(/Дневник · 1 декабря 2026/)).toBeInTheDocument();
    expect(screen.getByText("Открыто", { exact: false })).toHaveTextContent("1 из 3");
    const secrets = screen.getByRole("region", { name: "Секретные ачивки" });
    expect(within(secrets).getByText(/ещё 2 ачивки в секрете/)).toBeInTheDocument();
    expect(within(secrets).getByText("Трекер")).toBeInTheDocument();
  });

  it("при открытии опрашивает разделы и поздравляет с новой ачивкой", async () => {
    const success = vi.spyOn(toast, "success");
    resetAchievements(
      [secretAchievement("tracker")],
      [unlockedAchievement("tracker", "Киноман", "2026-12-19")],
      ["museum"],
    );
    renderApp("/diary/achievements");

    expect(await screen.findByRole("heading", { name: "Киноман" })).toBeInTheDocument();
    expect(success).toHaveBeenCalledWith("🏅 Новая ачивка: Киноман", {
      description: "Описание: Киноман",
    });
    expect(await screen.findByText(/Не ответили: Личный музей/)).toBeInTheDocument();
  });

  it("без ачивок объясняет, что они появятся сами", async () => {
    resetAchievements([]);
    renderApp("/diary/achievements");

    expect(await screen.findByText(/награды найдут вас сами/)).toBeInTheDocument();
  });

  it("вкладка есть в дневнике, только если сервис ачивок подключён", async () => {
    const { unmount } = renderApp("/diary/progress");
    expect(await screen.findByRole("link", { name: "Ачивки" })).toHaveAttribute(
      "href",
      "/diary/achievements",
    );
    unmount();

    const withoutAchievements = SERVICES.filter((name) => name !== "achievements");
    server.use(
      http.get(apiUrl("/check_all_services"), () =>
        HttpResponse.json(
          Object.fromEntries(
            [GATEWAY_SERVICE, ...withoutAchievements].map((name) => [name, { status: "ok" }]),
          ),
        ),
      ),
    );
    renderApp("/diary/progress");
    expect(await screen.findByRole("link", { name: "Прогресс" })).toBeInTheDocument();
    // Пока Gateway не ответил, сервис считается подключённым: вкладка пропадает после ответа
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Ачивки" })).not.toBeInTheDocument(),
    );
  });

  it("склоняет слово «ачивка» по числу", () => {
    expect([1, 2, 5, 11, 21, 22, 112].map(achievementsWord)).toEqual([
      "ачивка",
      "ачивки",
      "ачивок",
      "ачивок",
      "ачивка",
      "ачивки",
      "ачивок",
    ]);
  });
});
