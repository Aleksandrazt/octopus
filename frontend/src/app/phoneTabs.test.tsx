import { screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PHONE_QUERY } from "@/lib/useMediaQuery";
import { renderApp } from "@/test/renderApp";

/** Окно телефона: matchMedia отвечает «да» только на запрос узкой раскладки */
function stubPhone() {
  const listeners = new Set<() => void>();
  const list = {
    matches: true,
    addEventListener: (_: string, notify: () => void) => listeners.add(notify),
    removeEventListener: (_: string, notify: () => void) => listeners.delete(notify),
  };
  vi.stubGlobal("matchMedia", (query: string) =>
    query === PHONE_QUERY ? list : { ...list, matches: false },
  );
  return {
    widen: () => {
      list.matches = false;
      listeners.forEach((notify) => notify());
    },
  };
}

/** Нижняя строка вкладок: в ней лежит кнопка меню */
async function findTabBar(): Promise<HTMLElement> {
  const menu = await screen.findByRole("button", { name: "Открыть меню" });
  return menu.parentElement ?? menu;
}

describe("нижняя строка вкладок телефона", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("открывает ежедневный раздел и отмечает его вкладку", async () => {
    stubPhone();
    const { user, router } = renderApp("/");
    const bar = await findTabBar();
    expect(within(bar).getByRole("link", { name: "Главная" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.click(within(bar).getByRole("link", { name: "Трекер" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/tracker"));
    // Адрес меняется раньше, чем React перерисует ссылки
    await waitFor(() =>
      expect(within(bar).getByRole("link", { name: "Трекер" })).toHaveAttribute(
        "aria-current",
        "page",
      ),
    );
    expect(within(bar).getByRole("link", { name: "Главная" })).not.toHaveAttribute("aria-current");
  });

  it("убирает ссылки, когда окно стало широким: их заменяет боковая панель", async () => {
    const { widen } = stubPhone();
    renderApp("/");
    const bar = await findTabBar();
    expect(within(bar).getAllByRole("link")).toHaveLength(4);

    widen();

    await waitFor(() => expect(within(bar).queryAllByRole("link")).toHaveLength(0));
  });
});
