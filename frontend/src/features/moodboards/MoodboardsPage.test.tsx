import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { diaryEntries, mockEntry, mockPhoto, resetDiary } from "@/mocks/diary";
import {
  boardsIn,
  mockBoard,
  mockFolder,
  resetMoodboards,
  storedBoards,
  storedFolders,
} from "@/mocks/moodboards";
import { mockItem, resetTracker } from "@/mocks/tracker";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { boardsWord, titleFromFile } from "./options";
import { recentMoodboards } from "./sharedImages";

const novels = mockFolder({ title: "Достоевский" });
const games = mockFolder({ title: "Мор", position: 1 });
const stavrogin = mockBoard({ title: "Ставрогин", folder_id: novels.id_ });
const ivan = mockBoard({ title: "Иван Карамазов", folder_id: novels.id_, position: 1 });
const oblomov = mockBoard({ title: "Обломов", made_on: "2026-12-25" });

function open(path = "/moodboards") {
  resetMoodboards([stavrogin, ivan, oblomov], [novels, games]);
  return renderApp(path);
}

function picture(name: string, content = name) {
  return new File([content], name, { type: "image/png" });
}

const titles = (boards: ReadonlyArray<{ title: string }>) => boards.map(({ title }) => title);

/** Перетащить карточку: jsdom не знает DataTransfer, поэтому данные хранит карта */
function dragTo(source: HTMLElement, target: HTMLElement) {
  const data = new Map<string, string>();
  const dataTransfer = {
    setData: (type: string, value: string) => data.set(type, value),
    getData: (type: string) => data.get(type) ?? "",
    get types() {
      return [...data.keys()];
    },
    files: [],
    effectAllowed: "",
    dropEffect: "",
  };
  for (const [element, name] of [
    [source, "dragStart"],
    [target, "dragOver"],
    [target, "drop"],
  ] as const) {
    const event = createEvent[name](element);
    Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
    fireEvent(element, event);
  }
}

describe("подписи мудбордов", () => {
  it("склоняет слово и делает название из имени файла", () => {
    expect([1, 3, 5, 12, 21].map(boardsWord)).toEqual([
      "мудборд",
      "мудборда",
      "мудбордов",
      "мудбордов",
      "мудборд",
    ]);
    expect(titleFromFile("Иван_Карамазов.v2.png")).toBe("Иван Карамазов.v2");
    expect(titleFromFile(".png")).toBe("Мудборд");
  });
});

