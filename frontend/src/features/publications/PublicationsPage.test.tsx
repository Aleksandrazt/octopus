import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { mockImage, mockItem, mockPass, resetTracker, trackerItems } from "@/mocks/tracker";
import { delay, http, HttpResponse } from "msw";

import { apiUrl } from "@/mocks/url";
import { server } from "@/test/server";
import {
  mockIllustration,
  mockPublication,
  mockVersions,
  publicationItems,
  resetPublications,
  setSourceTypes,
} from "@/mocks/publications";
import { renderApp } from "@/test/renderApp";

import { diffWords, htmlToPlain } from "./text";

const draft = mockPublication({
  title: "Сталкер",
  text: "<p>Превет! Пересмотрела <b>осенью</b>.</p>",
});
const inWork = mockPublication({ title: "Итоги года", status: "in_progress" });
const published = mockPublication({
  title: "Тихий Дон",
  status: "published",
  post_url: "https://t.me/channel/42",
  published_at: "2026-12-01T10:00:00Z",
  diary_entry_id: crypto.randomUUID(),
});

function open(path = "/publications", options?: Parameters<typeof resetPublications>[1]) {
  resetPublications([draft, inWork, published], options);
  return renderApp(path);
}

/** Запрос мимо открытого редактора, как из другой вкладки браузера */
async function sendElsewhere(method: "PATCH" | "POST", path: string, changes: object) {
  const response = await fetch(new URL(apiUrl(`/publications${path}`), location.origin), {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(changes),
  });
  expect(response.ok).toBe(true);
}

function stored(id: string) {
  return publicationItems().find((item) => item.id_ === id);
}

describe("публикации: текст", () => {
  it("снимает разметку, сохраняя абзацы и строки", () => {
    expect(
      htmlToPlain("<p>Раз <b>два</b></p><ul><li>три</li><li>четыре</li></ul><p>a<br>b</p>"),
    ).toBe("Раз два\nтри\nчетыре\na\nb");
    expect(htmlToPlain("")).toBe("");
  });

  it("сравнивает версии пословно", () => {
    expect(diffWords("превет мир", "привет мир")).toEqual([
      { value: "превет", kind: "removed" },
      { value: "привет", kind: "added" },
      { value: " мир", kind: "same" },
    ]);
  });
});

describe("публикации: список", () => {
  it("показывает незаконченное и выложенное на разных вкладках", async () => {
    const { user } = open();
    expect(await screen.findByRole("listitem", { name: "Сталкер" })).toBeInTheDocument();
    const work = screen.getByRole("listitem", { name: "Итоги года" });
    expect(within(work).getByText("В работе")).toBeInTheDocument();
    expect(screen.getByText("Превет! Пересмотрела осенью.")).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Тихий Дон" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Выложено" }));
    expect(await screen.findByRole("listitem", { name: "Тихий Дон" })).toBeInTheDocument();
    expect(screen.queryByRole("listitem", { name: "Сталкер" })).not.toBeInTheDocument();
  });

  it("на телефоне оставляет у кнопки новой заготовки только значок", async () => {
    open();
    const create = await screen.findByRole("button", { name: "Новая заготовка" });
    expect(create).toHaveAttribute("title", "Новая заготовка");
    expect(within(create).getByText("Новая заготовка")).toHaveClass("hidden", "sm:inline");
  });

  it("создаёт заготовку и открывает её", async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole("button", { name: "Новая заготовка" }));
    await waitFor(() => expect(publicationItems()).toHaveLength(4));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/publications\/.+/));
    expect(await screen.findByRole("textbox", { name: "Текст публикации" })).toBeInTheDocument();
  });

  it("удаляет новую заготовку, если из неё ушли, ничего не написав", async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole("button", { name: "Новая заготовка" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/publications\/.+/));
    const id = router.state.location.pathname.split("/").at(-1) ?? "";
    expect(stored(id)).toBeDefined();

    await user.click(await screen.findByRole("link", { name: "К списку публикаций" }));
    await waitFor(() => expect(stored(id)).toBeUndefined());
    expect(publicationItems()).toHaveLength(3);
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Без названия" })).toBeNull(),
    );
    expect(screen.getByRole("listitem", { name: "Сталкер" })).toBeVisible();
  });

  it("оставляет новую заготовку, если цитату в неё добавили в другой вкладке браузера", async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole("button", { name: "Новая заготовка" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/publications\/.+/));
    const id = router.state.location.pathname.split("/").at(-1) ?? "";
    await screen.findByRole("textbox", { name: "Название" });
    await sendElsewhere("POST", `/${id}/quotes`, { text: "Зона", source: null });
    let checked = false;
    server.events.on("response:mocked", ({ request }) => {
      if (request.method === "GET" && request.url.endsWith(id)) checked = true;
    });

    await user.click(screen.getByRole("link", { name: "К списку публикаций" }));
    await waitFor(() => expect(checked).toBe(true));
    expect(await screen.findByRole("listitem", { name: "Без названия" })).toBeVisible();
    expect(stored(id)?.quotes).toHaveLength(1);
  });

  it("оставляет новую заготовку, если в ней что-то написали", async () => {
    const { user, router } = open();
    await user.click(await screen.findByRole("button", { name: "Новая заготовка" }));
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/publications\/.+/));
    const id = router.state.location.pathname.split("/").at(-1) ?? "";
    await user.type(await screen.findByRole("textbox", { name: "Название" }), "Черновик");

    await user.click(screen.getByRole("link", { name: "К списку публикаций" }));
    await waitFor(() => expect(stored(id)?.title).toBe("Черновик"));
    expect(await screen.findByRole("listitem", { name: "Черновик" })).toBeVisible();
  });

  it("не удаляет пустую публикацию, открытую из списка, а не созданную сейчас", async () => {
    const empty = mockPublication({ title: null, text: "" });
    resetPublications([empty]);
    const { user } = renderApp(`/publications/${empty.id_}`);
    await user.click(await screen.findByRole("link", { name: "К списку публикаций" }));
    expect(await screen.findByText("Пока без текста")).toBeVisible();
    expect(stored(empty.id_)).toBeDefined();
  });

  it("удаляет публикацию после подтверждения", async () => {
    const { user } = open();
    const row = await screen.findByRole("listitem", { name: "Итоги года" });
    await user.click(within(row).getByRole("button", { name: "Удалить: Итоги года" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(stored(inWork.id_)).toBeUndefined());
  });
});

