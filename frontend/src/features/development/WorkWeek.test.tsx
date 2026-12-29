import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SERVICES } from "@/api/services";
import { developmentTaskDays, mockTask, resetDevelopment } from "@/mocks/development";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

/** Среда: неделя 14–20 декабря */
const NOW = new Date(2026, 11, 16, 12);
const at = (day: number) => new Date(2026, 11, day, 18).toISOString();
const LEAD = { id: 3, name: "Иван Петров" };
const THURSDAY = "Четверг, 17 декабря";
const FRIDAY = "Пятница, 18 декабря";

const section = (name: string) => screen.findByRole("region", { name });
const card = (name: string) => screen.findByRole("listitem", { name });

/** Перетаскивание с общим dataTransfer, как в браузере */
function dragTo(source: HTMLElement, target: HTMLElement) {
  const store = new Map<string, string>();
  const dataTransfer = {
    get types() {
      return [...store.keys()];
    },
    setData: (type: string, value: string) => store.set(type, value),
    getData: (type: string) => store.get(type) ?? "",
    effectAllowed: "none",
  };
  fireEvent.dragStart(source, { dataTransfer });
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
}

describe("рабочий план недели", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    localStorage.clear();
    resetDevelopment({
      tasks: [
        mockTask({ id: 1, title: "Просроченная", deadline: at(10) }),
        mockTask({ id: 2, title: "К пятнице", deadline: at(18), planned: true }),
        mockTask({ id: 3, title: "Разложенная без срока", planned: true }),
        mockTask({ id: 4, title: "Чужая без срока", responsible: LEAD }),
        mockTask({ id: 5, title: "На следующей", deadline: at(23) }),
      ],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    resetDevelopment();
  });

  it("переключает план дня на рабочую неделю и обратно", async () => {
    const { user, router } = renderApp("/planner/2026-12-16");

    await user.click(await screen.findByRole("radio", { name: "Рабочий" }));

    expect(within(await section("Просрочено")).getByText("Просроченная")).toBeVisible();
    // Задача со сроком сама стоит на его дне и в колонке плана не повторяется
    expect(within(await section(FRIDAY)).getByText("К пятнице")).toBeVisible();
    expect(screen.getAllByText("К пятнице")).toHaveLength(1);
    const link = within(await section("Сделаю на неделе")).getByRole("link");
    expect(link).toHaveAttribute("href", "/development/tasks/3");
    expect(screen.queryByRole("region", { name: /Суббота/ })).toBeNull();
    expect(router.state.location.search).toBe("?view=work");

    await user.click(screen.getByRole("radio", { name: "Личный" }));
    expect(await screen.findByRole("button", { name: "Следующий день" })).toBeVisible();
    expect(router.state.location.pathname).toBe("/planner/2026-12-16");
  });

  it("переносит задачу между днями и обратно перетаскиванием", async () => {
    renderApp("/planner?view=work");

    dragTo(await card("Просроченная"), await section(THURSDAY));
    await waitFor(() => expect(developmentTaskDays().get(1)).toBe("2026-12-17"));
    expect(within(await section(THURSDAY)).getByText("Просроченная")).toBeVisible();

    dragTo(await card("Просроченная"), await section(FRIDAY));
    await waitFor(() => expect(developmentTaskDays().get(1)).toBe("2026-12-18"));

    dragTo(await card("Просроченная"), await section("Без дня"));
    await waitFor(() => expect(developmentTaskDays().has(1)).toBe(false));
    expect(within(await section("Просрочено")).getByText("Просроченная")).toBeVisible();
  });

  it("переносит задачу списком «День» и возвращает её при сбое", async () => {
    const { user } = renderApp("/planner?view=work");
    const choose = async (day: string) =>
      user.selectOptions(
        within(await card("Разложенная без срока")).getByRole("combobox", { name: "День" }),
        day,
      );

    await choose("2026-12-17");
    await waitFor(() => expect(developmentTaskDays().get(3)).toBe("2026-12-17"));

    server.use(
      http.put(apiUrl("/task-days/:id"), () =>
        HttpResponse.json({ detail: "База занята" }, { status: 409 }),
      ),
    );
    await choose("2026-12-18");
    expect(await screen.findByText("База занята")).toBeVisible();
    await waitFor(async () =>
      expect(within(await section(THURSDAY)).getByText("Разложенная без срока")).toBeVisible(),
    );
  });

  it("держит неразложенные свёрнутыми, чужие показывает по кнопке", async () => {
    const { user } = renderApp("/planner?view=work");
    const backlog = await section("Не спланированы");
    expect(within(backlog).queryByRole("link")).toBeNull();
    await user.click(within(backlog).getByRole("button", { name: "Не спланированы" }));
    expect(within(backlog).getByText("На следующей")).toBeVisible();

    // По умолчанию видны только свои
    const onlyMine = screen.getByRole("button", { name: "Только где я исполнитель" });
    expect(onlyMine).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Чужая без срока")).toBeNull();

    await user.click(onlyMine);
    expect(screen.getByText("Чужая без срока")).toBeVisible();
    expect(within(backlog).getByText("Исполнитель: Иван Петров")).toBeVisible();
  });

  it("листает недели: будущую можно разложить, у прошлой видны только дни", async () => {
    const { user, router } = renderApp("/planner/2026-12-16?view=work");

    await user.click(await screen.findByRole("button", { name: "Следующая неделя" }));
    expect(router.state.location.pathname).toBe("/planner/2026-12-23");
    expect(within(await section("Среда, 23 декабря")).getByText("На следующей")).toBeVisible();
    dragTo(await card("Разложенная без срока"), await section("Понедельник, 21 декабря"));
    await waitFor(() => expect(developmentTaskDays().get(3)).toBe("2026-12-21"));

    // Отложенная на следующую неделю в этой больше не ждёт дня
    await user.click(screen.getByRole("button", { name: "Эта неделя" }));
    expect(await screen.findByText("К пятнице")).toBeVisible();
    expect(screen.queryByText("Разложенная без срока")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Предыдущая неделя" }));
    expect(within(await section("Четверг, 10 декабря")).getByText("Просроченная")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Не спланированы" })).toBeNull();
  });

  it("переносит несделанное на следующую неделю списком «День»", async () => {
    const { user } = renderApp("/planner?view=work");
    const picker = within(await card("Просроченная")).getByRole("combobox", { name: "День" });
    // Просроченная ждёт дня, а не стоит на дне срока
    expect(within(picker).getByRole("option", { name: "Без дня" })).toBeInTheDocument();
    expect(
      within(await card("К пятнице")).getByRole("option", { name: "По сроку" }),
    ).toBeInTheDocument();

    await user.selectOptions(picker, "2026-12-21");
    await waitFor(() => expect(developmentTaskDays().get(1)).toBe("2026-12-21"));
    expect(screen.queryByText("Просроченная")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Следующая неделя" }));
    const monday = await section("Понедельник, 21 декабря");
    expect(within(monday).getByText("Просроченная")).toBeVisible();
  });

  it("ставит задачу на пустой выходной и показывает колонку сегодняшнего", async () => {
    const { user, unmount } = renderApp("/planner?view=work");
    await user.selectOptions(
      within(await card("Разложенная без срока")).getByRole("combobox", { name: "День" }),
      "2026-12-20",
    );
    const sunday = await section("Воскресенье, 20 декабря");
    expect(within(sunday).getByText("Разложенная без срока")).toBeVisible();
    expect(screen.queryByRole("region", { name: /Суббота/ })).toBeNull();
    unmount();

    vi.setSystemTime(new Date(2026, 11, 19, 12));
    renderApp("/planner?view=work");
    expect(await screen.findByRole("heading", { name: /^сб, 19/ })).toBeVisible();
  });

  it.each([
    ["раскладка", "/task-days"],
    ["план", "/bitrix/plan"],
  ])("не прячет доску, если не перечиталась: %s", async (_name, path) => {
    const { user } = renderApp("/planner?view=work");
    const picker = within(await card("Просроченная")).getByRole("combobox", { name: "День" });
    server.use(
      http.get(apiUrl(path), () => HttpResponse.json({ detail: "Сбой чтения" }, { status: 400 })),
    );
    // Раскладка перечитывается после переноса, план — при возврате в окно
    await user.selectOptions(picker, "2026-12-17");
    vi.setSystemTime(new Date(NOW.getTime() + 10 * 60_000));
    act(() => void document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

    expect(await screen.findByText("Сбой чтения")).toBeVisible();
    expect(within(await section(THURSDAY)).getByText("Просроченная")).toBeVisible();

    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    await waitFor(() => expect(screen.queryByText("Сбой чтения")).toBeNull());
    expect(await card("Просроченная")).toBeVisible();
  });

  it("открывается вкладкой «План» в «Разработке» и листает недели", async () => {
    const { user, router } = renderApp("/development/tasks");
    await user.click(await screen.findByRole("link", { name: "План" }));
    // Раздел грузится отдельным файлом: адрес меняется только после его загрузки
    await waitFor(() => expect(router.state.location.pathname).toBe("/development/plan"));

    dragTo(await card("Просроченная"), await section(THURSDAY));
    await waitFor(() => expect(developmentTaskDays().get(1)).toBe("2026-12-17"));

    await user.click(screen.getByRole("button", { name: "Следующая неделя" }));
    expect(router.state.location.pathname).toBe("/development/plan/2026-12-23");
    expect(within(await section("Среда, 23 декабря")).getByText("На следующей")).toBeVisible();
  });

  it("объясняет, как подключить Битрикс24, и повторяет запрос после сбоя", async () => {
    const failing = (body: object, status: number) =>
      http.get(apiUrl("/bitrix/plan"), () => HttpResponse.json(body, { status }));
    server.use(failing({ detail: "Нет вебхука", code: "bitrix_not_configured" }, 503));
    const { unmount } = renderApp("/planner?view=work");
    expect(await screen.findByText("Битрикс24 не подключён", {}, { timeout: 8000 })).toBeVisible();
    unmount();

    server.use(failing({ detail: "Битрикс24 отклонил запрос" }, 400));
    const { user } = renderApp("/planner?view=work");
    expect(await screen.findByText("Битрикс24 отклонил запрос")).toBeVisible();
    server.resetHandlers();
    await user.click(screen.getByRole("button", { name: "Повторить" }));
    expect(await screen.findByText("Просроченная")).toBeVisible();
  }, 15_000);

  it("без сервиса разработки остаётся только личный план", async () => {
    server.use(
      http.get(apiUrl("/check_all_services"), () =>
        HttpResponse.json({
          gateway: { status: "ok" },
          ...Object.fromEntries(
            SERVICES.map((name) => [name, { status: name === "development" ? "disabled" : "ok" }]),
          ),
        }),
      ),
    );
    renderApp("/planner?view=work");

    // Кнопка гостя из Telegram: ответ о сервисах уже пришёл
    expect(await screen.findByRole("button", { name: /Telegram/ })).toBeVisible();
    expect(screen.queryByRole("radio", { name: "Рабочий" })).toBeNull();
    expect(screen.getByRole("button", { name: "Следующий день" })).toBeVisible();
  });
});