describe("папки", () => {
  it("показывает папки со счётчиками и мудборды без папки", async () => {
    open();
    const folders = await screen.findByRole("list", { name: "Папки" });
    expect(within(folders).getByRole("link", { name: /Достоевский\s*2 мудборда/ })).toBeVisible();
    expect(within(folders).getByRole("link", { name: /Мор\s*0 мудбордов/ })).toBeVisible();
    const unfiled = screen.getByRole("region", { name: "Без папки" });
    expect(await within(unfiled).findByRole("listitem", { name: "Обломов" })).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "Ставрогин" })).toBeNull();
  });

  it("создаёт, переставляет и удаляет папку, а мудборды остаются", async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole("button", { name: "Новая папка" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая папка" });
    await user.click(within(dialog).getByRole("button", { name: "Создать" }));
    expect(await within(dialog).findByText("Обязательное поле")).toBeVisible();
    await user.type(within(dialog).getByLabelText("Название"), "Толстой");
    await user.click(within(dialog).getByRole("button", { name: "Создать" }));

    await user.click(await screen.findByRole("button", { name: "Папка раньше: Толстой" }));
    await waitFor(() => expect(titles(storedFolders())).toEqual(["Достоевский", "Толстой", "Мор"]));

    await user.click(screen.getByRole("link", { name: /Достоевский/ }));
    await user.click(await screen.findByRole("button", { name: "Удалить папку" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/moodboards"));
    expect(titles(boardsIn(null))).toEqual(["Обломов", "Ставрогин", "Иван Карамазов"]);
  });

  it("связывает папку с позицией трекера и отвязывает", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    const { user } = open(`/moodboards/${novels.id_}`);
    await user.click(await screen.findByRole("button", { name: "Изменить папку" }));
    let dialog = await screen.findByRole("dialog", { name: "Папка" });
    await user.type(await within(dialog).findByLabelText("Из трекера"), "Бес");
    await user.click(await within(dialog).findByRole("button", { name: /Бесы/ }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByRole("link", { name: "Бесы" })).toHaveAttribute(
      "href",
      `/tracker?item=${demons.id_}`,
    );

    await user.click(screen.getByRole("link", { name: "Все папки" }));
    const card = await screen.findByRole("listitem", { name: "Достоевский" });
    expect(await within(card).findByRole("link", { name: "Бесы" })).toBeVisible();

    await user.click(within(card).getByRole("link", { name: /^Достоевский/ }));
    await user.click(await screen.findByRole("button", { name: "Изменить папку" }));
    dialog = await screen.findByRole("dialog", { name: "Папка" });
    await user.click(await within(dialog).findByRole("button", { name: /Убрать|Отвязать/ }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(storedFolders().find(({ id_ }) => id_ === novels.id_)?.tracker_item_id).toBeNull(),
    );
  });

  it("объясняет, что папки по ссылке нет", async () => {
    open(`/moodboards/${crypto.randomUUID()}`);
    expect(await screen.findByText(/Такой папки нет/)).toBeVisible();
  });

  it("зовёт добавить первый мудборд", async () => {
    renderApp("/moodboards");
    expect(await screen.findByText(/Здесь живут мудборды/)).toBeVisible();
  });
});

describe("мудборды", () => {
  it("меняет порядок стрелками и перетаскиванием", async () => {
    const { user } = open(`/moodboards/${novels.id_}`);
    await user.click(await screen.findByRole("button", { name: "Позже: Ставрогин" }));
    await waitFor(() =>
      expect(titles(boardsIn(novels.id_))).toEqual(["Иван Карамазов", "Ставрогин"]),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Позже: Ставрогин" })).toBeDisabled(),
    );

    dragTo(
      screen.getByRole("listitem", { name: "Ставрогин" }),
      screen.getByRole("listitem", { name: "Иван Карамазов" }),
    );
    await waitFor(() =>
      expect(titles(boardsIn(novels.id_))).toEqual(["Ставрогин", "Иван Карамазов"]),
    );
  });

  it("перетаскивается в папку", async () => {
    open();
    dragTo(
      await screen.findByRole("listitem", { name: "Обломов" }),
      screen.getByRole("listitem", { name: "Мор" }),
    );
    await waitFor(() => expect(titles(boardsIn(games.id_))).toEqual(["Обломов"]));
  });

  it("ищет по всем папкам и не даёт менять порядок в результатах", async () => {
    const { user } = open();
    await user.type(await screen.findByLabelText("Поиск по мудбордам"), "ставр");
    expect(await screen.findByRole("listitem", { name: "Ставрогин" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Позже: Ставрогин" })).toBeNull();
    await user.type(screen.getByLabelText("Поиск по мудбордам"), "zzz");
    await user.click(await screen.findByRole("button", { name: /Сбросить/ }));
    expect(await screen.findByRole("list", { name: "Папки" })).toBeVisible();
  });

  it("добавляет несколько картинок в новую папку и сообщает о дубле", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Добавить мудборды" }));
    const dialog = await screen.findByRole("dialog", { name: "Новые мудборды" });
    await user.upload(within(dialog).getByLabelText("Выбрать картинки"), [
      picture("Долохов.png"),
      picture("Копия.png", "Долохов.png"),
    ]);
    const title = within(dialog).getByLabelText("Название: Долохов.png");
    await user.clear(title);
    expect(within(dialog).getByRole("button", { name: "Добавить" })).toBeDisabled();
    await user.type(title, "Фёдор Долохов");
    await user.selectOptions(within(dialog).getByLabelText("Папка"), "Новая папка…");
    await user.type(within(dialog).getByLabelText("Название новой папки"), "Толстой");
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    expect(await screen.findByText("Добавлено мудбордов: 1")).toBeInTheDocument();
    expect(screen.getByText("Уже были среди мудбордов: 1")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const folder = storedFolders().find((item) => item.title === "Толстой");
    expect(titles(boardsIn(folder?.id_ ?? ""))).toEqual(["Фёдор Долохов"]);
  });

  it("связывает мудборд с позицией трекера и показывает ссылку на неё", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    const { user } = open(`/moodboards/${novels.id_}`);
    await user.click(await screen.findByRole("button", { name: "Изменить: Ставрогин" }));
    const dialog = await screen.findByRole("dialog", { name: "Мудборд" });
    await user.type(await within(dialog).findByLabelText("Из трекера"), "Бес");
    await user.click(await within(dialog).findByRole("button", { name: /Бесы/ }));
    expect(await within(dialog).findByText("Бесы · Книга")).toBeVisible();
    await user.type(within(dialog).getByLabelText("Заметки"), "Маска");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    const card = await screen.findByRole("listitem", { name: "Ставрогин" });
    expect(await within(card).findByRole("link", { name: "Бесы" })).toHaveAttribute(
      "href",
      `/tracker?item=${demons.id_}`,
    );
    const saved = storedBoards().find((board) => board.id_ === stavrogin.id_);
    expect(saved).toMatchObject({
      notes: "Маска",
      tracker_item_id: demons.id_,
      folder_id: novels.id_,
      position: 0,
    });
  });

  it("удаляет мудборд после подтверждения", async () => {
    const { user } = open();
    await user.click(await screen.findByRole("button", { name: "Удалить: Обломов" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(boardsIn(null)).toEqual([]));
  });

  it("даёт сдвинуть последний загруженный мудборд, если дальше есть ещё", async () => {
    server.use(
      http.get(apiUrl("/moodboards/boards"), () =>
        HttpResponse.json({ items: [oblomov], next_cursor: "дальше" }),
      ),
    );
    open();
    expect(await screen.findByRole("button", { name: "Позже: Обломов" })).toBeEnabled();
  });

  it("не открывает окно добавления вставкой поверх окна правки", async () => {
    const { user } = open();
    const paste = () =>
      fireEvent.paste(document.body, {
        clipboardData: { files: [picture("a.png")], types: ["Files"], items: [] },
      });
    await user.click(await screen.findByRole("button", { name: "Изменить: Обломов" }));
    const dialog = await screen.findByRole("dialog", { name: "Мудборд" });
    paste();
    expect(screen.queryByRole("dialog", { name: "Новые мудборды" })).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    paste();
    expect(await screen.findByRole("dialog", { name: "Новые мудборды" })).toBeVisible();
  });

  it("читает связанные позиции трекера одним запросом", async () => {
    const items = [
      mockItem({ title: "Бесы", kind: "book" }),
      mockItem({ title: "Идиот", kind: "book" }),
    ];
    resetTracker(items);
    resetMoodboards(
      items.map((item, position) =>
        mockBoard({ title: `Доска ${position}`, position, tracker_item_id: item.id_ }),
      ),
    );
    const requests: string[] = [];
    server.events.on("request:start", ({ request }) => {
      if (request.url.includes("/tracker/items")) {
        requests.push(request.url);
      }
    });
    renderApp("/moodboards");
    expect(await screen.findByRole("link", { name: "Бесы" })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Идиот" })).toBeVisible();
    server.events.removeAllListeners();
    expect(requests).toHaveLength(1);
  });

  it("отдаёт картинки другим разделам с названием папки", async () => {
    resetMoodboards([stavrogin, oblomov], [novels]);
    expect((await recentMoodboards()).map(({ caption, labels }) => ({ caption, labels }))).toEqual([
      { caption: "Обломов", labels: [] },
      { caption: "Ставрогин", labels: ["Достоевский"] },
    ]);
  });
});

describe("вкладка дневника", () => {
  it("заменяет пункт меню, а прежний адрес папки ведёт на неё", async () => {
    const { router } = open(`/moodboards/${novels.id_}`);
    expect(await screen.findByRole("listitem", { name: "Ставрогин" })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/diary/moodboards/${novels.id_}`);
    const sidebar = screen.getByRole("complementary");
    expect(within(sidebar).queryByRole("link", { name: "Мудборды" })).toBeNull();
  });

  it("открывает папку и возвращается, не покидая дневник", async () => {
    const { user, router } = open("/diary");
    const tabs = await screen.findByRole("navigation", { name: "Вид дневника" });
    await user.click(await within(tabs).findByRole("link", { name: "Мудборды" }));
    expect(await screen.findByRole("listitem", { name: "Обломов" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Добавить мудборды" })).toBeVisible();

    await user.click(screen.getByRole("link", { name: /^Достоевский/ }));
    expect(await screen.findByRole("listitem", { name: "Ставрогин" })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/diary/moodboards/${novels.id_}`);
    expect(screen.getByRole("navigation", { name: "Вид дневника" })).toBeVisible();
    await user.click(screen.getByRole("link", { name: "Все папки" }));
    expect(router.state.location.pathname).toBe("/diary/moodboards");
  });
});

describe("мудборды в трекере", () => {
  it("ведёт из окна позиции в папки её мудбордов без повторов", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    const linked = { tracker_item_id: demons.id_ };
    resetTracker([demons]);
    resetMoodboards(
      [
        { ...stavrogin, ...linked },
        { ...ivan, ...linked },
        mockBoard({ title: "Бакалавр", folder_id: games.id_, ...linked }),
        { ...oblomov, ...linked },
      ],
      [{ ...novels, ...linked }, games],
    );
    const { user, router } = renderApp(`/tracker/books?item=${demons.id_}`);
    const links = await screen.findByRole("navigation", { name: "Мудборды позиции" });
    expect(
      within(links)
        .getAllByRole("link")
        .map((link) => [link.textContent, link.getAttribute("href")]),
    ).toEqual([
      ["Достоевский", `/moodboards/${novels.id_}`],
      // Сама папка с позицией не связана: ссылку даёт её мудборд
      ["Мор", `/moodboards/${games.id_}`],
      ["Без папки", "/moodboards"],
    ]);
    await user.click(within(links).getByRole("link", { name: "Достоевский" }));
    expect(await screen.findByRole("listitem", { name: "Ставрогин" })).toBeVisible();
    expect(router.state.location.pathname).toBe(`/diary/moodboards/${novels.id_}`);
  });

  it("показывает ссылку на связанную папку, даже если в ней нет мудбордов позиции", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    resetMoodboards([oblomov], [{ ...novels, tracker_item_id: demons.id_ }, games]);
    renderApp(`/tracker/books?item=${demons.id_}`);
    const links = await screen.findByRole("navigation", { name: "Мудборды позиции" });
    expect(within(links).getAllByRole("link")).toHaveLength(1);
    expect(within(links).getByRole("link", { name: "Достоевский" })).toBeVisible();
  });

  it("не показывает ссылок у позиции без мудбордов", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    resetMoodboards([stavrogin, oblomov], [novels]);
    // Папки уже загружены страницей мудбордов, поэтому ссылкам не хватает только мудбордов позиции
    const { user, router } = renderApp("/moodboards");
    expect(await screen.findByRole("link", { name: /^Достоевский/ })).toBeVisible();
    await act(() => router.navigate(`/tracker/books?item=${demons.id_}`));
    await user.click(await screen.findByRole("tab", { name: /Кадры/ }));
    // Раздел «Мудборды» появляется после ответа о них, значит, и ссылки уже решены
    expect(await screen.findByRole("region", { name: "Мудборды" })).toBeVisible();
    expect(screen.queryByRole("navigation", { name: "Мудборды позиции" })).toBeNull();
  });

  /** Первая страница мудбордов позиции — «Ставрогин», за следующей отвечает nextPage */
  function openPaged(nextPage: () => Response) {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    resetMoodboards([], [novels, games]);
    const cursors: Array<string | null> = [];
    server.use(
      http.get(apiUrl("/moodboards/boards"), ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return cursor
          ? nextPage()
          : HttpResponse.json({ items: [stavrogin], next_cursor: "дальше" });
      }),
    );
    return { ...renderApp(`/tracker/books?item=${demons.id_}`), cursors };
  }

  it("учитывает папки мудбордов со следующих страниц", async () => {
    const bachelor = mockBoard({ title: "Бакалавр", folder_id: games.id_ });
    const { cursors } = openPaged(() =>
      HttpResponse.json({ items: [bachelor], next_cursor: null }),
    );
    const links = await screen.findByRole("navigation", { name: "Мудборды позиции" });
    expect(await within(links).findByRole("link", { name: "Мор" })).toBeVisible();
    expect(within(links).getByRole("link", { name: "Достоевский" })).toBeVisible();
    expect(cursors).toEqual([null, "дальше"]);
  });

  it("сохраняет ссылки и мудборды, если следующая страница не загрузилась", async () => {
    const { user, cursors } = openPaged(() =>
      HttpResponse.json({ detail: "Нет страницы" }, { status: 404 }),
    );
    await waitFor(() => expect(cursors).toEqual([null, "дальше"]));
    await user.click(await screen.findByRole("tab", { name: /Кадры/ }));
    const section = await screen.findByRole("region", { name: "Мудборды" });
    expect(within(section).getByText("Ставрогин")).toBeVisible();
    const links = screen.getByRole("navigation", { name: "Мудборды позиции" });
    expect(within(links).getByRole("link", { name: "Достоевский" })).toBeVisible();
    expect(cursors).toHaveLength(2);
  });

  it("ведёт к мудбордам без папки, даже если папки не загрузились", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    resetMoodboards([{ ...oblomov, tracker_item_id: demons.id_ }], [novels]);
    server.use(
      http.get(apiUrl("/moodboards/folders"), () =>
        HttpResponse.json({ detail: "Сбой" }, { status: 404 }),
      ),
    );
    renderApp(`/tracker/books?item=${demons.id_}`);
    const links = await screen.findByRole("navigation", { name: "Мудборды позиции" });
    expect(within(links).getByRole("link", { name: "Без папки" })).toBeVisible();
  });

  it("показывает папку, связанную с позицией", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    resetMoodboards([stavrogin], [{ ...novels, tracker_item_id: demons.id_ }, games]);
    const { user } = renderApp(`/tracker/books?item=${demons.id_}`);
    await user.click(await screen.findByRole("tab", { name: /Кадры/ }));
    const folders = await screen.findByRole("list", { name: "Папки мудбордов" });
    expect(within(folders).getAllByRole("link")).toHaveLength(1);
    expect(
      within(folders).getByRole("link", { name: /^Достоевский\s*1 мудборд$/ }),
    ).toHaveAttribute("href", `/moodboards/${novels.id_}`);
  });

  it("показывает мудборды позиции и добавляет новый со связью", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    resetMoodboards([{ ...stavrogin, tracker_item_id: demons.id_ }, oblomov], [novels]);
    const { user } = renderApp(`/tracker/books?item=${demons.id_}`);
    await user.click(await screen.findByRole("tab", { name: /Кадры/ }));
    const section = await screen.findByRole("region", { name: "Мудборды" });
    expect(within(section).getByText("Ставрогин")).toBeVisible();
    expect(within(section).queryByText("Обломов")).toBeNull();

    await user.upload(within(section).getByLabelText("Добавить мудборд"), picture("новый.png"));
    await waitFor(() =>
      expect(storedBoards().filter((board) => board.tracker_item_id === demons.id_)).toHaveLength(
        2,
      ),
    );
  });
});

describe("повторно добавленная картинка", () => {
  async function addTo(itemId: string) {
    const { user } = renderApp(`/tracker/books?item=${itemId}`);
    await user.click(await screen.findByRole("tab", { name: /Кадры/ }));
    const section = await screen.findByRole("region", { name: "Мудборды" });
    await user.upload(within(section).getByLabelText("Добавить мудборд"), picture("a.png"));
    expect(await screen.findByText("Уже были среди мудбордов: 1")).toBeInTheDocument();
  }

  /** Мудборд с той же картинкой уже есть */
  async function store(trackerItemId?: string) {
    resetMoodboards([]);
    const form = new FormData();
    form.set("file", picture("a.png"));
    form.set("title", "Старый");
    if (trackerItemId) {
      form.set("tracker_item_id", trackerItemId);
    }
    await fetch(new URL(apiUrl("/moodboards/boards"), location.href), {
      method: "POST",
      body: form,
    });
  }

  it("получает связь с позицией, если её не было, и сохраняет название", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    resetTracker([demons]);
    await store();
    await addTo(demons.id_);
    expect(storedBoards()).toMatchObject([{ title: "Старый", tracker_item_id: demons.id_ }]);
  });

  it("не меняет чужую связь и говорит о ней", async () => {
    const demons = mockItem({ title: "Бесы", kind: "book" });
    const idiot = mockItem({ title: "Идиот", kind: "book" });
    resetTracker([demons, idiot]);
    await store(idiot.id_);
    await addTo(demons.id_);
    expect(
      await screen.findByText("«Старый» уже связан с другой позицией трекера"),
    ).toBeInTheDocument();
    expect(storedBoards()).toMatchObject([{ tracker_item_id: idiot.id_ }]);
  });
});