describe("публикации: редактор", () => {
  it("сохраняет заголовок и статус", async () => {
    const { user } = open(`/publications/${draft.id_}`);
    const title = await screen.findByRole("textbox", { name: "Название" });
    await user.clear(title);
    await user.type(title, "Зона");
    await waitFor(() => expect(stored(draft.id_)?.title).toBe("Зона"), { timeout: 3000 });

    await user.selectOptions(screen.getByRole("combobox", { name: "Статус" }), "in_progress");
    await waitFor(() => expect(stored(draft.id_)?.status).toBe("in_progress"));
  });

  it("сохраняет текст редактора после паузы", async () => {
    const { user } = open(`/publications/${inWork.id_}`);
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    // Клик мышью ProseMirror обрабатывает по координатам, которых в jsdom нет
    act(() => editor.focus());
    // Набор по буквам в jsdom под нагрузкой расходится с состоянием ProseMirror и теряет
    // или переставляет буквы. Вставка применяется одной транзакцией и всегда одинакова
    await user.paste("Лучшее");
    await waitFor(() => expect(stored(inWork.id_)?.text).toBe("<p>Лучшее</p>"));
    expect(screen.getByText("1 слово · 6 симв.")).toBeInTheDocument();
  });

  it("показывает несохранённый текст и сохраняет его повтором", async () => {
    server.use(
      http.patch(
        apiUrl("/publications/:id"),
        () => HttpResponse.json({ detail: "База недоступна" }, { status: 500 }),
        { once: true },
      ),
    );
    const { user } = open(`/publications/${inWork.id_}`);
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    act(() => editor.focus());
    await user.paste("Сбой");
    expect(await screen.findByText("Не сохранено")).toBeInTheDocument();
    expect(stored(inWork.id_)?.text).not.toContain("Сбой");

    await user.click(screen.getByRole("button", { name: "Сохранить ещё раз" }));
    await waitFor(() => expect(stored(inWork.id_)?.text).toBe("<p>Сбой</p>"));
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
  });

  it("досохраняет текст при уходе со страницы до паузы", async () => {
    const { user } = open(`/publications/${inWork.id_}`);
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    act(() => editor.focus());
    await user.paste("Ушла");
    await user.click(screen.getByRole("link", { name: "К списку публикаций" }));
    await waitFor(() => expect(stored(inWork.id_)?.text).toBe("<p>Ушла</p>"));
  });

  it("сравнивает сохранённую версию с текущим текстом и возвращает её", async () => {
    const { user } = open(`/publications/${inWork.id_}`);
    await user.click(await screen.findByRole("link", { name: "Версии" }));
    await user.click(await screen.findByRole("button", { name: "Сохранить версию" }));
    await waitFor(() => expect(mockVersions()).toHaveLength(1));

    await user.click(screen.getByRole("link", { name: "Текст" }));
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    act(() => editor.focus());
    await user.paste("Лучшее");
    await waitFor(() => expect(stored(inWork.id_)?.text).toBe("<p>Лучшее</p>"));

    await user.click(screen.getByRole("link", { name: "Версии" }));
    const list = await screen.findByRole("list", { name: "Версии" });
    expect(within(list).getByRole("button", { name: /Авторский текст/ })).toBeInTheDocument();
    const diff = await screen.findByTestId("version-diff");
    expect(within(diff).getByText("Лучшее", { selector: "ins" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Вернуть эту версию" }));
    await waitFor(() => expect(stored(inWork.id_)?.text).toBe(inWork.text));
    await user.click(screen.getByRole("link", { name: "Текст" }));
    expect(await screen.findByRole("textbox", { name: "Текст публикации" })).not.toHaveTextContent(
      "Лучшее",
    );
  });

  it("отмечает пост выложенным со ссылкой и записью в дневнике", async () => {
    const { user } = open(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("button", { name: "Выложено" }));
    const dialog = await screen.findByRole("dialog", { name: "Пост выложен" });
    const link = within(dialog).getByLabelText("Ссылка на пост в Telegram");
    await user.type(link, "t.me/bad");
    expect(within(dialog).getByRole("button", { name: "Отметить выложенным" })).toBeDisabled();
    await user.clear(link);
    await user.type(link, "https://t.me/channel/7");
    await user.click(within(dialog).getByRole("button", { name: "Отметить выложенным" }));

    await waitFor(() =>
      expect(stored(draft.id_)).toMatchObject({
        status: "published",
        post_url: "https://t.me/channel/7",
        diary_entry_id: expect.any(String),
      }),
    );
    const bar = await screen.findByRole("region", { name: "Пост выложен" });
    expect(within(bar).getByRole("link", { name: "Пост" })).toHaveAttribute(
      "href",
      "https://t.me/channel/7",
    );
    expect(within(bar).getByRole("link", { name: "Запись в дневнике" })).toBeInTheDocument();
  });

  it("предлагает добавить в дневник выложенный пост без записи", async () => {
    resetPublications([{ ...published, diary_entry_id: null }]);
    const { user } = renderApp(`/publications/${published.id_}`);
    const bar = await screen.findByRole("region", { name: "Пост выложен" });
    await user.click(await within(bar).findByRole("button", { name: "Добавить в дневник" }));
    expect(await within(bar).findByRole("link", { name: "Запись в дневнике" })).toBeInTheDocument();
  });

  it("добавляет цитату и картинку", async () => {
    const { user } = open(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("link", { name: /Цитаты/ }));
    await user.type(screen.getByLabelText("Цитата"), "Пусть исполнится");
    await user.type(screen.getByLabelText("Источник"), "Сталкер");
    await user.click(screen.getByRole("button", { name: "Добавить цитату" }));
    expect(await screen.findByRole("listitem", { name: "Цитата 1" })).toHaveTextContent(
      "Пусть исполнится— Сталкер",
    );

    await user.click(screen.getByRole("link", { name: /Картинки/ }));
    const file = new File(["png"], "frame.png", { type: "image/png" });
    await user.upload(screen.getByLabelText("Добавить картинки"), file);
    expect(await screen.findByRole("listitem", { name: "Картинка 1" })).toBeInTheDocument();
    expect(stored(draft.id_)?.illustrations).toHaveLength(1);

    // Скриншот из буфера вставляется в любом месте вкладки, перетащенный файл — в зону
    const shot = new File(["shot"], "image.png", { type: "image/png" });
    fireEvent.paste(document.body, {
      clipboardData: { files: [shot], items: [], types: ["Files"] },
    });
    expect(await screen.findByRole("listitem", { name: "Картинка 2" })).toBeInTheDocument();
    const dropped = new File(["drop"], "drop.png", { type: "image/png" });
    fireEvent.drop(screen.getByTestId("file-drop-zone"), {
      dataTransfer: { files: [dropped], items: [], types: ["Files"] },
    });
    expect(await screen.findByRole("listitem", { name: "Картинка 3" })).toBeInTheDocument();
    expect(stored(draft.id_)?.illustrations).toHaveLength(3);
  });
});

describe("публикации из трекера", () => {
  it("создаёт заготовку из карточки и ведёт в неё", async () => {
    resetPublications([]);
    const stalker = mockItem({
      kind: "movie",
      title: "Сталкер",
      status: "completed",
      rating: 10,
      comment: "Пересмотреть осенью",
      quotes: [
        {
          id_: crypto.randomUUID(),
          text: "Пусть исполнится то, что задумано",
          source: "Писатель",
          diary_entry_id: null,
          position: 0,
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    });
    resetTracker([stalker]);
    // Трекер по умолчанию показывает только текущие, а фильм уже просмотрен
    const { user, router } = renderApp("/tracker/movies?status=all");
    const card = await screen.findByRole("listitem", { name: "Сталкер" });
    await user.click(
      await within(card).findByRole("button", { name: "Создать заготовку поста: Сталкер" }),
    );
    const link = await within(card).findByRole("link", {
      name: "Открыть заготовку поста: Сталкер",
    });
    const [publication] = publicationItems();
    expect(publication).toMatchObject({ title: "Сталкер", source_key: `tracker:${stalker.id_}` });
    // Заметки трекера становятся планом поста, а текст остаётся автору
    expect(publication?.text).toBe("");
    expect(publication?.plan).toEqual([
      { text: "Оценка: 10/10", done: false },
      { text: "Пересмотреть осенью", done: false },
    ]);
    expect(publication?.quotes).toMatchObject([
      { text: "Пусть исполнится то, что задумано", source: "Писатель" },
    ]);

    await user.click(link);
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/publications/${publication?.id_}`),
    );
  });

  it("создаёт заготовку при отметке «посмотрела»", async () => {
    resetPublications([]);
    const watching = mockItem({ kind: "movie", title: "Солярис", status: "in_progress" });
    resetTracker([watching], { diary: false });
    const { user } = renderApp("/tracker/movies");
    const card = await screen.findByRole("listitem", { name: "Солярис" });
    await user.click(within(card).getByRole("button", { name: "Посмотрела: Солярис" }));
    const dialog = await screen.findByRole("dialog", { name: "Посмотрела: Солярис" });
    await user.click(within(dialog).getByRole("radio", { name: "Оценка 9" }));
    await user.click(within(dialog).getByRole("checkbox", { name: /Создать заготовку поста/ }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(publicationItems()).toHaveLength(1));
    await waitFor(() => expect(trackerItems()[0]?.publication_id).toBe(publicationItems()[0]?.id_));
    expect(publicationItems()[0]?.plan).toContainEqual({ text: "Оценка: 9/10", done: false });
  });

  it("забывает ссылку на удалённую заготовку", async () => {
    resetPublications([]);
    const item = mockItem({
      kind: "movie",
      title: "Зеркало",
      publication_id: crypto.randomUUID(),
    });
    resetTracker([item]);
    // Позиция запланирована, а трекер по умолчанию показывает только текущие
    renderApp("/tracker/movies?status=all");
    const card = await screen.findByRole("listitem", { name: "Зеркало" });
    expect(
      await within(card).findByRole("button", { name: "Создать заготовку поста: Зеркало" }),
    ).toBeInTheDocument();
    expect(trackerItems()[0]?.publication_id).toBeNull();
  });
});

describe("публикации: вкладки и ошибки", () => {
  it("открывает картинку отдельно во весь размер", async () => {
    const zone = mockIllustration("Зона", 0);
    resetPublications([{ ...draft, illustrations: [zone] }]);
    const { user } = renderApp(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("link", { name: /Картинки/ }));

    const link = screen.getByRole("link", { name: "Зона" });
    expect(link).toHaveAttribute("href", expect.stringContaining(`/illustrations/${zone.id_}`));
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("title", "Открыть во весь размер");
  });

  it("правит подписи, порядок и удаляет картинки", async () => {
    resetPublications([
      { ...draft, illustrations: [mockIllustration("Зона", 0), mockIllustration(null, 1)] },
    ]);
    const { user } = renderApp(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("link", { name: /Картинки/ }));
    const second = screen.getByRole("listitem", { name: "Картинка 2" });
    await user.type(within(second).getByLabelText("Подпись: Картинка 2"), "Комната");
    await user.tab();
    await waitFor(() => expect(stored(draft.id_)?.illustrations[1]?.caption).toBe("Комната"));

    await user.click(within(second).getByRole("button", { name: "Раньше: Картинка 2" }));
    await waitFor(() =>
      expect(stored(draft.id_)?.illustrations.map((item) => item.caption)).toEqual([
        "Комната",
        "Зона",
      ]),
    );
    // Ждём, пока список перерисуется в новом порядке, иначе кнопка окажется от старой карточки
    await waitFor(() =>
      expect(screen.getByLabelText("Подпись: Картинка 1")).toHaveValue("Комната"),
    );
    await user.click(screen.getByRole("button", { name: "Позже: Картинка 1" }));
    await waitFor(() => expect(stored(draft.id_)?.illustrations[0]?.caption).toBe("Зона"));
    await user.click(
      within(screen.getByRole("listitem", { name: "Картинка 1" })).getByRole("button", {
        name: "Удалить: Картинка 1",
      }),
    );
    await waitFor(() => expect(stored(draft.id_)?.illustrations).toHaveLength(1));
  });

  it("делает картинку обложкой публикации", async () => {
    resetPublications([
      {
        ...draft,
        illustrations: [
          mockIllustration("Зона", 0),
          mockIllustration("Комната", 1),
          mockIllustration("Дождь", 2),
        ],
      },
    ]);
    const { user } = renderApp(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("link", { name: /Картинки/ }));
    const first = screen.getByRole("listitem", { name: "Картинка 1" });
    expect(within(first).getByText("Обложка")).toBeInTheDocument();
    expect(
      within(first).queryByRole("button", { name: "Сделать обложкой" }),
    ).not.toBeInTheDocument();

    await user.click(
      within(screen.getByRole("listitem", { name: "Картинка 3" })).getByRole("button", {
        name: "Сделать обложкой",
      }),
    );
    await waitFor(() =>
      expect(stored(draft.id_)?.illustrations.map((item) => item.caption)).toEqual([
        "Дождь",
        "Зона",
        "Комната",
      ]),
    );
  });

  it("правит, копирует и удаляет цитаты", async () => {
    resetPublications([
      {
        ...draft,
        quotes: [
          {
            id_: crypto.randomUUID(),
            text: "Зона",
            source: "Сталкер",
            position: 0,
            created_at: draft.created_at,
          },
        ],
      },
    ]);
    const { user } = renderApp(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("link", { name: /Цитаты/ }));
    const quote = screen.getByRole("listitem", { name: "Цитата 1" });
    await user.click(within(quote).getByRole("button", { name: "Копировать: Цитата 1" }));
    // userEvent подменяет буфер обмена своим, из него и читаем
    await waitFor(async () =>
      expect(await navigator.clipboard.readText()).toBe("«Зона»\n— Сталкер"),
    );

    await user.click(within(quote).getByRole("button", { name: "Изменить: Цитата 1" }));
    const form = screen.getByRole("listitem", { name: "Цитата 1" });
    await user.clear(within(form).getByLabelText("Источник"));
    await user.click(within(form).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(stored(draft.id_)?.quotes[0]?.source).toBeNull());

    const saved = await screen.findByRole("listitem", { name: "Цитата 1" });
    await user.click(within(saved).getByRole("button", { name: "Изменить: Цитата 1" }));
    await user.click(screen.getByRole("button", { name: "Отмена" }));
    await user.click(
      within(screen.getByRole("listitem", { name: "Цитата 1" })).getByRole("button", {
        name: "Удалить: Цитата 1",
      }),
    );
    await waitFor(() => expect(stored(draft.id_)?.quotes).toEqual([]));
  });

  it("форматирует текст кнопками панели", async () => {
    const { user } = open(`/publications/${draft.id_}`);
    const toolbar = await screen.findByRole("toolbar", { name: "Форматирование" });
    const editor = screen.getByRole("textbox", { name: "Текст публикации" });
    act(() => editor.focus());
    const labels = [
      "Жирный",
      "Курсив",
      "Подчёркнутый",
      "Зачёркнутый",
      "Заголовок",
      "Подзаголовок",
      "Маркированный список",
      "Нумерованный список",
      "Цитата",
      "Отменить",
      "Повторить",
    ];
    for (const label of labels) {
      await user.click(within(toolbar).getByRole("button", { name: label }));
    }
    vi.spyOn(window, "prompt").mockReturnValue("https://example.com");
    await user.click(within(toolbar).getByRole("button", { name: "Ссылка" }));
    await user.click(within(toolbar).getByRole("button", { name: "Ссылка" }));
    expect(within(toolbar).getByRole("button", { name: "Жирный" })).toHaveAttribute("aria-pressed");
    // Размеченный текст сохраняется, иначе он ушёл бы на сервер уже после теста
    await waitFor(() => expect(stored(draft.id_)?.text).not.toBe(draft.text), { timeout: 3000 });
    expect(await screen.findByText("Сохранено")).toBeInTheDocument();
  });

  it("даёт вкладкам свои адреса и сохраняет версию прямо из текста", async () => {
    const { user, router } = open(`/publications/${draft.id_}?tab=quotes`);
    const tabs = within(await screen.findByRole("navigation", { name: "Разделы публикации" }));
    expect(tabs.getByRole("link", { name: /Цитаты/ })).toHaveAttribute("aria-current", "page");
    expect(tabs.getByRole("link", { name: "Версии" })).toHaveAttribute(
      "href",
      `/publications/${draft.id_}?tab=versions`,
    );

    await user.click(tabs.getByRole("link", { name: "Текст" }));
    expect(router.state.location.search).toBe("");
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    act(() => editor.focus());
    await user.paste("Свежее");
    await user.click(screen.getByRole("button", { name: "Сохранить версию" }));

    // Версия берёт набранное только что, не дожидаясь автосохранения
    await waitFor(() => expect(mockVersions()).toHaveLength(1));
    expect(stored(draft.id_)?.text).toContain("Свежее");
  });

  it("при возврате в окно берёт правки из другой вкладки браузера", async () => {
    open(`/publications/${draft.id_}`);
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    await sendElsewhere("PATCH", `/${draft.id_}`, {
      title: "Зона",
      text: "<p>Из другой вкладки</p>",
      plan: [{ text: "Новый пункт", done: false }],
    });

    fireEvent.focus(window);

    await waitFor(() => expect(editor).toHaveTextContent("Из другой вкладки"));
    expect(screen.getByRole("textbox", { name: "Название" })).toHaveValue("Зона");
    expect(screen.getByRole("textbox", { name: "Пункт плана: Новый пункт" })).toBeInTheDocument();
    expect(screen.getByText("Сохранено")).toBeInTheDocument();
  });

  it("не заменяет текст, который начали печатать, пока шла сверка", async () => {
    const { user } = open(`/publications/${draft.id_}`);
    const editor = await screen.findByRole("textbox", { name: "Текст публикации" });
    let answered = false;
    server.use(
      http.get(apiUrl("/publications/:id"), async () => {
        await delay(200);
        answered = true;
        return HttpResponse.json({ ...draft, text: "<p>Чужое</p>" });
      }),
    );
    fireEvent.focus(window);
    act(() => editor.focus());
    await user.paste("Моё");

    await waitFor(() => expect(answered).toBe(true));
    await waitFor(() => expect(stored(draft.id_)?.text).toContain("Моё"), { timeout: 3000 });
    expect(editor).toHaveTextContent("Моё");
    expect(editor).not.toHaveTextContent("Чужое");
  });

  it("сохраняет версию вручную", async () => {
    const { user } = open(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("link", { name: "Версии" }));
    expect(await screen.findByText("Версий пока нет.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Сохранить версию" }));
    await waitFor(() => expect(mockVersions()).toHaveLength(1));
    expect(await screen.findByText("Версия совпадает с текущим текстом.")).toBeInTheDocument();
  });

  it("выкладывает без дневника и предупреждает об этом", async () => {
    const { user } = open(`/publications/${draft.id_}`, { diary: false });
    await user.click(await screen.findByRole("button", { name: "Выложено" }));
    const dialog = await screen.findByRole("dialog", { name: "Пост выложен" });
    await user.click(within(dialog).getByRole("button", { name: "Отметить выложенным" }));
    expect(await screen.findByText(/запись в дневник не добавлена/)).toBeInTheDocument();
    const bar = await screen.findByRole("region", { name: "Пост выложен" });
    await user.type(within(bar).getByLabelText("Ссылка на пост"), "https://t.me/c/1");
    await user.tab();
    await waitFor(() => expect(stored(draft.id_)?.post_url).toBe("https://t.me/c/1"));
    expect(within(bar).queryByRole("button", { name: "Добавить в дневник" })).toBeNull();
  });

  it("незнакомую вкладку в адресе заменяет вкладкой по умолчанию", async () => {
    open("/publications?tab=toString");
    expect(await screen.findByText(draft.title ?? "")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("сообщает об ошибках загрузки и пустом списке", async () => {
    resetPublications([]);
    const { user } = renderApp("/publications?tab=published");
    expect(await screen.findByText(/Здесь пусто/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Новая заготовка", hidden: false })).toBeTruthy();

    server.use(
      http.get(apiUrl("/publications/:id"), () =>
        HttpResponse.json({ detail: "Публикация не найдена" }, { status: 404 }),
      ),
    );
    const view = renderApp(`/publications/${crypto.randomUUID()}`);
    expect(await view.findByText("Публикация не найдена")).toBeInTheDocument();
    void user;
  });

  it("на адрес не публикации отвечает «Публикация не найдена» под шапкой раздела", async () => {
    resetPublications([draft]);
    const requested: string[] = [];
    const listen = ({ request }: { request: Request }) => {
      requested.push(new URL(request.url).pathname);
    };
    server.events.on("request:start", listen);
    renderApp("/publications/notes");
    expect(await screen.findByText("Публикация не найдена")).toBeInTheDocument();
    expect(screen.queryByText(/UUID/)).toBeNull();
    const tabs = screen.getByRole("navigation", { name: "Заметки и публикации" });
    expect(within(tabs).getByRole("link", { name: /Публикации/ })).toBeVisible();
    expect(within(tabs).getByRole("link", { name: /Заметки/ })).toBeVisible();
    expect(screen.getByRole("link", { name: "К списку публикаций" })).toBeVisible();
    expect(requested.filter((path) => path.endsWith("/publications/notes"))).toEqual([]);
    server.events.removeListener("request:start", listen);
  });

  it("про другие сбои открытия пишет причину", async () => {
    server.use(
      http.get(apiUrl("/publications/:id"), () =>
        HttpResponse.json({ detail: "База недоступна" }, { status: 500 }),
      ),
    );
    renderApp(`/publications/${crypto.randomUUID()}`);
    const problem = await screen.findByRole("alert");
    expect(problem).toHaveTextContent("Не удалось открыть публикацию");
    expect(problem).toHaveTextContent("База недоступна");
  });
});

describe("публикации: длинный текст", () => {
  it("не ограничивает длину текста лимитами Telegram", async () => {
    const long = mockPublication({ title: "Длинный", text: `<p>${"слово ".repeat(1000)}</p>` });
    resetPublications([long]);
    renderApp(`/publications/${long.id_}`);
    expect(await screen.findByText("1000 слов · 5999 симв.")).toBeInTheDocument();
    // В боковом меню есть раздел «Telegram»: смотрим только на страницу публикации
    expect(within(screen.getByRole("main")).queryByText(/Telegram/)).toBeNull();
  });
});

describe("публикации: план поста", () => {
  it("добавляет пункты, отмечает упомянутое и сохраняет план отдельно от текста", async () => {
    const { user } = open(`/publications/${inWork.id_}`);
    const plan = await screen.findByRole("region", { name: "План поста" });
    const input = within(plan).getByLabelText("Новый пункт плана");
    await user.type(input, "Почему осенью{Enter}");
    await user.type(input, "Финал{Enter}");
    expect(input).toHaveValue("");
    await user.click(within(plan).getByRole("checkbox", { name: "Упомянуто: Почему осенью" }));
    expect(within(plan).getByText("упомянуто 1/2")).toBeInTheDocument();

    await waitFor(
      () =>
        expect(stored(inWork.id_)?.plan).toEqual([
          { text: "Почему осенью", done: true },
          { text: "Финал", done: false },
        ]),
      { timeout: 3000 },
    );
    expect(stored(inWork.id_)?.text).toBe(inWork.text);

    await user.click(within(plan).getByRole("button", { name: "Удалить пункт: Финал" }));
    await waitFor(
      () => expect(stored(inWork.id_)?.plan).toEqual([{ text: "Почему осенью", done: true }]),
      { timeout: 3000 },
    );
  });

  it("убирает стёртый пункт и не отправляет его на сервер", async () => {
    const withPlan = mockPublication({
      title: "С планом",
      plan: [
        { text: "Первый", done: false },
        { text: "Второй", done: false },
      ],
    });
    resetPublications([withPlan]);
    const { user } = renderApp(`/publications/${withPlan.id_}`);
    const point = await screen.findByRole("textbox", { name: "Пункт плана: Первый" });
    await user.clear(point);
    await waitFor(
      () => expect(stored(withPlan.id_)?.plan).toEqual([{ text: "Второй", done: false }]),
      { timeout: 3000 },
    );
    await user.tab();
    expect(screen.queryByRole("textbox", { name: /пустой пункт/ })).toBeNull();
  });

  it("после удаления стёртого пункта отмечает именно тот пункт, по которому щёлкнули", async () => {
    const withPlan = mockPublication({
      title: "Три пункта",
      plan: ["Первый", "Второй", "Третий"].map((text) => ({ text, done: false })),
    });
    resetPublications([withPlan]);
    const { user } = renderApp(`/publications/${withPlan.id_}`);
    await user.clear(await screen.findByRole("textbox", { name: "Пункт плана: Первый" }));
    // Щелчок уводит фокус из пустого пункта: тот удаляется, и список сдвигается до конца щелчка
    await user.click(screen.getByRole("checkbox", { name: "Упомянуто: Второй" }));
    await waitFor(
      () =>
        expect(stored(withPlan.id_)?.plan).toEqual([
          { text: "Второй", done: true },
          { text: "Третий", done: false },
        ]),
      { timeout: 3000 },
    );
  });

  it("сворачивается и помнит это", async () => {
    const { user, unmount } = open(`/publications/${draft.id_}`);
    await user.click(await screen.findByRole("button", { name: "План" }));
    expect(screen.queryByRole("region", { name: "План поста" })).toBeNull();
    unmount();
    open(`/publications/${draft.id_}`);
    expect(await screen.findByRole("button", { name: "План" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});

describe("публикации: посты и художественное", () => {
  it("держит виды в разных списках, создаёт текст выбранного вида и переносит его", async () => {
    const fiction = mockPublication({ title: "Маяк", kind: "fiction" });
    resetPublications([draft, fiction]);
    const { user, router } = renderApp("/publications");
    expect(await screen.findByRole("listitem", { name: "Сталкер" })).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "Маяк" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Художественное" }));
    expect(await screen.findByRole("listitem", { name: "Маяк" })).toBeVisible();
    expect(screen.queryByRole("listitem", { name: "Сталкер" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Новая заготовка" }));
    await waitFor(() => expect(router.state.location.pathname).not.toBe("/publications"));
    const id = router.state.location.pathname.split("/").at(-1) ?? "";
    expect(stored(id)?.kind).toBe("fiction");

    await user.selectOptions(await screen.findByRole("combobox", { name: "Вид" }), "post");
    await waitFor(() => expect(stored(id)?.kind).toBe("post"));
  });
});

describe("публикации: источники и теги", () => {
  const movie = mockItem({ kind: "movie", title: "Солярис", status: "completed" });
  const fromTracker = mockPublication({
    title: "Солярис",
    source_key: `tracker:${movie.id_}`,
    tags: ["кино"],
  });
  const fromNotes = mockPublication({
    title: "Мысли о море",
    source_key: `notes:${crypto.randomUUID()}`,
    tags: ["море"],
  });
  const own = mockPublication({ title: "Своя заготовка", tags: ["кино"] });

  function openSources(path = "/publications") {
    resetPublications([fromTracker, fromNotes, own]);
    resetTracker([movie]);
    return renderApp(path);
  }

  async function chooseSource(user: ReturnType<typeof renderApp>["user"], name: string) {
    await user.click(screen.getByRole("button", { name: /^Источник/ }));
    const menu = await screen.findByRole("dialog", { name: "Источник" });
    await user.click(await within(menu).findByRole("button", { name }));
  }

  it("раскладывает публикации по источникам", async () => {
    openSources();
    const tracker = await screen.findByRole("region", { name: "Из трекера" });
    expect(within(tracker).getByRole("listitem", { name: "Солярис" })).toBeVisible();
    expect(within(tracker).getByRole("heading")).toHaveTextContent("Из трекера · 1");
    const notes = screen.getByRole("region", { name: "Из заметок" });
    expect(within(notes).getByRole("listitem", { name: "Мысли о море" })).toBeVisible();
    const ownGroup = screen.getByRole("region", { name: "Свои" });
    expect(within(ownGroup).getByRole("listitem", { name: "Своя заготовка" })).toBeVisible();
  });

  it("отбирает по источнику и тегу и хранит отбор в адресе", async () => {
    const { user, router } = openSources();
    await screen.findByRole("listitem", { name: "Своя заготовка" });
    await chooseSource(user, "Свои");
    expect(await screen.findByRole("listitem", { name: "Своя заготовка" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Солярис" })).toBeNull());
    expect(router.state.location.search).toContain("source=none");

    await chooseSource(user, "Все источники");
    await user.click(screen.getByRole("button", { name: "Теги" }));
    const tags = await screen.findByRole("list", { name: "Все теги" });
    await user.click(within(tags).getByRole("button", { name: "#кино" }));
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Мысли о море" })).toBeNull(),
    );
    expect(screen.getByRole("listitem", { name: "Солярис" })).toBeVisible();
    expect(screen.getByRole("listitem", { name: "Своя заготовка" })).toBeVisible();
    expect(router.state.location.search).toContain("tag=");

    await chooseSource(user, "Из заметок");
    expect(
      await screen.findByText("По выбранному источнику с тегом #кино публикаций нет."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Сбросить отбор" }));
    expect(await screen.findByRole("listitem", { name: "Мысли о море" })).toBeVisible();
    expect(router.state.location.search).not.toMatch(/source=|tag=/);
  });

  it("отбирает публикации из трекера по типу источника", async () => {
    const film = mockPublication({ title: "Зеркало", source_key: "tracker:film" });
    const novel = mockPublication({
      title: "Бесы",
      source_key: "tracker:novel",
      source_type: "book",
    });
    resetPublications([film, novel, own]);
    // Пост о фильме создан до появления типов: тип сообщает сверка с трекером
    resetTracker([
      mockItem({ kind: "movie", title: "Зеркало", publication_id: film.id_ }),
      mockItem({ kind: "book", title: "Бесы", publication_id: novel.id_ }),
    ]);
    const { user, router } = renderApp("/publications");
    await screen.findByRole("listitem", { name: "Своя заготовка" });

    // Тип сразу отбирает и по источнику
    await chooseSource(user, "Фильм");
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Бесы" })).toBeNull());
    expect(await screen.findByRole("listitem", { name: "Зеркало" })).toBeVisible();
    expect(router.state.location.search).toContain("type=movie");
    expect(router.state.location.search).toContain("source=tracker");
    expect(await screen.findByRole("button", { name: "Источник: Фильм" })).toBeVisible();
    // Видов, о которых постов нет, в отборе тоже нет
    await user.click(screen.getByRole("button", { name: "Источник: Фильм" }));
    const types = await screen.findByRole("group", { name: "Тип из трекера" });
    expect(within(types).queryByRole("button", { name: "Игра" })).toBeNull();
    // Тип — часть источника: «Из трекера» тоже отмечен
    expect(screen.getByRole("button", { name: "Из трекера" })).toHaveAttribute(
      "aria-pressed",
      "mixed",
    );
    await user.click(within(types).getByRole("button", { name: "Книга" }));
    expect(await screen.findByRole("listitem", { name: "Бесы" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Зеркало" })).toBeNull());

    await chooseSource(user, "Свои");
    expect(await screen.findByRole("listitem", { name: "Своя заготовка" })).toBeVisible();
    expect(router.state.location.search).not.toContain("type=");
  });

  it("показывает типы, которые трекер исправил после прошлого открытия отбора", async () => {
    const film = mockPublication({ title: "Зеркало", source_key: "tracker:film" });
    resetPublications([film, own]);
    resetTracker([]);
    const { user } = renderApp("/publications?source=tracker");
    expect(await screen.findByRole("listitem", { name: "Зеркало" })).toBeVisible();
    await chooseSource(user, "Свои");
    expect(await screen.findByRole("listitem", { name: "Своя заготовка" })).toBeVisible();
    expect(setSourceTypes(new Map([[film.id_, "movie"]]))).toBe(1);

    await user.click(screen.getByRole("button", { name: "Источник: Свои" }));
    expect(await screen.findByRole("button", { name: "Фильм" })).toBeVisible();
  });

  it("убирает в трекере ссылку на удалённый пост, когда её нашла сверка отбора", async () => {
    const post = mockPublication({ title: "Зеркало", source_key: "tracker:film" });
    resetPublications([post, own]);
    const film = { kind: "movie", title: "Зеркало", status: "completed" } as const;
    resetTracker([mockItem({ ...film, publication_id: post.id_ })]);
    const { router } = renderApp("/tracker/movies?status=all");
    const link = { name: "Открыть заготовку поста: Зеркало" };
    expect(await screen.findByRole("link", link)).toBeVisible();

    resetPublications([own]);
    await act(() => router.navigate("/publications?source=tracker"));
    await waitFor(() => expect(trackerItems()[0]?.publication_id).toBeNull());
    await act(() => router.navigate("/tracker/movies?status=all"));
    expect(
      await screen.findByRole("button", { name: "Создать заготовку поста: Зеркало" }),
    ).toBeVisible();
    expect(screen.queryByRole("link", link)).toBeNull();
  });

  it("не применяет неверный тип источника из адреса", async () => {
    openSources(`/publications?source=tracker&type=${encodeURIComponent("Фильм")}`);
    expect(await screen.findByRole("listitem", { name: "Солярис" })).toBeVisible();
  });

  it("предлагает сбросить отбор, если по типу источника публикаций нет", async () => {
    const { user, router } = openSources("/publications?source=tracker&type=game");
    expect(await screen.findByText("По выбранному типу источника публикаций нет.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Сбросить отбор" }));
    expect(await screen.findByRole("listitem", { name: "Солярис" })).toBeVisible();
    expect(router.state.location.search).not.toMatch(/source=|type=/);
  });

  it("добавляет и убирает теги на странице публикации", async () => {
    const { user } = openSources(`/publications/${own.id_}`);
    // Сервер отвечает не сразу: следующий тег вводится до перезапроса публикации
    server.use(
      http.patch(apiUrl("/publications/:id"), async () => {
        await delay(150);
      }),
    );
    const input = await screen.findByRole("combobox", { name: "Добавить тег" });
    // Второй тег вводится, пока первый ещё сохраняется: оба должны дойти до сервера
    await user.type(input, "#Осень{Enter}зима,");
    await waitFor(() => expect(stored(own.id_)?.tags).toEqual(["кино", "осень", "зима"]));
    await user.click(await screen.findByRole("button", { name: "Убрать тег кино" }));
    await waitFor(() => expect(stored(own.id_)?.tags).toEqual(["осень", "зима"]));
    // У своей заготовки источника нет
    expect(screen.queryByRole("link", { name: /Открыть в трекере|Открыть заметку/ })).toBeNull();
  });

  it("открывает позицию трекера, из которой создана публикация", async () => {
    const { user, router } = openSources(`/publications/${fromTracker.id_}`);
    await user.click(await screen.findByRole("link", { name: "Открыть в трекере" }));
    // Ссылка не знает полку: трекер сам переходит на полку фильма
    await waitFor(() => expect(router.state.location.pathname).toBe("/tracker/movies"));
    expect(router.state.location.search).toBe(`?item=${movie.id_}`);
    await waitFor(() =>
      expect(within(screen.getByRole("dialog")).getByDisplayValue("Солярис")).toBeVisible(),
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("ведёт к заметке, из которой создана публикация", async () => {
    const { user, router } = openSources("/publications");
    const row = await screen.findByRole("listitem", { name: "Мысли о море" });
    await user.click(within(row).getByRole("link", { name: "Источник" }));
    const noteId = fromNotes.source_key?.split(":")[1];
    await waitFor(() => expect(router.state.location.pathname).toBe("/notes"));
    expect(router.state.location.search).toBe(`?note=${noteId}`);
  });
});

describe("публикации: синхронизация с источником", () => {
  const movie = mockItem({ kind: "movie", title: "Солярис", comment: "Океан" });
  const quote = {
    id_: crypto.randomUUID(),
    text: "Человеку нужен человек",
    source: "Снаут",
    position: 0,
    created_at: "2026-01-01T00:00:00Z",
  };
  const post = mockPublication({
    title: "Солярис",
    source_key: `tracker:${movie.id_}`,
    plan: [
      { text: "Океан", done: true },
      { text: "Сцена с дорогой", done: false },
      { text: "Вступление", done: false },
    ],
    illustrations: [mockIllustration("Кадр со станции", 0)],
    quotes: [quote],
  });
  const syncName = "Синхронизировать с трекером";

  function openPost(publication = post, items = [movie]) {
    resetPublications([publication]);
    resetTracker(items);
    return renderApp(`/publications/${publication.id_}`);
  }

  const savedItem = () => trackerItems().find(({ id_ }) => id_ === movie.id_);

  it("переносит в позицию только отмеченное", async () => {
    const { user } = openPost();
    await user.click(await screen.findByRole("button", { name: syncName }));
    const dialog = await screen.findByRole("dialog", { name: syncName });
    // Уже записанное в позиции не предлагается
    expect(await within(dialog).findByRole("checkbox", { name: "Сцена с дорогой" })).toBeChecked();
    expect(within(dialog).queryByRole("checkbox", { name: "Океан" })).toBeNull();
    expect(within(dialog).getByRole("checkbox", { name: "Кадр со станции" })).toBeChecked();

    const group = within(dialog).getByRole("checkbox", { name: "Заметки из плана (2)" });
    expect(group).toBeChecked();
    await user.click(within(dialog).getByRole("checkbox", { name: "Вступление" }));
    expect(group).toBePartiallyChecked();
    await user.click(within(dialog).getByRole("button", { name: "Добавить (3)" }));
    await waitFor(() => expect(savedItem()?.comment).toBe("Океан\nСцена с дорогой"));
    expect(savedItem()?.images.map(({ caption }) => caption)).toEqual(["Кадр со станции"]);
    expect(savedItem()?.quotes).toMatchObject([{ text: quote.text, source: "Снаут" }]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Второй раз остаётся только то, от чего отказались
    await user.click(screen.getByRole("button", { name: syncName }));
    expect(await screen.findByRole("checkbox", { name: "Вступление" })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Сцена с дорогой" })).toBeNull();
  });

  it("снимает и возвращает отметки всей группы", async () => {
    const { user } = openPost();
    await user.click(await screen.findByRole("button", { name: syncName }));
    const notes = await screen.findByRole("checkbox", { name: "Заметки из плана (2)" });
    await user.click(notes);
    expect(notes).not.toBePartiallyChecked();
    expect(screen.getByRole("checkbox", { name: "Вступление" })).not.toBeChecked();
    expect(screen.getByRole("button", { name: "Добавить (2)" })).toBeEnabled();
    await user.click(notes);
    expect(screen.getByRole("checkbox", { name: "Вступление" })).toBeChecked();
  });

  it("говорит, что пост о прошлом разе, и открывает этот раз по ссылке", async () => {
    const past = (comment: string) => mockPass({ ...movie, status: "completed", comment });
    const { user } = openPost({ ...post, source_key: `tracker:${movie.id_}:1` }, [
      { ...movie, comment: null, passes: [past("Первый"), past("Второй")] },
    ]);
    await user.click(await screen.findByRole("button", { name: syncName }));
    expect(await screen.findByText(/заметки попадут в «Раз 2»/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Добавить (5)" }));
    await waitFor(() =>
      expect(savedItem()?.passes.map(({ comment }) => comment)).toEqual([
        "Первый",
        "Второй\nОкеан\nСцена с дорогой\nВступление",
      ]),
    );
    expect(savedItem()?.comment).toBeNull();

    await user.click(await screen.findByRole("link", { name: "Открыть в трекере" }));
    const card = await screen.findByRole("dialog", { name: "Солярис" });
    expect(within(card).getByRole("button", { name: "Какой раз показать: Раз 2" })).toBeVisible();
  });

  it("показывает в карточке подпись перенесённой картинки", async () => {
    const { user } = openPost();
    await user.click(await screen.findByRole("button", { name: syncName }));
    await user.click(await screen.findByRole("button", { name: "Добавить (4)" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await user.click(screen.getByRole("link", { name: "Открыть в трекере" }));
    await user.click(await screen.findByRole("tab", { name: "Кадры (1)" }));
    expect(await screen.findByText("Кадр со станции")).toBeVisible();
  });

  it("видит правку плана, которая ещё не успела сохраниться", async () => {
    const { user } = openPost();
    const button = await screen.findByRole("button", { name: syncName });
    const point = await screen.findByDisplayValue("Вступление");
    fireEvent.change(point, { target: { value: "Музыка Артемьева" } });
    await user.click(button);
    expect(await screen.findByRole("checkbox", { name: "Музыка Артемьева" })).toBeChecked();
  });

  it("говорит, что нового нет, и показывает сбой", async () => {
    const { user } = openPost({
      ...post,
      plan: [{ text: "Океан", done: false }],
      illustrations: [],
      quotes: [],
    });
    await user.click(await screen.findByRole("button", { name: syncName }));
    expect(await screen.findByText(/всё одинаково/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Закрыть" }));

    server.use(
      http.get(apiUrl("/tracker/publications/:id/materials"), () =>
        HttpResponse.json({ detail: "Публикации сейчас недоступны" }, { status: 503 }),
      ),
    );
    await user.click(screen.getByRole("button", { name: syncName }));
    expect(await screen.findByText(/Публикации сейчас недоступны/)).toBeVisible();
  });

  it("не сообщает об успехе, если трекер не принял ни одной картинки", async () => {
    const { user } = openPost();
    let compared = 0;
    server.use(
      http.get(apiUrl("/tracker/publications/:id/materials"), () => {
        compared += 1;
      }),
      http.post(apiUrl("/tracker/publications/:id/materials"), () =>
        HttpResponse.json({ images: 0, quotes: 0, notes: 0, rejected: 1 }),
      ),
    );
    await user.click(await screen.findByRole("button", { name: syncName }));
    await user.click(await screen.findByRole("button", { name: "Добавить (4)" }));
    expect(await screen.findByText(/Не перенесено картинок: 1/)).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByText(/Добавлено в трекер: картинок 0/)).toBeNull();
    // Закрытие окна не ждёт повторного сравнения
    expect(compared).toBe(1);
  });

  it("возвращает в пост пропавшую картинку и заметку, не теряя их при правке плана", async () => {
    const { user } = openPost({ ...post, illustrations: [], quotes: [] }, [
      { ...movie, comment: "Океан\nПро Хари", images: [mockImage("Орест и эринии")] },
    ]);
    await user.click(await screen.findByRole("button", { name: syncName }));
    const side = await screen.findByRole("region", { name: "В публикацию" });
    // Убранное из поста само обратно не возвращается: его отмечают руками
    const picture = within(side).getByRole("checkbox", { name: "Орест и эринии" });
    expect(picture).not.toBeChecked();
    await user.click(picture);
    await user.click(within(side).getByRole("checkbox", { name: "Про Хари" }));
    await user.click(screen.getByRole("button", { name: "Добавить (4)" }));

    expect(await screen.findByText(/Добавлено в публикацию: картинок 1/)).toBeVisible();
    expect(await screen.findByRole("link", { name: "Картинки (1)" })).toBeVisible();
    const added = await screen.findByDisplayValue("Про Хари");
    fireEvent.change(added, { target: { value: "Про Хари и Криса" } });
    const savedPlan = () => publicationItems()[0]?.plan.map(({ text }) => text);
    await waitFor(
      () =>
        expect(savedPlan()).toEqual(["Океан", "Сцена с дорогой", "Вступление", "Про Хари и Криса"]),
      { timeout: 3000 },
    );
    expect(savedItem()?.comment).toBe("Океан\nПро Хари\nСцена с дорогой\nВступление");
  });

  it("не предлагает перенос публикации не из трекера", async () => {
    openPost(mockPublication({ title: "Мысли", source_key: `notes:${crypto.randomUUID()}` }));
    expect(await screen.findByRole("link", { name: "Открыть заметку" })).toBeVisible();
    expect(screen.queryByRole("button", { name: syncName })).toBeNull();
  });
});
