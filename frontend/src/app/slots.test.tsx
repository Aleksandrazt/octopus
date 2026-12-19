import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { renderApp } from "@/test/renderApp";

import { Slot } from "./Slot";
import {
  hasSlotFills,
  registerSlotFill,
  resetSlotFills,
  restoreSlotFills,
  slotFills,
} from "./slotRegistry";

function DayLabel({ day }: { readonly day: string }) {
  return <p>План на {day}</p>;
}

function DayButton({ day }: { readonly day: string }) {
  return <button type="button">Отправить {day}</button>;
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

    render(<Slot name="plannerDayActions" props={{ day: "2026-12-18" }} />);

    expect(slotFills("plannerDayActions")).toEqual([DayLabel, DayButton]);
    expect(screen.getByText("План на 2026-12-18")).toBeVisible();
    expect(screen.getByRole("button", { name: "Отправить 2026-12-18" })).toBeVisible();
  });

  it("пустой слот ничего не показывает", () => {
    const { container } = render(<Slot name="trackerItemActions" props={{ itemId: "1" }} />);

    expect(hasSlotFills("trackerItemActions")).toBe(false);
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
      "museumWorkActions",
      "plannerDayActions",
      "trackerItemActions",
      "centerServiceLog",
      "centerTransfer",
    ] as const) {
      expect(hasSlotFills(name)).toBe(true);
    }
  });
});
