import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RouteError } from "./RouteError";
import * as staleBuild from "./staleBuild";

const CHUNK_MESSAGE =
  "Failed to fetch dynamically imported module: http://127.0.0.1:3000/assets/PlannerPage-I6Nd_HHs.js";

/** Переход в раздел, загрузка которого падает с этой ошибкой */
async function openFailing(error: Error) {
  const router = createMemoryRouter([
    { path: "/", element: <p>Главная</p> },
    { path: "/planner", errorElement: <RouteError />, lazy: () => Promise.reject(error) },
  ]);
  render(<RouterProvider router={router} />);
  await router.navigate("/planner");
  return router;
}

describe("раздел не открылся", () => {
  const reload = vi.fn();

  beforeEach(() => {
    sessionStorage.clear();
    reload.mockReset();
    vi.stubGlobal("location", { ...window.location, reload });
    return () => vi.unstubAllGlobals();
  });

  it("после обновления стенда сам берёт новую сборку на адресе раздела", async () => {
    const router = await openFailing(new TypeError(CHUNK_MESSAGE));

    expect(await screen.findByRole("status", { name: "Загрузка раздела" })).toBeVisible();
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(router.state.location.pathname).toBe("/planner");
  });

  it("не зацикливает перезагрузку, если чанка нет и в новой сборке", async () => {
    staleBuild.reloadBuild();
    reload.mockReset();
    await openFailing(new TypeError(CHUNK_MESSAGE));

    expect(await screen.findByText("Раздел не открылся")).toBeVisible();
    expect(reload).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Обновить страницу" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("ошибку в коде раздела показывает без перезагрузки", async () => {
    await openFailing(new Error("Сбой раздела"));

    expect(await screen.findByText("Сбой раздела")).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
  });
});
