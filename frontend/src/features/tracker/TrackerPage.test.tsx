import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  deleteMockDiaryEntry,
  mockImage,
  mockItem,
  MOCK_TODAY,
  resetTracker,
  trackerItems,
} from "@/mocks/tracker";
import { mockPublication, resetPublications } from "@/mocks/publications";
import { apiUrl } from "@/mocks/url";
import { changedFields } from "@/lib/changes";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { toPayload, type ItemDraft } from "./api";
import { findDuplicates, linkHint, repeatedTitles } from "./duplicates";
import { progressText } from "./options";

const stalker = mockItem({
  kind: "movie",
  title: "Сталкер",
  creator: "Андрей Тарковский",
  status: "completed",
  rating: 10,
  finished_at: "2026-11-02",
  images: [mockImage("Зона")],
});
const mirror = mockItem({ kind: "movie", title: "Зеркало", creator: "Андрей Тарковский" });
const frieren = mockItem({
  kind: "anime",
  title: "Фрирен",
  status: "in_progress",
  season: 1,
  progress: 5,
  progress_total: 28,
});
const elden = mockItem({ kind: "game", title: "Elden Ring", status: "dropped" });

/** Открывает трекер с отбором «Все»: по умолчанию страница показывает только текущие */
function withAllStatuses(path: string) {
  return path.includes("status=") ? path : `${path}${path.includes("?") ? "&" : "?"}status=all`;
}

function open(path = "/tracker/movies") {
  resetTracker([stalker, mirror, frieren, elden]);
  return renderApp(withAllStatuses(path));
}

const DRAFT: ItemDraft = {
  kind: "book",
  title: "Тихий Дон",
  status: "planned",
  rating: null,
  creator: null,
  year: null,
  platform: null,
  season: null,
  progress: null,
  progressTotal: null,
  comment: null,
  url: null,
  recommendedBy: null,
  startedAt: null,
  finishedAt: null,
};

describe("трекер: правила клиента", () => {
  it("переводит поля формы в формат API и отправляет только изменённое", () => {
    expect(toPayload({ progressTotal: 12, recommendedBy: "Аня" })).toEqual({
      progress_total: 12,
      recommended_by: "Аня",
    });
    const changed = changedFields(DRAFT, { ...DRAFT, status: "completed", title: "Тихий Дон" });
    expect(changed).toEqual({ status: "completed" });
  });

  it("находит дубли по названию у того же канала или по той же ссылке", () => {
    const mechanics = {
      title: "Механика",
      creator: null,
      url: "https://www.youtube.com/playlist?list=PLtkGmqQ5HKX6wAwp3E6hAISFs10UjB_Vy",
    };
    const otherChannel = { title: "Механика", creator: "Другой канал", url: null };
    expect(repeatedTitles([mechanics, { title: " механика " }, { title: "Оптика" }])).toEqual(
      new Set(["механика"]),
    );
    expect(linkHint(mechanics.url)).toBe("youtube.com · …jB_Vy");
    expect(
      findDuplicates([mechanics, otherChannel], {
        title: "механика",
        creator: "Мой канал",
        url: null,
      }),
    ).toEqual([mechanics]);
    expect(
      findDuplicates([otherChannel], {
        title: "Лекции",
        creator: null,
        url: "https://youtube.com/watch?v=abc&list=PLtkGmqQ5HKX6wAwp3E6hAISFs10UjB_Vy",
      }),
    ).toEqual([]);
    expect(
      findDuplicates([mechanics], {
        title: "Лекции",
        creator: null,
        url: "https://youtube.com/watch?v=abc&list=PLtkGmqQ5HKX6wAwp3E6hAISFs10UjB_Vy",
      }),
    ).toEqual([mechanics]);
  });

  it("пишет прогресс серий и страниц", () => {
    expect(progressText("anime", 2, 5, 12)).toBe("С2 · серия 5 из 12");
    expect(progressText("playlist", null, 7, 40)).toBe("ролик 7 из 40 · осталось 33");
    expect(progressText("playlist", null, 40, 40)).toBe("ролик 40 из 40");
    expect(progressText("book", null, 120, null)).toBe("стр. 120");
    expect(progressText("movie", null, null, null)).toBeNull();
  });
});

