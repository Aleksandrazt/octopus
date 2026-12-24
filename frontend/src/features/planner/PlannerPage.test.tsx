import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  mockPlanItem,
  mockRoutine,
  plannerItems,
  plannerRoutines,
  plannerTemplates,
  resetPlanner,
  type MockCalendar,
} from "@/mocks/planner";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { validateItem } from "./itemForm";
import { describeSchedule, isoWeekday, timeRange } from "./schedule";

const DAY = "2026-12-16";

const workout = mockPlanItem({
  day: DAY,
  title: "Тренировка",
  start_time: "19:00:00",
  end_time: "20:30:00",
});
const mail = mockPlanItem({ day: DAY, title: "Разобрать почту", position: 0 });
const cleaning = mockPlanItem({
  day: DAY,
  title: "Генуборка",
  position: 1,
  source: "routine",
  routine_id: "00000000-0000-4000-8000-000000000001",
});
const reading = mockPlanItem({
  day: DAY,
  title: "Почитать «Дюна»",
  position: 2,
  source: "tracker",
  source_ref: "b1",
  notes: "До конца главы",
});

const CALENDAR: MockCalendar = {
  connected: true,
  error: null,
  events: [
    {
      uid: "birthday",
      title: "День рождения мамы",
      calendar: "Семья",
      location: null,
      all_day: true,
      start: null,
      end: null,
    },
    {
      uid: "standup",
      title: "Созвон",
      calendar: "Работа",
      location: "Zoom",
      all_day: false,
      start: "2026-12-16T09:00:00+00:00",
      end: "2026-12-16T09:30:00+00:00",
    },
  ],
};

function open(calendar?: MockCalendar, routines = [] as ReturnType<typeof mockRoutine>[]) {
  resetPlanner([workout, mail, cleaning, reading], routines, calendar);
  return renderApp(`/planner/${DAY}`);
}

/** Строка списка по номеру; отсутствие строки — ошибка теста */
function nth(rows: HTMLElement[], index: number): HTMLElement {
  const row = rows[index];
  if (row === undefined) {
    throw new Error(`Нет строки ${index}`);
  }
  return row;
}

