import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { mockRoadmap } from "@/mocks/roadmap";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import type { Task } from "./api";
import { applyChange } from "./tasks";

const tasksOf = (area: string, kind = "plan") =>
  mockRoadmap()
    .tasks.filter((task) => task.area === area && task.kind === kind)
    .map((task) => task.text);

function branch(title: string) {
  return screen.getByRole("button", { name: new RegExp(title) });
}

describe("командный центр", () => {
  beforeEach(() => {
    localStorage.clear();
    // Уведомления sonner ловят указатель при нажатии, а в jsdom этого метода нет
    Element.prototype.setPointerCapture ??= () => undefined;
  });

  it("показывает план деревом: сервисы свёрнуты, сделанное скрыто, прогресс общий", async () => {
    const { user } = renderApp("/center");
    const progress = await screen.findByRole("region", { name: "Прогресс" });
    expect(progress).toHaveTextContent("Сделано 2 из 4 · 50%");
    expect(screen.queryByText("Перенос между папками перетаскиванием")).not.toBeInTheDocument();

    await user.click(branch("Заметки"));
    const notes = screen.getByRole("list", { name: "Заметки" });
    expect(
      within(notes)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Перенос между папками перетаскиванием", "Экспорт в `Markdown`"]);
    await user.click(screen.getByRole("button", { name: "Показать сделанное" }));
    expect(within(notes).getByText("Поиск по тегам")).toBeVisible();
  });

  it("отмечает сделанное, поднимает наверх и переносит в другой сервис", async () => {
    const { user } = renderApp("/center/plans");
    await user.click(await screen.findByRole("button", { name: /Заметки/ }));
    const row = screen.getByRole("listitem", { name: "Экспорт в `Markdown`" });

    await user.click(within(row).getByRole("button", { name: "Наверх" }));
    await waitFor(() =>
      expect(tasksOf("notes")).toEqual([
        "Экспорт в `Markdown`",
        "Перенос между папками перетаскиванием",
        "Поиск по тегам",
      ]),
    );

    await user.selectOptions(
      within(screen.getByRole("listitem", { name: "Экспорт в `Markdown`" })).getByRole("combobox", {
        name: "Перенести в сервис",
      }),
      "publications",
    );
    await waitFor(() => expect(tasksOf("publications")).toEqual(["Экспорт в `Markdown`"]));

    const first = screen.getByRole("listitem", { name: "Перенос между папками перетаскиванием" });
    await user.click(within(first).getByRole("checkbox", { name: "Отметить сделанным" }));
    await waitFor(() =>
      expect(screen.queryByText("Перенос между папками перетаскиванием")).not.toBeInTheDocument(),
    );
    expect(mockRoadmap().tasks.find((task) => task.text.startsWith("Перенос"))?.done).toBe(true);
  });

  it("быстро записывает баг в выбранный сервис и запоминает сервис", async () => {
    const { user } = renderApp("/center/bugs");
    await screen.findByRole("region", { name: "Прогресс" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Сервис" }), "notes");
    await user.type(screen.getByRole("textbox", { name: "Новый баг" }), "Лишний щелчок{Enter}");
    await waitFor(() => expect(tasksOf("notes", "bug")).toEqual(["Лишний щелчок"]));
    expect(await screen.findByText("Лишний щелчок")).toBeVisible();
    expect(localStorage.getItem("center.lastArea")).toBe("notes");
  });

  it("прикрепляет к багу скриншот из буфера и с диска и удаляет его", async () => {
    const { user } = renderApp("/center/bugs");
    await screen.findByRole("region", { name: "Прогресс" });
    await user.selectOptions(screen.getByRole("combobox", { name: "Сервис" }), "notes");
    const field = screen.getByRole("textbox", { name: "Новый баг" });
    await user.click(field);
    await user.paste({
      files: [new File(["png"], "shot.png", { type: "image/png" })],
    } as unknown as DataTransfer);
    const pending = screen.getByRole("list", { name: "Скриншоты новой записи" });
    expect(pending).toHaveTextContent("Скриншот 1");
    // Скриншоты лежат под строкой ввода и не делят с полем одну строку
    expect(field.parentElement).not.toContainElement(pending);
    await user.type(field, "Кнопка уехала{Enter}");
    const bug = () => mockRoadmap().tasks.find((task) => task.text === "Кнопка уехала");
    await waitFor(() => expect(bug()?.images).toHaveLength(1));
    const shots = await screen.findByRole("list", { name: "Скриншоты: Кнопка уехала" });
    expect(within(shots).getByRole("img", { name: "Скриншот 1" })).toBeVisible();

    const row = screen.getByRole("listitem", { name: "Кнопка уехала" });
    await user.upload(
      within(row).getByLabelText("Скриншот к записи: Кнопка уехала", { selector: "input" }),
      new File(["png"], "second.png", { type: "image/png" }),
    );
    await waitFor(() => expect(bug()?.images).toHaveLength(2));

    await user.click(await within(row).findByRole("button", { name: "Удалить скриншот 1" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить скриншот?" });
    expect(confirm).toHaveTextContent("«Кнопка уехала»");
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(bug()?.images).toHaveLength(1));
  });

  it("ищет по всем сервисам и раскрывает ветки с совпадениями", async () => {
    const { user } = renderApp("/center/plans");
    await screen.findByRole("region", { name: "Прогресс" });
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "экспорт");
    expect(screen.getByText("Экспорт в")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Покупки/ })).not.toBeInTheDocument();
  });

  it("удаляет запись после подтверждения и возвращает её из уведомления", async () => {
    const { user } = renderApp("/center/plans");
    await user.click(await screen.findByRole("button", { name: /Заметки/ }));
    const remove = () =>
      user.click(
        screen.getByRole("button", { name: "Удалить: Перенос между папками перетаскиванием" }),
      );
    await remove();
    const cancel = await screen.findByRole("alertdialog", { name: "Удалить запись?" });
    expect(cancel).toHaveTextContent("«Перенос между папками перетаскиванием»");
    await user.click(within(cancel).getByRole("button", { name: "Отмена" }));
    expect(tasksOf("notes")).toContain("Перенос между папками перетаскиванием");

    await remove();
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    await waitFor(() =>
      expect(tasksOf("notes")).not.toContain("Перенос между папками перетаскиванием"),
    );
    await user.click(await screen.findByRole("button", { name: "Вернуть" }));
    await waitFor(() => expect(tasksOf("notes")[0]).toBe("Перенос между папками перетаскиванием"));
  });

  it("показывает нагрузку сервисов и журнал с отбором ошибок", async () => {
    const { user } = renderApp("/center/logs");
    expect(await screen.findByText("Очередь задач")).toBeVisible();
    const services = screen.getByRole("list", { name: "Сервисы" });
    expect(within(services).getByText("Сервис недоступен")).toBeVisible();
    expect(await screen.findByText("GET /roadmap → 200 · 12 мс")).toBeVisible();
    // Адрес раскодирован для чтения, битая цепочка %E0%A4 осталась как есть
    expect(screen.getByText("GET /notes?search=Мех%E0%A4 → 200 · 9 мс")).toBeVisible();

    await user.selectOptions(screen.getByRole("combobox", { name: "Важность" }), "Только ошибки");
    await waitFor(() => expect(screen.queryByText("GET /roadmap → 200 · 12 мс")).toBeNull());
    expect(screen.getByText("GET /notes/broken → 502 · 31 мс")).toBeVisible();
    expect(screen.getByText("95% ответов быстрее")).toBeVisible();
  });

  it("очередь задач отдаёт данные наблюдения, у недоступного сервиса журнал не запрашивается", async () => {
    const requested: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.url.includes("/log")) requested.push(new URL(request.url).pathname);
    });
    const { user } = renderApp("/center/logs");
    const services = await screen.findByRole("list", { name: "Сервисы" });
    const queue = await within(services).findByRole("button", { name: /Очередь задач/ });
    expect(queue).toHaveTextContent("96 МБ");

    await user.click(within(services).getByRole("button", { name: /Исполнитель задач/ }));
    expect(await screen.findByText("Нет данных наблюдения")).toBeVisible();
    expect(screen.queryByLabelText("Поиск по журналу")).toBeNull();
    expect(screen.queryByText(/Журнал не загрузился/)).toBeNull();
    expect(requested.filter((path) => path.includes("execution-worker"))).toEqual([]);
    server.events.removeAllListeners();
  });

  it("одним нажатием записывает ошибку из журнала в баги сервиса из пути", async () => {
    const { user } = renderApp("/center/logs");
    const record = await screen.findByRole("button", { name: "В баги «Заметки»" });
    await user.click(record);
    await waitFor(() =>
      expect(tasksOf("notes", "bug")).toEqual([
        expect.stringContaining("Gateway: GET /notes/broken → 502 · 31 мс"),
      ]),
    );
    expect(await screen.findByRole("button", { name: "Уже в багах «Заметки»" })).toBeDisabled();
  });

  it("бот Telegram живёт во вкладке логов, старые адреса ведут в центр", async () => {
    const { router } = renderApp("/telegram");
    expect(await screen.findByRole("region", { name: "Состояние бота" })).toBeVisible();
    expect(await screen.findByText("Команда /today")).toBeVisible();
    expect(router.state.location.pathname).toBe("/center/logs");

    await router.navigate("/roadmap");
    await waitFor(() => expect(router.state.location.pathname).toBe("/center/plans"));
    await router.navigate("/exporter");
    await waitFor(() => expect(router.state.location.pathname).toBe("/center/transfer"));
  });
});

describe("applyChange", () => {
  const task = (id_: string, area: string): Task => ({
    id_,
    kind: "plan",
    area,
    text: id_,
    done: false,
    images: [],
  });
  const tasks = [task("a1", "notes"), task("a2", "notes"), task("b1", "tracker")];
  const order = (list: ReadonlyArray<Task>) => list.map((item) => `${item.area}:${item.id_}`);

  it("переставляет внутри сервиса и переносит в конец другого, как сервис", () => {
    expect(order(applyChange(tasks, "a2", { position: 0 }))).toEqual([
      "notes:a2",
      "notes:a1",
      "tracker:b1",
    ]);
    expect(order(applyChange(tasks, "a1", { area: "tracker" }))).toEqual([
      "notes:a2",
      "tracker:b1",
      "tracker:a1",
    ]);
    expect(order(applyChange(tasks, "a1", { area: "care" }))).toEqual([
      "notes:a2",
      "tracker:b1",
      "care:a1",
    ]);
    expect(applyChange(tasks, "a1", { done: true })[0]?.done).toBe(true);
    expect(applyChange(tasks, "missing", { done: true })).toBe(tasks);
  });
});