describe("перенос из дневника", () => {
  const first = mockPhoto({ tags: ["эстетика"] });
  const second = mockPhoto({ tags: ["эстетика"], position: 1, caption: "Гаруспик" });
  const clip = mockPhoto({ tags: ["эстетика"], position: 2, content_type: "video/mp4" });

  function openTag() {
    resetMoodboards([]);
    resetDiary([mockEntry({ entry_date: "2026-12-24", photos: [first, second, clip] })]);
    // Содержимое фото в моках зависит от подписи, поэтому картинки разные
    return renderApp("/diary/photos/эстетика");
  }

  const left = () => diaryEntries().flatMap((entry) => entry.photos.map((photo) => photo.id_));

  async function openDialog(user: ReturnType<typeof renderApp>["user"]) {
    await user.click(await screen.findByRole("button", { name: "В мудборды" }));
    return screen.findByRole("dialog", { name: "В мудборды" });
  }

  it("переносит выбранные фото и убирает из дневника только их", async () => {
    const { user } = openTag();
    const dialog = await openDialog(user);
    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
    await user.click(within(dialog).getByLabelText(/^Выбрать: Мудборд от/));
    const title = within(dialog).getByLabelText("Название: Гаруспик");
    await user.type(title, " Бурах");
    await user.click(within(dialog).getByRole("button", { name: "Перенести: 1" }));

    await waitFor(() => expect(left()).toEqual([first.id_, clip.id_]));
    expect(boardsIn(null)).toMatchObject([{ title: "Гаруспик Бурах", made_on: "2026-12-24" }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("копирует, если убирать из дневника не нужно", async () => {
    const { user } = openTag();
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("switch", { name: /Убрать из дневника/ }));
    await user.click(within(dialog).getByRole("button", { name: "Скопировать: 2" }));
    await waitFor(() => expect(boardsIn(null)).toHaveLength(2));
    expect(left()).toHaveLength(3);
  });

  it("оставляет в дневнике дубли, пока не попросят убрать и их", async () => {
    const { user } = openTag();
    let dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("switch", { name: /Убрать из дневника/ }));
    await user.click(within(dialog).getByRole("button", { name: "Скопировать: 2" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Перенести: 2" }));
    const removeKept = await within(dialog).findByRole("switch", { name: /Убрать и дубли/ });
    expect(left()).toHaveLength(3);
    await user.click(removeKept);
    await user.click(within(dialog).getByRole("button", { name: "Перенести: 2" }));
    await waitFor(() => expect(left()).toEqual([clip.id_]));
    expect(storedBoards()).toHaveLength(2);
  });

  it("обрезает длинную подпись в названии и хранит её целиком в заметках", async () => {
    const caption = "я".repeat(400);
    resetMoodboards([]);
    resetDiary([
      mockEntry({ entry_date: "2026-12-24", photos: [mockPhoto({ tags: ["эстетика"], caption })] }),
    ]);
    const { user } = renderApp("/diary/photos/эстетика");
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Перенести: 1" }));
    await waitFor(() => expect(storedBoards()).toHaveLength(1));
    expect(storedBoards()).toMatchObject([{ title: caption.slice(0, 300), notes: caption }]);
  });

  it("не трогает в дневнике фото, которое не сохранилось", async () => {
    server.use(
      http.post(apiUrl("/moodboards/boards"), () =>
        HttpResponse.json({ detail: "Сервис недоступен" }, { status: 503 }),
      ),
    );
    const { user } = openTag();
    const dialog = await openDialog(user);
    await user.click(within(dialog).getByRole("button", { name: "Перенести: 2" }));
    expect(await screen.findByText(/^Гаруспик:/)).toBeVisible();
    expect(left()).toHaveLength(3);
    expect(dialog).toBeVisible();
  });
});