function section(name: string) {
  return screen.getByRole("region", { name });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("план дня", () => {
  it("собирает день из событий календаря, дел по времени и дел без времени", async () => {
    // Год в заголовке зависит от текущей даты: подменяем только её, таймеры остаются настоящими
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${DAY}T12:00:00Z`));
    open(CALENDAR);

    expect(await screen.findByRole("heading", { name: "Среда, 16 декабря" })).toBeInTheDocument();
    expect(await screen.findByText("Созвон")).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "На весь день" })).getByText(/мамы/),
    ).toBeVisible();

    const timed = within(section("По времени")).getAllByRole("listitem");
    expect(timed.map((row) => row.textContent)).toEqual([
      expect.stringContaining("09:00–09:30Созвон"),
      expect.stringContaining("19:00–20:30Тренировка"),
    ]);
    expect(within(nth(timed, 0)).getByText("Zoom")).toBeVisible();

    const untimed = within(section("Без времени")).getAllByRole("listitem");
    expect(untimed.map((row) => row.querySelector("p")?.textContent)).toEqual([
      "Разобрать почту",
      "Генуборка",
      "Почитать «Дюна»",
    ]);
    expect(within(nth(untimed, 1)).getByText("Регулярное")).toBeVisible();
    expect(within(nth(untimed, 2)).getByRole("link", { name: "Трекер" })).toHaveAttribute(
      "href",
      "/tracker",
    );
    expect(screen.queryByText("Календарь Apple не подключён")).not.toBeInTheDocument();
  });

  it("ведёт напоминание дневника на черновик записи нужного типа", async () => {
    const soreness = mockPlanItem({
      day: DAY,
      title: "Заполнить «Крепатура»",
      source: "diary",
      source_ref: "0d1a0000-0000-4000-8000-000000000006",
    });
    resetPlanner([soreness]);
    renderApp(`/planner/${DAY}`);

    await screen.findByText("Заполнить «Крепатура»");
    expect(within(section("Без времени")).getByRole("link", { name: "Дневник" })).toHaveAttribute(
      "href",
      `/diary/day/${DAY}?template=0d1a0000-0000-4000-8000-000000000006`,
    );
  });

  it("ведёт шаг цели из заметок на окно записи", async () => {
    const step = mockPlanItem({
      day: DAY,
      title: "Найти разговорный клуб",
      source: "notes",
      source_ref: "0e0e0000-0000-4000-8000-000000000009:0e0e0000-0000-4000-8000-00000000000a",
    });
    resetPlanner([step]);
    renderApp(`/planner/${DAY}`);

    await screen.findByText("Найти разговорный клуб");
    expect(within(section("Без времени")).getByRole("link", { name: "Заметки" })).toHaveAttribute(
      "href",
      "/notes?note=0e0e0000-0000-4000-8000-000000000009",
    );
  });

  it("ведёт пункт плана в его проект, а пункт «Осьминога» — в командный центр", async () => {
    resetPlanner([
      mockPlanItem({ day: DAY, title: "Макет", source: "roadmap", source_ref: "site:p1" }),
      mockPlanItem({ day: DAY, title: "Свой пункт", source: "roadmap", source_ref: "r1" }),
    ]);
    renderApp(`/planner/${DAY}`);

    await screen.findByText("Макет");
    const links = within(section("Без времени")).getAllByRole("link", { name: "Планы" });
    expect(links.map((link) => link.getAttribute("href")).sort()).toEqual([
      "/center/plans",
      "/projects/site",
    ]);
  });

  it("объясняет, как подключить календарь, и показывает его ошибку", async () => {
    open();
    expect(await screen.findByText("Календарь Apple не подключён")).toBeVisible();
    expect(screen.getByRole("link", { name: "учётные данные" })).toHaveAttribute(
      "href",
      "/credentials",
    );
  });

  it("показывает, когда получен календарь, и синхронизирует день по кнопке", async () => {
    const event = {
      uid: "vocal",
      title: "Вокал",
      calendar: "Домашний",
      location: null,
      all_day: false,
      start: `${DAY}T15:00:00+00:00`,
      end: `${DAY}T16:00:00+00:00`,
    };
    const { user } = open({
      connected: true,
      error: null,
      events: [event],
      synced_at: "2026-12-14T07:05:00+00:00",
    });
    expect(await screen.findByText(/обновлён 14 дек\. в 07:05/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Синхронизировать" }));
    expect(await screen.findByText("Календарь обновлён")).toBeVisible();
    // Подпись зависит от даты запуска: «сегодня в 12:30» или «16 дек. в 12:30»
    expect(screen.getByText(/обновлён (сегодня|16 дек\.) в 12:30/)).toBeVisible();
    expect(screen.getByText("Вокал")).toBeVisible();
  });

  it("оставляет прошлые события, если синхронизация не удалась", async () => {
    const { user } = open({ connected: true, error: null, events: [], synced_at: null });
    expect(await screen.findByText(/ещё не получен/)).toBeVisible();
    server.use(
      http.post(apiUrl("/planner/days/:day/calendar-sync"), () =>
        HttpResponse.json({
          connected: true,
          error: "iCloud не отвечает, попробуй позже",
          events: [],
          synced_at: null,
        }),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Синхронизировать" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("iCloud не отвечает");
    expect(screen.getByRole("button", { name: "Синхронизировать" })).toBeEnabled();
  });

  it("показывает причину, по которой календарь не ответил", async () => {
    open({ connected: true, error: "Apple не принял пароль", events: [] });
    expect(await screen.findByRole("alert")).toHaveTextContent("Apple не принял пароль");
  });

  it("сохраняет своё дело в «Мои», подставляет и добавляет его в один клик", async () => {
    const { user } = open();
    expect(await screen.findByText(/кнопкой «В мои»/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: /В мои/ }));
    expect(screen.getByLabelText(/Что сделать/)).toHaveAttribute("aria-invalid", "true");
    expect(plannerTemplates()).toHaveLength(0);

    await user.type(screen.getByLabelText(/Что сделать/), "Позаниматься на пианино");
    await user.type(screen.getByLabelText("Начало"), "18:00");
    await user.type(screen.getByLabelText("Конец"), "18:45");
    await user.click(screen.getByRole("button", { name: /В мои/ }));

    const mine = await screen.findByRole("region", { name: "Мои" });
    expect(within(mine).getByText("18:00–18:45")).toBeVisible();
    expect(plannerTemplates()).toMatchObject([
      { title: "Позаниматься на пианино", start_time: "18:00", end_time: "18:45" },
    ]);

    await user.click(screen.getByRole("button", { name: "Очистить" }));
    await user.click(within(mine).getByRole("button", { name: /^Позаниматься на пианино/ }));
    expect(screen.getByLabelText(/Что сделать/)).toHaveValue("Позаниматься на пианино");
    expect(screen.getByLabelText("Начало")).toHaveValue("18:00");
    expect(screen.queryByText(/Из раздела/)).not.toBeInTheDocument();

    await user.click(
      within(mine).getByRole("button", { name: "Сразу добавить: Позаниматься на пианино" }),
    );
    await waitFor(() =>
      expect(plannerItems().find((item) => item.title === "Позаниматься на пианино")).toMatchObject(
        { day: DAY, start_time: "18:00", end_time: "18:45", source: "manual", source_ref: null },
      ),
    );

    await user.click(
      within(mine).getByRole("button", { name: "Убрать из моих: Позаниматься на пианино" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Мои" })).not.toBeInTheDocument(),
    );
    expect(plannerTemplates()).toHaveLength(0);
  });

  it("добавляет дело со временем из формы конструктора", async () => {
    const { user } = open();
    await screen.findByText("Тренировка");

    await user.type(screen.getByLabelText(/Что сделать/), "Позвонить бабушке");
    await user.type(screen.getByLabelText("Начало"), "12:00");
    await user.type(screen.getByLabelText("Конец"), "12:30");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    expect(await within(section("По времени")).findByText("Позвонить бабушке")).toBeVisible();
    const created = plannerItems().find((item) => item.title === "Позвонить бабушке");
    expect(created).toMatchObject({
      day: DAY,
      start_time: "12:00",
      end_time: "12:30",
      source: "manual",
    });
    expect(screen.getByLabelText(/Что сделать/)).toHaveValue("");
  });

  it("возвращает введённое в форму, если сервис не сохранил дело", async () => {
    server.use(
      http.post(apiUrl("/planner/items"), () =>
        HttpResponse.json({ detail: "Не сохранилось" }, { status: 409 }),
      ),
    );
    const { user } = open();
    await screen.findByText("Тренировка");

    await user.type(screen.getByLabelText(/Что сделать/), "Важное");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    expect(await screen.findByText("Не сохранилось")).toBeVisible();
    expect(screen.getByLabelText(/Что сделать/)).toHaveValue("Важное");
  });

  it("не отправляет форму с концом без начала", async () => {
    const { user } = open();
    await screen.findByText("Тренировка");

    await user.type(screen.getByLabelText(/Что сделать/), "Что-то");
    await user.type(screen.getByLabelText("Конец"), "10:00");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    expect(screen.getByLabelText("Начало")).toHaveAttribute("aria-invalid", "true");
    expect(plannerItems().some((item) => item.title === "Что-то")).toBe(false);
  });

  it("объясняет у поля «Конец», что дело заканчивается раньше начала", async () => {
    const { user } = open();
    await screen.findByText("Тренировка");

    await user.type(screen.getByLabelText(/Что сделать/), "Вечернее");
    await user.type(screen.getByLabelText("Начало"), "18:00");
    await user.type(screen.getByLabelText("Конец"), "17:00");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    const end = screen.getByLabelText("Конец");
    expect(end).toHaveAttribute("aria-invalid", "true");
    expect(end).toHaveAccessibleDescription("Конец должен быть позже начала");
    expect(screen.getByText("Конец должен быть позже начала")).toBeInTheDocument();
    expect(plannerItems().some((item) => item.title === "Вечернее")).toBe(false);
  });

  it("подставляет подсказку в форму и связывает дело с разделом", async () => {
    const { user } = open();
    const reading = await screen.findByRole("region", { name: "Читаю" });

    await user.click(within(reading).getByRole("button", { name: /^Почитать «Дюна»/ }));
    expect(screen.getByLabelText(/Что сделать/)).toHaveValue("Почитать «Дюна»");
    expect(screen.getByText("Из раздела «Трекер»")).toBeVisible();
    await user.type(screen.getByLabelText("Начало"), "22:00");
    await user.click(screen.getByRole("button", { name: "Добавить" }));

    await waitFor(() =>
      expect(plannerItems().filter((item) => item.start_time === "22:00")).toEqual([
        expect.objectContaining({ source: "tracker", source_ref: "b1" }),
      ]),
    );
  });

  it("отвязывает подсказку и сразу добавляет дело кнопкой «+»", async () => {
    const { user } = open();
    const watching = await screen.findByRole("region", { name: "Смотрю" });

    await user.click(within(watching).getByRole("button", { name: /^Посмотреть «Тьма»/ }));
    await user.click(screen.getByRole("button", { name: "Не связывать с разделом" }));
    expect(screen.queryByText(/Из раздела/)).not.toBeInTheDocument();

    const publications = screen.getByRole("region", { name: "Публикации в работе" });
    await user.click(
      within(publications).getByRole("button", { name: "Сразу добавить: Доработать «Итоги года»" }),
    );
    await waitFor(() =>
      expect(plannerItems().find((item) => item.source === "publication")).toMatchObject({
        title: "Доработать «Итоги года»",
        source_ref: "p1",
        start_time: null,
      }),
    );
  });

  it("берёт в день пункт планов со ссылкой на командный центр", async () => {
    const { user } = open();
    const roadmap = await screen.findByRole("region", { name: "Следующее по планам" });
    expect(within(roadmap).getByText("План дня")).toBeVisible();

    await user.click(
      within(roadmap).getByRole("button", {
        name: "Сразу добавить: Связать планы проекта с планом дня",
      }),
    );
    await waitFor(() =>
      expect(plannerItems().find((item) => item.source === "roadmap")).toMatchObject({
        title: "Связать планы проекта с планом дня",
        source_ref: "r1",
      }),
    );
    const untimed = await within(section("Без времени")).findAllByRole("listitem");
    const added = untimed.find((row) => row.textContent?.includes("Связать планы проекта"));
    expect(added && within(added).getByRole("link", { name: "Планы" })).toHaveAttribute(
      "href",
      "/center/plans",
    );
  });

  it("берёт в день рецепт со ссылкой на раздел «Здоровье и уход»", async () => {
    const { user } = open();
    const recipes = await screen.findByRole("region", { name: "Рецепты" });
    expect(within(recipes).getByText("25 мин")).toBeVisible();

    await user.click(
      within(recipes).getByRole("button", { name: "Сразу добавить: Приготовить «Сырники»" }),
    );
    await waitFor(() =>
      expect(plannerItems().find((item) => item.source === "recipe")).toMatchObject({
        title: "Приготовить «Сырники»",
        source_ref: "0c0c0000-0000-4000-8000-000000000001",
      }),
    );
    const untimed = await within(section("Без времени")).findAllByRole("listitem");
    const added = untimed.find((row) => row.textContent?.includes("Сырники"));
    expect(added && within(added).getByRole("link", { name: "Рецепты" })).toHaveAttribute(
      "href",
      "/care/recipes/0c0c0000-0000-4000-8000-000000000001",
    );
  });

  it("ищет по подсказкам и показывает выбранный блок", async () => {
    const { user, unmount } = open();
    await screen.findByRole("region", { name: "Читаю" });

    await user.type(screen.getByLabelText("Поиск по подсказкам"), "тьма серия");
    expect(screen.queryByRole("region", { name: "Читаю" })).not.toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Смотрю" })).getAllByRole("listitem"),
    ).toHaveLength(1);

    await user.type(screen.getByLabelText("Поиск по подсказкам"), " нет такого");
    expect(screen.getByText("Ничего не нашлось")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Очистить поиск" }));
    expect(screen.getByRole("region", { name: "Читаю" })).toBeVisible();

    const blocks = screen.getByRole("group", { name: "Блоки подсказок" });
    expect(within(blocks).getByRole("button", { name: "Все 5" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(blocks).getByRole("button", { name: "Публикации в работе 1" }));
    expect(screen.queryByRole("region", { name: "Читаю" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Публикации в работе" })).toBeVisible();

    // Выбранный блок помнится после повторного открытия раздела
    unmount();
    renderApp(`/planner/${DAY}`);
    expect(await screen.findByRole("region", { name: "Публикации в работе" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Смотрю" })).not.toBeInTheDocument();
  });

  it("показывает событие, начавшееся накануне, в начале дня с датой", async () => {
    open({
      connected: true,
      error: null,
      events: [
        {
          uid: "night",
          title: "Ночной поезд",
          calendar: null,
          location: null,
          all_day: false,
          start: "2026-12-15T22:00:00+00:00",
          end: "2026-12-16T01:00:00+00:00",
        },
        {
          uid: "late",
          title: "Поздний сеанс",
          calendar: null,
          location: null,
          all_day: false,
          start: "2026-12-16T23:00:00+00:00",
          end: "2026-12-17T00:00:00+00:00",
        },
      ],
    });
    const timed = await screen.findByRole("region", { name: "По времени" });
    const rows = within(timed).getAllByRole("listitem");
    expect(nth(rows, 0)).toHaveTextContent("22:00, 15 дек.–01:00Ночной поезд");
    // Конец ровно в полночь подписан без даты следующего дня
    expect(nth(rows, rows.length - 1)).toHaveTextContent("23:00–00:00Поздний сеанс");
  });

  it("сообщает об источнике подсказок, который не ответил", async () => {
    server.use(
      http.get(apiUrl("/planner/suggestions"), () =>
        HttpResponse.json({
          groups: [],
          failures: [{ source: "tracker", error: "Трекер недоступен" }],
        }),
      ),
    );
    open();
    expect(await screen.findByText("Трекер недоступен")).toBeVisible();
    expect(screen.getByText(/Подсказок пока нет/)).toBeVisible();
  });

  it("создаёт регулярное дело по дням недели с этого дня", async () => {
    const { user } = open();
    await screen.findByText("Тренировка");

    await user.type(screen.getByLabelText(/Что сделать/), "Генуборка");
    await user.click(screen.getByRole("checkbox", { name: "Повторять, пока не удалю" }));
    const days = screen.getByRole("group", { name: "Дни недели" });
    expect(within(days).getByRole("button", { name: "Ср" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(days).getByRole("button", { name: "Ср" }));
    expect(screen.getByText("Выберите дни недели")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Сделать регулярным" }));
    expect(plannerRoutines()).toEqual([]);

    await user.click(within(days).getByRole("button", { name: "Пн" }));
    await user.click(screen.getByRole("button", { name: "Сделать регулярным" }));

    await waitFor(() =>
      expect(plannerRoutines()).toEqual([
        expect.objectContaining({
          title: "Генуборка",
          frequency: "weekly",
          every: 1,
          weekdays: [1],
          start_date: DAY,
        }),
      ]),
    );
  });

  it("создаёт ежемесячное дело с интервалом без дней недели", async () => {
    const { user } = open();
    await screen.findByText("Тренировка");

    await user.type(screen.getByLabelText(/Что сделать/), "Оплатить интернет");
    await user.click(screen.getByRole("checkbox", { name: "Повторять, пока не удалю" }));
    await user.selectOptions(screen.getByLabelText("Единица"), "monthly");
    await user.clear(screen.getByLabelText("Каждые"));
    await user.type(screen.getByLabelText("Каждые"), "2");
    expect(screen.queryByRole("group", { name: "Дни недели" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Сделать регулярным" }));

    await waitFor(() =>
      expect(plannerRoutines()[0]).toMatchObject({ frequency: "monthly", every: 2, weekdays: [] }),
    );
    await user.click(screen.getByRole("button", { name: "Очистить" }));
  });

  it("раскладывает дела по группам, прячет сделанное вниз и считает прогресс", async () => {
    const { user } = open();
    const progress = await screen.findByRole("region", { name: "Прогресс" });
    expect(progress).toHaveTextContent("Сделано 0 из 4 · 0%");
    const untimed = screen.getByRole("region", { name: "Без времени" });
    expect(
      within(untimed)
        .getAllByRole("button", { expanded: true })
        .map((button) => button.textContent),
    ).toEqual(["Своё1", "Регулярное1", "Трекер1"]);

    await user.click(within(untimed).getByRole("checkbox", { name: "Сделано: Разобрать почту" }));
    await waitFor(() => expect(progress).toHaveTextContent("Сделано 1 из 4 · 25%"));
    expect(within(untimed).queryByText("Разобрать почту")).toBeNull();
    const done = screen.getByRole("region", { name: "Сделано" });
    const doneToggle = within(done).getByRole("button", { name: /Сделано/ });
    expect(doneToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(doneToggle);
    expect(within(done).getByText("Разобрать почту")).toBeVisible();

    await user.click(within(untimed).getByRole("button", { name: /Трекер/ }));
    expect(within(untimed).queryByText("Почитать «Дюна»")).toBeNull();
    expect(JSON.parse(localStorage.getItem("planner.collapsedGroups") ?? "[]")).toContain(
      "tracker",
    );
    await user.click(within(untimed).getByRole("button", { name: /Трекер/ }));
    await user.click(
      within(screen.getByRole("region", { name: "Трекер" })).getByRole("button", {
        name: "Перенести на завтра",
      }),
    );
    await waitFor(() =>
      expect(plannerItems().find((item) => item.title === "Почитать «Дюна»")?.day).toBe(
        "2026-12-17",
      ),
    );

    const timed = screen.getByRole("region", { name: "По времени" });
    await user.click(within(timed).getByRole("button", { name: "Удалить: Тренировка" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить дело?" });
    expect(within(confirm).getByText("«Тренировка»")).toBeVisible();
    expect(within(confirm).getByText(/Пропадёт из плана дня\./)).toBeVisible();
    // Без подтверждения дело остаётся
    expect(plannerItems().some((item) => item.title === "Тренировка")).toBe(true);
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    await waitFor(() =>
      expect(plannerItems().some((item) => item.title === "Тренировка")).toBe(false),
    );
  });

  it("меняет порядок внутри группы", async () => {
    const call = mockPlanItem({ day: DAY, title: "Позвонить", position: 3 });
    resetPlanner([mail, call, cleaning]);
    const { user } = renderApp(`/planner/${DAY}`);
    const mine = await screen.findByRole("region", { name: "Своё" });
    const rows = within(mine).getAllByRole("listitem");
    expect(within(nth(rows, 0)).queryByRole("button", { name: "Выше" })).toBeNull();
    await user.click(within(nth(rows, 1)).getByRole("button", { name: "Выше" }));
    await waitFor(() =>
      expect(plannerItems().find((item) => item.title === "Позвонить")?.position).toBe(0),
    );
  });

  it("правит дело в окне", async () => {
    const { user } = open();
    const timed = await screen.findByRole("region", { name: "По времени" });

    await user.click(within(timed).getByRole("button", { name: "Изменить" }));
    const dialog = await screen.findByRole("dialog", { name: "Изменить дело" });
    const title = within(dialog).getByLabelText(/Что сделать/);
    await user.clear(title);
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(title).toHaveAttribute("aria-invalid", "true");

    await user.type(title, "Бассейн");
    await user.type(within(dialog).getByLabelText("Заметка"), "Взять шапочку");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Изменить дело" })).not.toBeInTheDocument(),
    );
    expect(plannerItems().find((item) => item.title === "Бассейн")).toMatchObject({
      notes: "Взять шапочку",
      start_time: "19:00",
    });
  });

  it("листает дни и возвращается к сегодняшнему", async () => {
    const { user, router } = open();
    await screen.findByText("Тренировка");

    await user.click(screen.getByRole("button", { name: "Следующий день" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/planner/2026-12-17"));
    expect(await screen.findByText(/пока ничего нет/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Предыдущий день" }));
    await user.click(screen.getByRole("button", { name: "Предыдущий день" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/planner/2026-12-15"));

    await user.click(screen.getByRole("button", { name: "Сегодня" }));
    const today = new Date().toISOString().slice(0, 10);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/planner/${today}`));
  });

  it("показывает ошибку, если день не загрузился", async () => {
    server.use(
      http.get(apiUrl("/planner/days/:day"), () =>
        HttpResponse.json({ detail: "Планы недоступны" }, { status: 400 }),
      ),
    );
    open();
    expect(await screen.findByText("Планы недоступны")).toBeVisible();
  });

  it("показывает и удаляет регулярные дела", async () => {
    const weekly = mockRoutine({
      title: "Генуборка",
      frequency: "weekly",
      weekdays: [1],
      start_time: "10:00:00",
      end_time: "12:00:00",
    });
    const { user } = open(undefined, [weekly]);

    await user.click(await screen.findByRole("button", { name: "Регулярные дела" }));
    const dialog = await screen.findByRole("dialog", { name: "Регулярные дела" });
    expect(await within(dialog).findByText("По пн · 10:00–12:00")).toBeVisible();

    await user.click(within(dialog).getByRole("button", { name: "Удалить: Генуборка" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    expect(await within(dialog).findByText("Регулярных дел пока нет.")).toBeVisible();
    expect(plannerRoutines()).toEqual([]);
  });

  it("меняет название, время и расписание регулярного дела", async () => {
    const weekly = mockRoutine({
      title: "Генуборка",
      frequency: "weekly",
      weekdays: [1],
      start_time: "10:00:00",
      end_time: "12:00:00",
    });
    const { user } = open(undefined, [weekly]);

    await user.click(await screen.findByRole("button", { name: "Регулярные дела" }));
    const dialog = await screen.findByRole("dialog", { name: "Регулярные дела" });
    await user.click(await within(dialog).findByRole("button", { name: "Изменить: Генуборка" }));
    const form = within(dialog).getByRole("form", { name: "Правка: Генуборка" });
    const title = within(form).getByLabelText(/Что сделать/);
    expect(title).toHaveValue("Генуборка");

    await user.clear(title);
    await user.type(title, "Уборка");
    await user.clear(within(form).getByLabelText("Конец"));
    await user.click(within(form).getByRole("button", { name: "Пн" }));
    await user.click(within(form).getByRole("button", { name: "Сохранить" }));
    expect(within(form).getByText("Выберите дни недели")).toBeVisible();
    expect(plannerRoutines()[0]?.title).toBe("Генуборка");

    await user.click(within(form).getByRole("button", { name: "Ср" }));
    await user.click(within(form).getByRole("button", { name: "Сб" }));
    await user.click(within(form).getByRole("button", { name: "Сохранить" }));

    expect(await within(dialog).findByText("По ср, сб · 10:00")).toBeVisible();
    expect(plannerRoutines()[0]).toMatchObject({
      title: "Уборка",
      start_time: "10:00",
      end_time: null,
      frequency: "weekly",
      every: 1,
      weekdays: [3, 6],
      start_date: weekly.start_date,
    });
  });
});

describe("расписание и проверки", () => {
  it.each([
    [{ frequency: "daily", every: 1, weekdays: [] }, "Каждый день"],
    [{ frequency: "daily", every: 3, weekdays: [] }, "Раз в 3 дня"],
    [{ frequency: "daily", every: 5, weekdays: [] }, "Раз в 5 дней"],
    [{ frequency: "daily", every: 21, weekdays: [] }, "Раз в 21 день"],
    [{ frequency: "daily", every: 12, weekdays: [] }, "Раз в 12 дней"],
    [{ frequency: "weekly", every: 1, weekdays: [4, 1] }, "По пн, чт"],
    [{ frequency: "weekly", every: 2, weekdays: [6] }, "Раз в 2 недели: сб"],
    [{ frequency: "monthly", every: 1, weekdays: [] }, "Каждый месяц, 31-го"],
    [{ frequency: "monthly", every: 3, weekdays: [] }, "Раз в 3 месяца, 31-го"],
  ] as const)("описывает %o словами", (rule, text) => {
    expect(
      describeSchedule({ ...rule, weekdays: [...rule.weekdays], startDate: "2026-01-31" }),
    ).toBe(text);
  });

  it("считает день недели по ISO и собирает промежуток времени", () => {
    expect(isoWeekday("2026-12-14")).toBe(1);
    expect(isoWeekday("2026-12-20")).toBe(7);
    expect(timeRange(null, null)).toBeNull();
    expect(timeRange("09:00", null)).toBe("09:00");
  });

  it("проверяет длину названия, порядок времени и заметку", () => {
    const base = { title: "x", startTime: "", endTime: "", notes: "" };
    expect(validateItem({ ...base, title: "x".repeat(201) }).title).toBe(
      "Слишком длинное название",
    );
    expect(validateItem({ ...base, startTime: "10:00", endTime: "09:00" }).endTime).toBe(
      "Конец должен быть позже начала",
    );
    expect(validateItem({ ...base, notes: "x".repeat(5001) }).notes).toBe(
      "Слишком длинная заметка",
    );
    expect(validateItem(base)).toEqual({});
  });
});