describe("трекер: страница", () => {
  it("рисует под обложкой полосу прогресса, а без общего числа обходится без неё", async () => {
    resetTracker([
      mockItem({
        kind: "book",
        title: "Дюна",
        status: "in_progress",
        progress: 150,
        progress_total: 600,
      }),
      mockItem({ kind: "book", title: "Сборник", status: "in_progress", progress: 10 }),
    ]);
    renderApp("/tracker/books");

    const known = await screen.findByRole("button", { name: "Открыть: Дюна" });
    expect(known.querySelector("[style]")).toHaveStyle({ width: "25%" });
    const unknown = screen.getByRole("button", { name: "Открыть: Сборник" });
    expect(unknown.querySelector("[style]")).toBeNull();
  });

  it("показывает фильмы с оценкой и статусом во вкладке «Кино»", async () => {
    open();
    const card = await screen.findByRole("listitem", { name: "Сталкер" });
    expect(within(card).getByLabelText("Оценка 10 из 10")).toBeInTheDocument();
    expect(within(card).getByText("Посмотрела")).toBeInTheDocument();
    expect(screen.getByRole("listitem", { name: "Зеркало" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Фрирен" })).not.toBeInTheDocument();
  });

  it("первыми идут книги и открываются по умолчанию", async () => {
    const dune = mockItem({ kind: "book", title: "Дюна", status: "in_progress" });
    resetTracker([stalker, dune]);
    renderApp("/tracker");
    expect(await screen.findByRole("listitem", { name: "Дюна" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Сталкер" })).not.toBeInTheDocument();
    const shelves = screen.getAllByRole("link", { name: /Книги|Кино/ });
    expect(shelves[0]).toHaveAccessibleName(/Книги/);
  });

  it("по умолчанию показывает только текущие", async () => {
    const solaris = mockItem({ kind: "movie", title: "Солярис", status: "in_progress" });
    resetTracker([stalker, mirror, solaris]);
    renderApp("/tracker/movies");
    expect(await screen.findByRole("listitem", { name: "Солярис" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Сталкер" })).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Зеркало" })).not.toBeInTheDocument();
  });

  it("прибавляет серию и завершает аниме", async () => {
    const user = userEvent.setup();
    open("/tracker/shows");
    const card = await screen.findByRole("listitem", { name: "Фрирен" });
    expect(within(card).getByText("С1 · серия 5 из 28")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "+1 серия: Фрирен" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Фрирен")?.progress).toBe(6),
    );
    await user.click(within(card).getByRole("button", { name: "Посмотрела: Фрирен" }));
    const dialog = await screen.findByRole("dialog", { name: "Посмотрела: Фрирен" });
    await user.click(within(dialog).getByRole("radio", { name: "Оценка 9" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Заметки" }), "Плакала");
    expect(
      within(dialog).getByRole("checkbox", { name: "Добавить запись в дневник" }),
    ).toBeChecked();
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Фрирен")).toMatchObject({
        status: "completed",
        rating: 9,
        comment: "Плакала",
        finished_at: MOCK_TODAY,
        diary_entry_id: expect.any(String),
      }),
    );
    expect(await screen.findByText("Запись добавлена в дневник")).toBeInTheDocument();
    expect(await within(card).findByLabelText("Есть запись в дневнике")).toBeInTheDocument();
  });

  it("ставит оценку только у завершённого и добавляет в дневник по кнопке", async () => {
    const user = userEvent.setup();
    open("/tracker/movies");
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Кино" });
    expect(within(dialog).queryByRole("radiogroup", { name: "Оценка" })).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Название"), "Солярис");
    await user.selectOptions(within(dialog).getByLabelText("Статус"), "Посмотрела");
    await user.click(within(dialog).getByRole("radio", { name: "Оценка 8" }));
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    const card = await screen.findByRole("listitem", { name: "Солярис" });
    expect(trackerItems().find((item) => item.title === "Солярис")?.diary_entry_id).toBeNull();
    await user.click(within(card).getByRole("button", { name: "Добавить в дневник: Солярис" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Солярис")?.diary_entry_id).toBeTruthy(),
    );
    expect(
      within(card).queryByRole("button", { name: "Добавить в дневник: Солярис" }),
    ).not.toBeInTheDocument();
  });

  it("показывает поля по разделу и статусу", async () => {
    const user = userEvent.setup();
    open("/tracker/games");
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Игры" });
    expect(within(dialog).getByLabelText("Платформа")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Кто посоветовал")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Начала")).not.toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText("Статус"), "Играю");
    expect(within(dialog).getByLabelText("Начала")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));

    await user.click(screen.getByRole("link", { name: /Сериалы и аниме/ }));
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const shows = await screen.findByRole("dialog", { name: "Добавить: Сериалы и аниме" });
    expect(within(shows).queryByLabelText("Сезон")).not.toBeInTheDocument();
    expect(within(shows).queryByLabelText("Платформа")).not.toBeInTheDocument();
    await user.selectOptions(within(shows).getByLabelText("Статус"), "Бросила");
    expect(within(shows).getByLabelText("Сезон")).toBeInTheDocument();
    expect(within(shows).getByLabelText("Серия")).toBeInTheDocument();
    expect(within(shows).getByLabelText("Бросила")).toBeInTheDocument();
  });

  it("подсказывает режиссёра по любой части имени из уже записанных фильмов", async () => {
    const user = userEvent.setup();
    resetTracker([
      stalker,
      mockItem({ kind: "series", title: "Твин Пикс", creator: "Дэвид Линч" }),
      mockItem({ kind: "book", title: "Роман", creator: "Иван Гончаров" }),
    ]);
    renderApp(withAllStatuses("/tracker/movies"));
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Кино" });
    const director = within(dialog).getByLabelText("Режиссёр");

    // «ков» стоит в середине фамилии; автор книги «Гончаров» режиссёром не считается
    await user.type(director, "ков");
    const options = within(await within(dialog).findByRole("listbox")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Андрей Тарковский"]);

    await user.clear(director);
    await user.type(director, "линч");
    expect(await within(dialog).findByRole("listbox")).toHaveTextContent("Дэвид Линч");
    await user.keyboard("{ArrowDown}{Enter}");
    expect(director).toHaveValue("Дэвид Линч");
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
    // Enter выбрал подсказку, а не отправил форму
    expect(screen.getByRole("dialog", { name: "Добавить: Кино" })).toBeInTheDocument();
  });

  it("закрывает по Esc только список подсказок, а окно с введённым оставляет", async () => {
    const user = userEvent.setup();
    resetTracker([stalker]);
    renderApp(withAllStatuses("/tracker/movies"));
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Кино" });
    await user.type(within(dialog).getByLabelText("Название"), "Зеркало");
    const director = within(dialog).getByLabelText("Режиссёр");
    await user.type(director, "ков");
    expect(await within(dialog).findByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(within(dialog).queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Добавить: Кино" })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Название")).toHaveValue("Зеркало");

    // Без открытого списка Esc по-прежнему закрывает окно
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Добавить: Кино" })).not.toBeInTheDocument(),
    );
  });

  it("выбирает платформу игры из списка и сохраняет старую платформу при правке", async () => {
    const user = userEvent.setup();
    resetTracker([mockItem({ kind: "game", title: "Hades", platform: "Switch, PC" })]);
    renderApp(withAllStatuses("/tracker/games"));

    await user.click(await screen.findByRole("button", { name: "Изменить: Hades" }));
    const edit = await screen.findByRole("dialog", { name: "Hades" });
    expect(within(edit).getByLabelText("Платформа")).toHaveValue("Switch, PC");
    await user.click(within(edit).getByRole("button", { name: "Закрыть" }));

    await user.click(screen.getByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Игры" });
    const platform = within(dialog).getByLabelText("Платформа");
    expect(platform).toHaveValue("");
    expect(within(platform).queryByRole("option", { name: "Switch, PC" })).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Название"), "Celeste");
    await user.selectOptions(platform, "Nintendo Switch");
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Celeste")?.platform).toBe(
        "Nintendo Switch",
      ),
    );
  });

  it("показывает платформу игры и не предлагает дневник импортированному", async () => {
    resetTracker([
      mockItem({ kind: "game", title: "Hades", platform: "Switch", status: "completed" }),
      mockItem({ kind: "book", title: "На дне", status: "completed", imported: true }),
    ]);
    renderApp(withAllStatuses("/tracker/games"));
    const game = await screen.findByRole("listitem", { name: "Hades" });
    expect(within(game).getByText(/Switch/)).toBeInTheDocument();
    expect(
      within(game).getByRole("button", { name: "Добавить в дневник: Hades" }),
    ).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: /Книги/ }));
    await user.click(screen.getByRole("button", { name: "Все" }));
    const book = await screen.findByRole("listitem", { name: "На дне" });
    expect(
      within(book).queryByRole("button", { name: "Добавить в дневник: На дне" }),
    ).not.toBeInTheDocument();
  });

  it("ведёт плейлист: канал, ролик и сколько осталось", async () => {
    const user = userEvent.setup();
    open("/tracker/playlists");
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Плейлисты" });
    await user.type(within(dialog).getByLabelText("Название"), "Лекции по алгоритмам");
    await user.selectOptions(within(dialog).getByLabelText("Статус"), "Смотрю");
    await user.type(within(dialog).getByLabelText("Канал"), "Computer Science Center");
    await user.type(within(dialog).getByLabelText("Ролик"), "7");
    await user.type(within(dialog).getByLabelText("Всего роликов"), "40");
    expect(within(dialog).queryByLabelText("Сезон")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    const card = await screen.findByRole("listitem", { name: "Лекции по алгоритмам" });
    expect(within(card).getByText("ролик 7 из 40 · осталось 33")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "+1 ролик: Лекции по алгоритмам" }));
    expect(await within(card).findByText("ролик 8 из 40 · осталось 32")).toBeInTheDocument();
    expect(trackerItems().find((item) => item.title === "Лекции по алгоритмам")).toMatchObject({
      kind: "playlist",
      creator: "Computer Science Center",
      progress: 8,
      progress_total: 40,
    });
  });

  it("различает одноимённые плейлисты и предупреждает о дубле при добавлении", async () => {
    const user = userEvent.setup();
    resetTracker([
      mockItem({
        kind: "playlist",
        title: "Механика",
        url: "https://www.youtube.com/playlist?list=PLfirst11111",
      }),
      mockItem({
        kind: "playlist",
        title: "Механика",
        url: "https://www.youtube.com/playlist?list=PLsecond22222",
      }),
      mockItem({ kind: "playlist", title: "Оптика", creator: "Физтех" }),
    ]);
    renderApp(withAllStatuses("/tracker/playlists"));

    const cards = await screen.findAllByRole("listitem", { name: "Механика" });
    expect(cards.map((card) => within(card).getByText(/youtube\.com/).textContent)).toEqual([
      "youtube.com · …22222",
      "youtube.com · …11111",
    ]);

    await user.click(screen.getByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Плейлисты" });
    await user.type(within(dialog).getByLabelText("Название"), "механика");
    const notice = await within(dialog).findByRole("status");
    expect(notice).toHaveTextContent("Похоже, это уже есть");
    expect(within(notice).getAllByRole("listitem")).toHaveLength(2);

    await user.clear(within(dialog).getByLabelText("Название"));
    await user.type(within(dialog).getByLabelText("Название"), "Оптика");
    await user.type(within(dialog).getByLabelText("Канал"), "Другой канал");
    await waitFor(() => expect(within(dialog).queryByRole("status")).not.toBeInTheDocument());
  });

  it("сбрасывает поиск при смене вкладки и называет сортировку словами вкладки", async () => {
    const user = userEvent.setup();
    resetTracker([stalker, mockItem({ kind: "playlist", title: "Dredge", status: "planned" })]);
    renderApp(withAllStatuses("/tracker/movies"));
    await screen.findByRole("listitem", { name: "Сталкер" });
    expect(screen.getByRole("option", { name: "По режиссёру" })).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "Dredge");
    expect(await screen.findByText(/Ничего не нашлось/)).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Плейлисты" }));
    expect(screen.getByRole("textbox", { name: "Поиск" })).toHaveValue("");
    await user.click(
      within(screen.getByRole("group", { name: "Статус" })).getByRole("button", { name: "Все" }),
    );
    expect(await screen.findByRole("listitem", { name: "Dredge" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "По каналу" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Топ каналов" })).toBeInTheDocument();
  });

  it("снова предлагает дневник, если запись там удалили", async () => {
    const solaris = mockItem({
      kind: "movie",
      title: "Солярис",
      status: "completed",
      diary_entry_id: "entry-solaris",
    });
    resetTracker([solaris]);
    deleteMockDiaryEntry("entry-solaris");
    renderApp(withAllStatuses("/tracker/movies"));
    const card = await screen.findByRole("listitem", { name: "Солярис" });
    expect(
      await within(card).findByRole("button", { name: "Добавить в дневник: Солярис" }),
    ).toBeInTheDocument();
    expect(within(card).queryByLabelText("Есть запись в дневнике")).not.toBeInTheDocument();
  });

  it("без дневника не предлагает добавить запись", async () => {
    const user = userEvent.setup();
    resetTracker([frieren], { diary: false });
    renderApp(withAllStatuses("/tracker/shows"));
    const card = await screen.findByRole("listitem", { name: "Фрирен" });
    await user.click(within(card).getByRole("button", { name: "Посмотрела: Фрирен" }));
    const dialog = await screen.findByRole("dialog", { name: "Посмотрела: Фрирен" });
    expect(
      within(dialog).queryByRole("checkbox", { name: "Добавить запись в дневник" }),
    ).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Фрирен")?.status).toBe("completed"),
    );
    expect(
      within(card).queryByRole("button", { name: "Добавить в дневник: Фрирен" }),
    ).not.toBeInTheDocument();
  });

  it("отбирает по статусу с глаголами раздела", async () => {
    const user = userEvent.setup();
    open("/tracker/games");
    await screen.findByRole("listitem", { name: "Elden Ring" });
    const statuses = screen.getByRole("group", { name: "Статус" });
    await user.click(within(statuses).getByRole("button", { name: "Хочу пройти" }));
    expect(await screen.findByText(/Здесь пусто/)).toBeInTheDocument();
  });

  it("на пустой поиск предлагает сбросить его, а не добавить запись", async () => {
    const user = userEvent.setup();
    open("/tracker/movies");
    await screen.findByRole("listitem", { name: "Сталкер" });
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "нет такого фильма");
    expect(await screen.findByText(/Ничего не нашлось/)).toBeInTheDocument();
    expect(screen.queryByText(/Здесь пусто/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Сбросить поиск и фильтры" }));
    expect(screen.getByRole("textbox", { name: "Поиск" })).toHaveValue("");
    expect(await screen.findByRole("listitem", { name: "Сталкер" })).toBeInTheDocument();
  });

  it("добавляет книгу с оценкой и заметками", async () => {
    const user = userEvent.setup();
    open("/tracker/books");
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Книги" });
    await user.type(within(dialog).getByLabelText("Название"), "Мастер и Маргарита");
    await user.type(within(dialog).getByLabelText("Автор"), "Михаил Булгаков");
    await user.selectOptions(within(dialog).getByLabelText("Статус"), "Прочитала");
    await user.click(within(dialog).getByRole("radio", { name: "Оценка 9" }));
    // Жанры не спрашиваются: их всё равно никто не заполнял
    expect(within(dialog).queryByLabelText("Жанры")).not.toBeInTheDocument();
    await user.type(within(dialog).getByRole("textbox", { name: "Заметки" }), "Перечитать");
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Мастер и Маргарита")).toMatchObject({
        kind: "book",
        status: "completed",
        rating: 9,
        creator: "Михаил Булгаков",
        genres: [],
        comment: "Перечитать",
        finished_at: MOCK_TODAY,
      }),
    );
    expect(await screen.findByRole("listitem", { name: "Мастер и Маргарита" })).toBeInTheDocument();
  });

  it("показывает топ режиссёров и отбирает по выбранному", async () => {
    const user = userEvent.setup();
    resetTracker([
      stalker,
      mirror,
      mockItem({ kind: "movie", title: "Солярис", creator: "Андрей Тарковский", rating: 9 }),
      mockItem({ kind: "movie", title: "Рублёв", creator: "Андрей Тарковский", rating: 10 }),
      mockItem({
        kind: "movie",
        title: "Иваново детство",
        creator: "Андрей Тарковский",
        rating: 9,
      }),
      mockItem({ kind: "movie", title: "Один фильм", creator: "Новичок", rating: 10 }),
      ...[4, 4, 4].map((rating, index) =>
        mockItem({ kind: "movie", title: `Проходной ${index}`, creator: "Середняк", rating }),
      ),
    ]);
    renderApp(withAllStatuses("/tracker/movies"));
    await user.click(await screen.findByRole("button", { name: /Топ режиссёров/ }));
    const top = await screen.findByRole("region", { name: "Топ режиссёров" });
    const rows = await within(top).findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Андрей Тарковский");
    expect(rows[1]).toHaveTextContent("Новичок");

    await user.click(within(top).getByRole("button", { name: /Андрей Тарковский/ }));
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Один фильм" })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("listitem", { name: "Солярис" })).toBeInTheDocument();
  });

  it("импортирует прочитанное из LiveLib", async () => {
    const user = userEvent.setup();
    open("/tracker/books");
    const html =
      '<a href="https://www.livelib.ru/book/1" style="font-weight: bold">На дне</a>' +
      '<a href="https://www.livelib.ru/book/2" style="font-weight: bold">Тихий Дон</a>';
    await user.upload(
      await screen.findByLabelText("Файл выгрузки LiveLib"),
      new File([html], "shelf.html", { type: "text/html" }),
    );
    expect(await screen.findByText("Импортировано книг: 2, уже были: 0")).toBeInTheDocument();
    expect(await screen.findByRole("listitem", { name: "Тихий Дон" })).toBeInTheDocument();
  });

  it("бросает сериал на серии через карточку и меняет кадры", async () => {
    const user = userEvent.setup();
    open("/tracker/shows");
    await user.click(await screen.findByRole("button", { name: "Изменить: Фрирен" }));
    const dialog = await screen.findByRole("dialog", { name: "Фрирен" });
    expect(within(dialog).getByLabelText("Вид")).toHaveValue("anime");
    await user.selectOptions(within(dialog).getByLabelText("Статус"), "Бросила");
    await user.clear(within(dialog).getByLabelText("Серия"));
    await user.type(within(dialog).getByLabelText("Серия"), "7");
    await user.type(within(dialog).getByLabelText("Кто посоветовал"), "Аня");
    await user.upload(
      within(dialog).getByLabelText("Добавить кадры"),
      new File(["png"], "frame.png", { type: "image/png" }),
    );
    expect(await screen.findByText("Добавлено в «Кадры»: 1")).toBeInTheDocument();
    // Кнопки «Сохранить» нет: поля и кадры сохраняются сами, окно остаётся открытым
    expect(within(dialog).queryByRole("button", { name: "Сохранить" })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Фрирен")).toMatchObject({
        status: "dropped",
        progress: 7,
        recommended_by: "Аня",
        finished_at: MOCK_TODAY,
      }),
    );
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Фрирен")?.images).toHaveLength(1),
    );
    expect(await within(dialog).findByText("Сохранено")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    const card = await screen.findByRole("listitem", { name: "Фрирен" });
    expect(within(card).getByText("Бросила")).toBeInTheDocument();
    expect(within(card).getByText("С1 · серия 7 из 28")).toBeInTheDocument();
  });

  it("добавляет, правит и удаляет цитаты позиции", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Открыть: Сталкер" }));
    const dialog = await screen.findByRole("dialog", { name: "Сталкер" });
    expect(within(dialog).getByRole("tab", { name: "Сведения" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.click(within(dialog).getByRole("tab", { name: "Цитаты" }));
    const quotes = within(dialog).getByRole("region", { name: "Цитаты" });
    expect(within(quotes).getByText(/Цитат пока нет/)).toBeInTheDocument();

    await user.type(within(quotes).getByLabelText("Цитата"), "Пусть исполнится то, что задумано");
    await user.type(within(quotes).getByLabelText("Источник"), "Писатель");
    await user.click(within(quotes).getByRole("button", { name: "Добавить цитату" }));
    const first = await within(quotes).findByRole("listitem", { name: "Цитата 1" });
    expect(first).toHaveTextContent("— Писатель");
    const stored = () => trackerItems().find((item) => item.title === "Сталкер")?.quotes ?? [];
    expect(stored()).toMatchObject([
      { text: "Пусть исполнится то, что задумано", source: "Писатель" },
    ]);
    // Цитата сохраняется сразу: форма позиции не отправлялась и не закрылась
    expect(dialog).toBeInTheDocument();

    await user.click(within(first).getByRole("button", { name: "Изменить: Цитата 1" }));
    const editing = within(quotes).getByRole("listitem", { name: "Цитата 1" });
    const source = within(editing).getByLabelText("Источник");
    await user.clear(source);
    await user.type(source, "Сталкер");
    await user.click(within(editing).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(stored()[0]?.source).toBe("Сталкер"));

    await user.click(await within(quotes).findByRole("button", { name: "Удалить: Цитата 1" }));
    await waitFor(() => expect(stored()).toHaveLength(0));
    expect(await within(quotes).findByText(/Цитат пока нет/)).toBeInTheDocument();
  });

  it("хранит заметки в одном поле на своей вкладке", async () => {
    const user = userEvent.setup();
    const before = "Леша похож на персонажа «Бесов»";
    resetTracker([mockItem({ kind: "book", title: "Братья Карамазовы", comment: before })]);
    renderApp(withAllStatuses("/tracker/books"));
    const comment = () => trackerItems()[0]?.comment;
    await user.click(await screen.findByRole("button", { name: "Открыть: Братья Карамазовы" }));
    const dialog = await screen.findByRole("dialog", { name: "Братья Карамазовы" });
    expect(within(dialog).getAllByLabelText(/Мысли|Заметк/, { selector: "textarea" })).toHaveLength(
      1,
    );
    await user.click(within(dialog).getByRole("tab", { name: "Заметки" }));

    // Уже написанное на месте, новое дописывается и сохраняется само
    const notes = within(dialog).getByRole("textbox", { name: "Заметки" });
    expect(notes).toHaveValue(before);
    await user.type(notes, " Вода повсюду");
    await waitFor(() => expect(comment()).toBe(`${before} Вода повсюду`));
    expect(within(dialog).queryByRole("region", { name: "Отдельные заметки" })).toBeNull();
  });

  it("показывает, правит и удаляет отдельные заметки прежней версии", async () => {
    const user = userEvent.setup();
    const note = {
      id_: crypto.randomUUID(),
      text: "Вода повсюду",
      position: 0,
      created_at: "2026-01-01T00:00:00Z",
    };
    resetTracker([mockItem({ kind: "movie", title: "Солярис", notes: [note] })]);
    renderApp(withAllStatuses("/tracker/movies"));
    await user.click(await screen.findByRole("button", { name: "Открыть: Солярис" }));
    const dialog = await screen.findByRole("dialog", { name: "Солярис" });
    await user.click(within(dialog).getByRole("tab", { name: "Заметки" }));
    const notes = within(dialog).getByRole("region", { name: "Отдельные заметки" });
    const stored = () => trackerItems()[0]?.notes ?? [];

    await user.click(within(notes).getByRole("button", { name: "Изменить: Заметка 1" }));
    await user.type(within(notes).getByLabelText("Заметка"), " и огонь");
    server.use(
      http.patch(
        apiUrl("/tracker/notes/:id"),
        () => HttpResponse.json({ detail: "Нет связи с базой" }, { status: 503 }),
        { once: true },
      ),
    );
    await user.click(within(notes).getByRole("button", { name: "Сохранить" }));
    // Сбой не теряет набранное: повтор сохраняет его
    expect(await screen.findByText("Нет связи с базой")).toBeInTheDocument();
    expect(within(notes).getByLabelText("Заметка")).toHaveValue("Вода повсюду и огонь");
    await user.click(within(notes).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(stored()[0]?.text).toBe("Вода повсюду и огонь"));

    await user.click(await within(notes).findByRole("button", { name: "Удалить: Заметка 1" }));
    await waitFor(() => expect(stored()).toHaveLength(0));
    await waitFor(() =>
      expect(within(dialog).queryByRole("region", { name: "Отдельные заметки" })).toBeNull(),
    );
  });

  it("перечитывает книгу и показывает прошлый раз целиком", async () => {
    const user = userEvent.setup();
    const publicationId = crypto.randomUUID();
    resetPublications([mockPublication({ id_: publicationId })]);
    resetTracker([
      mockItem({
        kind: "book",
        title: "Мастер и Маргарита",
        status: "completed",
        rating: 7,
        comment: "Местами затянуто",
        progress: 480,
        progress_total: 480,
        url: "https://example.com/master",
        recommended_by: "Мама",
        started_at: "2020-01-10",
        finished_at: "2020-02-01",
        diary_entry_id: crypto.randomUUID(),
        publication_id: publicationId,
      }),
    ]);
    renderApp(withAllStatuses("/tracker/books"));
    const card = await screen.findByRole("listitem", { name: "Мастер и Маргарита" });
    await user.click(within(card).getByRole("button", { name: "Перечитать: Мастер и Маргарита" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Перечитать?" });
    await user.click(within(confirm).getByRole("button", { name: "Перечитать" }));

    const versions = await within(card).findByRole("button", {
      name: "Какой раз показать: Сейчас",
    });
    expect(within(card).getByText("Читаю")).toBeInTheDocument();
    const stored = () => trackerItems()[0];
    expect(stored()).toMatchObject({
      status: "in_progress",
      started_at: MOCK_TODAY,
      finished_at: null,
      comment: null,
      progress: null,
      diary_entry_id: null,
      publication_id: null,
      rating: 7,
    });
    expect(stored()?.passes).toMatchObject([
      { status: "completed", comment: "Местами затянуто", publication_id: publicationId },
    ]);

    // Карточка переключается на прошлый раз: его итог, дата и пост, без действий нынешнего
    await user.click(versions);
    const menu = await screen.findByRole("menu");
    // Пункт прошлого раза с приметами: дата окончания и оценка
    expect(within(menu).getByRole("menuitemradio", { name: /^Раз 1/ })).toHaveTextContent(
      "Раз 11 февраля 20207",
    );
    expect(within(menu).getByRole("menuitemradio", { name: "Сейчас" })).toBeChecked();
    await user.click(within(menu).getByRole("menuitemradio", { name: /^Раз 1/ }));
    expect(
      within(card).getByRole("button", { name: "Какой раз показать: Раз 1" }),
    ).toBeInTheDocument();
    expect(within(card).getByText("Прочитала 1 февраля 2020")).toBeInTheDocument();
    expect(within(card).getByLabelText("Есть запись в дневнике")).toBeInTheDocument();
    expect(
      within(card).getByRole("link", { name: "Открыть заготовку поста: Мастер и Маргарита" }),
    ).toHaveAttribute("href", `/publications/${publicationId}`);
    expect(
      within(card).queryByRole("button", { name: "Прочитала: Мастер и Маргарита" }),
    ).not.toBeInTheDocument();

    // Окно открывается на выбранном разе: поля того раза и только для просмотра
    await user.click(within(card).getByRole("button", { name: "Открыть: Мастер и Маргарита" }));
    const dialog = await screen.findByRole("dialog", { name: "Мастер и Маргарита" });
    const dialogVersions = within(dialog).getByRole("button", {
      name: "Какой раз показать: Раз 1",
    });
    expect(within(dialog).getByText("Прошлый раз — только просмотр")).toBeInTheDocument();
    const comment = within(dialog).getByRole("textbox", { name: "Заметки" });
    expect(comment).toHaveValue("Местами затянуто");
    expect(comment).toBeDisabled();
    expect(within(dialog).getByLabelText("Кто посоветовал")).toHaveValue("Мама");
    expect(within(dialog).getByRole("radio", { name: "Оценка 7" })).toBeDisabled();
    expect(within(dialog).getByRole("link", { name: "Пост этого раза" })).toHaveAttribute(
      "href",
      `/publications/${publicationId}`,
    );
    expect(within(dialog).queryByRole("region", { name: "Цитаты" })).not.toBeInTheDocument();

    // «Сейчас» возвращает обычную правку нынешнего раза
    await user.click(dialogVersions);
    await user.click(await screen.findByRole("menuitemradio", { name: "Сейчас" }));
    await user.click(within(dialog).getByRole("tab", { name: "Заметки" }));
    const current = within(dialog).getByRole("textbox", { name: "Заметки" });
    expect(current).toHaveValue("");
    expect(current).toBeEnabled();
    expect(within(dialog).getByRole("region", { name: "Цитаты" })).toBeInTheDocument();
    expect(stored()?.passes[0]?.comment).toBe("Местами затянуто");
  });

  it("отправляет отдельную цитату в дневник и снова предлагает её после удаления записи", async () => {
    const user = userEvent.setup();
    const quote = (text: string, diaryEntryId: string | null, position: number) => ({
      id_: crypto.randomUUID(),
      text,
      source: null,
      diary_entry_id: diaryEntryId,
      position,
      created_at: "2026-01-01T00:00:00Z",
    });
    const picnic = mockItem({
      kind: "book",
      title: "Пикник на обочине",
      status: "in_progress",
      quotes: [quote("Счастье для всех, даром", null, 0), quote("Зона", "entry-zone", 1)],
    });
    resetTracker([picnic]);
    deleteMockDiaryEntry("entry-zone");
    renderApp("/tracker/books?status=all");
    await user.click(await screen.findByRole("button", { name: "Открыть: Пикник на обочине" }));
    const dialog = await screen.findByRole("dialog", { name: "Пикник на обочине" });
    const quotes = within(dialog).getByRole("region", { name: "Цитаты" });
    const stored = () =>
      trackerItems().find((item) => item.title === "Пикник на обочине")?.quotes ?? [];

    // Запись второй цитаты удалили в дневнике: сверка при открытии вернула ей кнопку
    await waitFor(() => expect(stored()[1]?.diary_entry_id).toBeNull());
    expect(
      await within(quotes).findByRole("button", { name: "В дневник: Цитата 2" }),
    ).toBeInTheDocument();

    // Позиция ещё не прочитана, но цитату записать уже можно
    await user.click(within(quotes).getByRole("button", { name: "В дневник: Цитата 1" }));
    await waitFor(() => expect(stored()[0]?.diary_entry_id).toBeTruthy());
    expect(await screen.findByText("Цитата добавлена в дневник")).toBeInTheDocument();
    expect(
      await within(quotes).findByRole("img", { name: "Есть запись в дневнике: Цитата 1" }),
    ).toBeInTheDocument();
    expect(
      within(quotes).queryByRole("button", { name: "В дневник: Цитата 1" }),
    ).not.toBeInTheDocument();
    expect(trackerItems()[0]?.diary_entry_id).toBeNull();
  });

  it("не предлагает отправить цитату в дневник без подключённого дневника", async () => {
    const user = userEvent.setup();
    const quoted = mockItem({
      kind: "movie",
      title: "Солярис",
      quotes: [
        {
          id_: crypto.randomUUID(),
          text: "Человеку нужен человек",
          source: null,
          diary_entry_id: null,
          position: 0,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    resetTracker([quoted], { diary: false });
    renderApp("/tracker/movies?status=all");
    await user.click(await screen.findByRole("button", { name: "Открыть: Солярис" }));
    const dialog = await screen.findByRole("dialog", { name: "Солярис" });
    const row = await within(dialog).findByRole("listitem", { name: "Цитата 1" });
    expect(within(row).getByRole("button", { name: "Копировать: Цитата 1" })).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: /В дневник/ })).not.toBeInTheDocument();
  });

  it("не сохраняет поле с ошибкой и досохраняет правку при закрытии окна", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Открыть: Сталкер" }));
    const dialog = await screen.findByRole("dialog", { name: "Сталкер" });
    const stalker = () => trackerItems().find((item) => item.title === "Сталкер");

    await user.clear(within(dialog).getByLabelText("Год"));
    await user.type(within(dialog).getByLabelText("Год"), "19");
    expect(
      await within(dialog).findByText("Исправь поля, пока не сохраняется"),
    ).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Год"), "80");
    await waitFor(() => expect(stalker()?.year).toBe(1980));

    // Закрыть раньше паузы во вводе: правка не теряется
    await user.click(within(dialog).getByRole("tab", { name: "Заметки" }));
    await user.type(within(dialog).getByRole("textbox", { name: "Заметки" }), " Ещё раз.");
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(stalker()?.comment).toMatch(/Ещё раз\.$/));
  });

  it("делает выбранный кадр обложкой карточки", async () => {
    const user = userEvent.setup();
    resetTracker([
      mockItem({
        kind: "movie",
        title: "Солярис",
        images: [mockImage("Океан"), { ...mockImage("Станция"), position: 1 }],
      }),
    ]);
    renderApp(withAllStatuses("/tracker/movies"));
    await user.click(await screen.findByRole("button", { name: "Открыть: Солярис" }));
    const dialog = await screen.findByRole("dialog", { name: "Солярис" });
    const frames = within(dialog).getAllByRole("listitem");
    // У первого кадра метка, а не кнопка: он уже обложка
    expect(within(frames[0] as HTMLElement).getByText("Обложка")).toBeInTheDocument();
    expect(
      within(frames[0] as HTMLElement).queryByRole("button", { name: "Сделать обложкой" }),
    ).not.toBeInTheDocument();

    await user.click(
      within(frames[1] as HTMLElement).getByRole("button", { name: "Сделать обложкой" }),
    );
    await waitFor(() =>
      expect(
        trackerItems()
          .find((item) => item.title === "Солярис")
          ?.images.map((image) => [image.caption, image.position]),
      ).toEqual([
        ["Станция", 0],
        ["Океан", 1],
      ]),
    );
    await waitFor(() =>
      expect(within(dialog).getAllByRole("img")[0]).toHaveAttribute("alt", "Станция"),
    );
  });

  it("удаляет кадр, начинает и удаляет фильм", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Открыть: Сталкер" }));
    const dialog = await screen.findByRole("dialog", { name: "Сталкер" });
    await user.click(within(dialog).getByRole("button", { name: "Удалить кадр" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Сталкер")?.images).toHaveLength(0),
    );
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));

    await user.click(screen.getByRole("button", { name: "Смотрю: Зеркало" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Зеркало")).toMatchObject({
        status: "in_progress",
        started_at: MOCK_TODAY,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Удалить: Зеркало" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() =>
      expect(trackerItems().some((item) => item.title === "Зеркало")).toBe(false),
    );
  });

  it("не закрывает окно, открытое сразу после ввода в поиск", async () => {
    const { user } = open();
    await screen.findByRole("listitem", { name: "Зеркало" });
    const searched: string[] = [];
    server.events.on("response:mocked", ({ request }) => {
      const query = new URL(request.url).searchParams.get("search");
      if (query) searched.push(query);
    });
    // Отбор «Сталкер» убирает карточку «Зеркало» из списка, когда окно уже открыто
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "Сталкер");
    await user.click(screen.getByRole("button", { name: "Открыть: Зеркало" }));

    await waitFor(() => expect(searched).toContain("Сталкер"));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Открыть: Зеркало", hidden: true })).toBeNull(),
    );
    const dialog = screen.getByRole("dialog", { name: "Зеркало" });
    await user.type(within(dialog).getByLabelText("Кто посоветовал"), "Аня");
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    await waitFor(() =>
      expect(trackerItems().find((item) => item.title === "Зеркало")?.recommended_by).toBe("Аня"),
    );
  });

  it("не закрывает окно, если после правки позиция не подходит под отбор", async () => {
    resetTracker([frieren]);
    const { user } = renderApp("/tracker/shows?status=in_progress");
    await user.click(await screen.findByRole("button", { name: "Открыть: Фрирен" }));
    const dialog = screen.getByRole("dialog", { name: "Фрирен" });
    await user.selectOptions(within(dialog).getByLabelText("Статус"), "Посмотрела");
    await waitFor(
      () =>
        expect(screen.queryByRole("button", { name: "Открыть: Фрирен", hidden: true })).toBeNull(),
      { timeout: 3000 },
    );

    // Окно живое: новая цитата видна в нём, хотя карточки в списке уже нет
    await user.click(within(dialog).getByRole("tab", { name: "Цитаты" }));
    await user.type(within(dialog).getByLabelText("Цитата"), "Пойдём");
    await user.click(within(dialog).getByRole("button", { name: "Добавить цитату" }));
    expect(await within(dialog).findByRole("tab", { name: "Цитаты (1)" })).toBeVisible();
  });

  it("ищет, сортирует и сбрасывает отбор по автору", async () => {
    const user = userEvent.setup();
    open("/tracker/movies?creator=Андрей Тарковский");
    const chosen = { name: "Топ режиссёров: Андрей Тарковский" };
    expect(await screen.findByRole("button", chosen)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Очистить отбор" }));
    await waitFor(() => expect(screen.queryByRole("button", chosen)).not.toBeInTheDocument());
    await user.selectOptions(screen.getByLabelText("Сортировка"), "По названию");
    const cards = await screen.findAllByRole("listitem", { name: /Зеркало|Сталкер/ });
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual(["Зеркало", "Сталкер"]);
    await user.type(screen.getByLabelText("Поиск"), "стал");
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Зеркало" })).not.toBeInTheDocument(),
    );
  });

  it("сообщает об ошибке сохранения", async () => {
    server.use(
      http.patch(apiUrl("/tracker/items/:id"), () =>
        HttpResponse.json({ detail: "Нельзя сохранить" }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "Смотрю: Зеркало" }));
    expect(await screen.findByText("Нельзя сохранить")).toBeInTheDocument();
  });

  it("не создаёт дубль, если кадр при добавлении не загрузился", async () => {
    server.use(
      http.post(apiUrl("/tracker/items/:id/images"), () =>
        HttpResponse.json({ detail: "Файл слишком большой" }, { status: 400 }),
      ),
    );
    const user = userEvent.setup();
    open("/tracker/movies");
    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить: Кино" });
    await user.type(within(dialog).getByLabelText("Название"), "Солярис");
    await user.upload(
      within(dialog).getByLabelText("Добавить кадры"),
      new File(["кадр"], "frame.png", { type: "image/png" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    expect(
      await screen.findByText("Не загрузились кадры: 1. Добавь их в правке"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Добавить: Кино" })).not.toBeInTheDocument();
    expect(trackerItems().filter((item) => item.title === "Солярис")).toHaveLength(1);
  });

  it("сообщает об ошибке загрузки", async () => {
    server.use(
      http.get(apiUrl("/tracker/items"), () =>
        HttpResponse.json({ detail: "Tracker недоступен" }, { status: 400 }),
      ),
    );
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Tracker недоступен");
  });
});
