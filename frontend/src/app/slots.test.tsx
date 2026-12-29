import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { renderApp } from "@/test/renderApp";

import { Slot } from "./Slot";
import { registerSlotFill, resetSlotFills, restoreSlotFills, slotFills } from "./slotRegistry";

function DayLabel({ day }: { readonly day: string }) {
  return <p>План на {day}</p>;
}

function DayButton({ day }: { readonly day: string }) {
  return <button type="button">Отправить {day}</button>;
}

/** Слот спрашивает у Gateway, какие сервисы подключены, поэтому ему нужен клиент запросов */
function withQueries(children: ReactNode) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe("реестр слотов", () => {
  let saved: ReturnType<typeof resetSlotFills>;

  beforeEach(() => {
    saved = resetSlotFills();
  });

  afterEach(() => restoreSlotFills(saved));

  it("показывает компоненты гостей по порядку и передаёт им данные хозяина", () => {
    registerSlotFill("plannerDayActions", DayLabel);
    registerSlotFill("plannerDayActions", DayButton);
    // Повторная регистрация того же компонента не дублирует его
    registerSlotFill("plannerDayActions", DayLabel);

    render(withQueries(<Slot name="plannerDayActions" props={{ day: "2026-12-18" }} />));

    expect(slotFills("plannerDayActions")).toEqual([DayLabel, DayButton]);
    expect(screen.getByText("План на 2026-12-18")).toBeVisible();
    expect(screen.getByRole("button", { name: "Отправить 2026-12-18" })).toBeVisible();
  });

  it("не показывает гостя, чей сервис отключён на стенде", () => {
    registerSlotFill("plannerDayActions", DayLabel);
    registerSlotFill("plannerDayActions", DayButton, "telegram");

    const connected = (service: string) => service !== "telegram";

    expect(slotFills("plannerDayActions", connected)).toEqual([DayLabel]);
    expect(slotFills("plannerDayActions")).toEqual([DayLabel, DayButton]);
  });

  it("пустой слот ничего не показывает", () => {
    const { container } = render(
      withQueries(<Slot name="trackerItemActions" props={{ itemId: "1" }} />),
    );

    expect(slotFills("trackerItemActions")).toEqual([]);
    expect(container).toBeEmptyDOMElement();
  });

  it("командный центр без раздела переноса прячет его вкладку", async () => {
    renderApp("/center/logs");

    const tabs = await screen.findByRole("navigation", { name: "Вкладки командного центра" });
    expect(tabs).toHaveTextContent("Логи");
    expect(tabs).not.toHaveTextContent("Перенос данных");
  });

  it("адрес убранной вкладки ведёт к планам", async () => {
    const { router } = renderApp("/center/transfer");

    await screen.findByRole("navigation", { name: "Вкладки командного центра" });
    expect(router.state.location.pathname).toBe("/center/plans");
  });
});

describe("встраивания разделов", () => {
  it("регистрируются вместе с маршрутами приложения", () => {
    for (const name of [
      "diaryCalendarAside",
      "diaryAchievements",
      "diaryMoodboards",
      "museumWorkActions",
      "diaryTaggedPhotosActions",
      "trackerItemLinks",
      "trackerItemGallery",
      "moodboardTrackerLink",
      "moodboardTrackerPicker",
      "plannerDayActions",
      "plannerWorkWeek",
      "trackerItemActions",
      "centerServiceLog",
      "centerTransfer",
    ] as const) {
      expect(slotFills(name)).not.toEqual([]);
    }
  });
});
