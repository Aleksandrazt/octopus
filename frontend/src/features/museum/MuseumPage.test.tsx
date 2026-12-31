import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import {
  mockHall,
  mockImage,
  mockWork,
  resetMuseum,
  storedHalls,
  storedWorks,
  type MockHall,
  type MockWork,
} from "@/mocks/museum";
import { mockPublication, publicationItems, resetPublications } from "@/mocks/publications";
import { today } from "@/lib/dates";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { centuryLabel, toRoman, workByline, worksWord } from "./options";

const night = mockWork({
  title: "Звёздная ночь",
  author: "Винсент Ван Гог",
  era: "1889",
  tags: ["ночь"],
  seen_at: "MoMA",
  images: [mockImage(), mockImage({ position: 1, caption: "Табличка" })],
});
const irises = mockWork({
  title: "Ирисы",
  author: "Винсент Ван Гог",
  era: "1889",
  images: [mockImage()],
});
const lunch = mockWork({ title: "Обед на небоскрёбе", kind: "photo", era: "1932" });

function open(path: string, works: MockWork[] = [night, irises, lunch], halls: MockHall[] = []) {
  resetMuseum(works, halls);
  return renderApp(path);
}

function stored(id: string): MockWork {
  const work = storedWorks().find((item) => item.id_ === id);
  if (!work) {
    throw new Error(`нет работы ${id}`);
  }
  return work;
}

/** Вставить файл из буфера обмена (Ctrl+V) */
function paste(file: File, target: Element = document.body) {
  fireEvent.paste(target, { clipboardData: { files: [file], items: [], types: ["Files"] } });
}

/** Названия карточек работ в сетке по порядку */
function cardTitles(container: HTMLElement = document.body) {
  return within(container)
    .getAllByRole("listitem")
    .map((item) => item.getAttribute("aria-label"))
    .filter(Boolean);
}

describe("подписи музея", () => {
  it("пишет века римскими цифрами и учитывает нашу эру", () => {
    expect([1, 4, 9, 14, 19, 21].map(toRoman)).toEqual(["I", "IV", "IX", "XIV", "XIX", "XXI"]);
    expect(centuryLabel(19)).toBe("XIX век");
    expect(centuryLabel(-5)).toBe("V век до н. э.");
  });

  it("склоняет слово «работа» и собирает подпись из автора и года", () => {
    expect([1, 2, 5, 11, 21, 104].map(worksWord)).toEqual([
      "работа",
      "работы",
      "работ",
      "работ",
      "работа",
      "работы",
    ]);
    expect(workByline({ author: "Серов", era: null })).toBe("Серов");
    expect(workByline({ author: null, era: null })).toBe("");
  });
});

describe("коллекция", () => {
  it("показывает работы и группирует их по авторам, видам, эпохам и тегам", async () => {
    open("/museum");
    const works = await screen.findByRole("region", { name: "Работы" });
    await waitFor(() =>
      expect(cardTitles(works)).toEqual(["Обед на небоскрёбе", "Ирисы", "Звёздная ночь"]),
    );
    const nav = await screen.findByRole("navigation", { name: "Навигация по коллекции" });
    expect(within(nav).getByText(/В музее/)).toHaveTextContent("В музее 3 работы");
    const authors = within(nav).getByRole("region", { name: "Авторы" });
    expect(within(authors).getByRole("button", { name: /Винсент Ван Гог\s*2/ })).toBeVisible();
    const eras = within(nav).getByRole("region", { name: "Эпохи" });
    expect(
      within(eras)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["XIX век2", "XX век1"]);
  });

  it("отбирает работы по автору и снимает отбор плашкой", async () => {
    const { user, router } = open("/museum");
    const nav = await screen.findByRole("navigation", { name: "Навигация по коллекции" });
    await user.click(within(nav).getByRole("button", { name: /Винсент Ван Гог/ }));
    const works = screen.getByRole("region", { name: "Работы" });
    await waitFor(() => expect(cardTitles(works)).toEqual(["Ирисы", "Звёздная ночь"]));
    expect(router.state.location.search).toContain("author=");

    await user.click(screen.getByRole("button", { name: "Снять отбор: Винсент Ван Гог" }));
    await waitFor(() => expect(cardTitles(works)).toHaveLength(3));
  });

  it("отбирает работы по месту, где увидела, из навигации и со страницы работы", async () => {
    const { user, router } = open("/museum");
    const nav = await screen.findByRole("navigation", { name: "Навигация по коллекции" });
    const places = within(nav).getByRole("region", { name: "Где увидела" });
    await user.click(within(places).getByRole("button", { name: /MoMA\s*1/ }));
    const works = screen.getByRole("region", { name: "Работы" });
    await waitFor(() => expect(cardTitles(works)).toEqual(["Звёздная ночь"]));
    expect(router.state.location.search).toContain("place=");
    await user.click(screen.getByRole("button", { name: "Снять отбор: MoMA" }));
    await waitFor(() => expect(cardTitles(works)).toHaveLength(3));

    await user.click(within(works).getByRole("link", { name: /Звёздная ночь/ }));
    const article = await screen.findByRole("article", { name: "Звёздная ночь" });
    await user.click(within(article).getByRole("link", { name: "MoMA" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/museum"));
    await waitFor(() =>
      expect(cardTitles(screen.getByRole("region", { name: "Работы" }))).toEqual(["Звёздная ночь"]),
    );
  });

  it("открывается с отбором по тегу из адреса", async () => {
    open("/museum?tag=ночь");
    const works = await screen.findByRole("region", { name: "Работы" });
    await waitFor(() => expect(cardTitles(works)).toEqual(["Звёздная ночь"]));
  });

  it("предлагает добавить первую работу в пустой музей", async () => {
    open("/museum", []);
    expect(await screen.findByRole("button", { name: "Добавить первую работу" })).toBeVisible();
    // Без навигации сетка в одну колонку: пустое состояние не сжимается в колонку навигации
    expect(screen.queryByRole("navigation", { name: "Навигация по коллекции" })).toBeNull();
    expect(screen.getByRole("region", { name: "Работы" }).parentElement).not.toHaveClass(
      "lg:grid-cols-[240px_minmax(0,1fr)]",
    );
  });

  it("добавляет работу с изображением и открывает её страницу", async () => {
    const { user, router } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.type(within(dialog).getByLabelText(/Название/), "Девочка с персиками");
    await user.type(within(dialog).getByLabelText("Автор"), "Валентин Серов");
    await user.type(within(dialog).getByLabelText(/Год или эпоха/), "1887");
    await user.type(within(dialog).getByLabelText(/Теги/), "#Портрет, лето");
    const file = new File(["png"], "serov.png", { type: "image/png" });
    await user.upload(within(dialog).getByLabelText("Изображения работы"), file);
    expect(within(dialog).getByText("serov.png")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/museum\/works\//));
    const [work] = storedWorks();
    expect(work).toMatchObject({
      title: "Девочка с персиками",
      author: "Валентин Серов",
      century: 19,
      tags: ["портрет", "лето"],
    });
    expect(work?.images).toHaveLength(1);
    expect(await screen.findByRole("heading", { name: "Девочка с персиками" })).toBeVisible();
  });
});

describe("страница работы", () => {
  it("показывает табличку, место и делает другое изображение обложкой", async () => {
    const { user } = open(`/museum/works/${night.id_}`);
    const article = await screen.findByRole("article", { name: "Звёздная ночь" });
    expect(within(article).getByText("Винсент Ван Гог, 1889")).toBeVisible();
    expect(within(article).getByText("XIX век")).toBeVisible();
    expect(within(article).getByText("MoMA")).toBeVisible();

    await user.click(within(article).getByRole("button", { name: "Сделать обложкой" }));
    await waitFor(() => expect(stored(night.id_).images[0]?.caption).toBe("Табличка"));
  });

  it("вешает работу в зал и снимает её оттуда", async () => {
    const hall = mockHall({ title: "Ночь" });
    const { user } = open(`/museum/works/${irises.id_}`, [night, irises, lunch], [hall]);
    const select = await screen.findByRole("combobox", { name: "Повесить в зал" });
    await user.selectOptions(select, hall.id_);
    const halls = screen.getByRole("region", { name: "Залы" });
    expect(await within(halls).findByRole("link", { name: "Ночь" })).toBeVisible();
    expect(storedHalls()[0]?.exhibits.map((item) => item.work_id)).toEqual([irises.id_]);

    await user.click(within(halls).getByRole("button", { name: "Снять из зала «Ночь»" }));
    await waitFor(() => expect(storedHalls()[0]?.exhibits).toEqual([]));
  });
});

describe("залы", () => {
  it("создаёт зал и показывает его в списке", async () => {
    const { user } = open("/museum/halls");
    await user.click(await screen.findByRole("button", { name: "Создать зал" }));
    const dialog = await screen.findByRole("dialog", { name: "Новый зал" });
    await user.type(within(dialog).getByLabelText(/Название/), "Синий цвет");
    await user.click(within(dialog).getByRole("button", { name: "Создать" }));
    expect(await screen.findByRole("listitem", { name: "Синий цвет" })).toHaveTextContent(
      "0 работ",
    );
  });

  it("меняет порядок работ в зале и подпись работы в этом зале", async () => {
    const hall = mockHall({
      title: "Ван Гог",
      exhibits: [
        { work_id: night.id_, caption: null },
        { work_id: irises.id_, caption: null },
      ],
    });
    const { user } = open(`/museum/halls/${hall.id_}`, [night, irises], [hall]);
    const view = await screen.findByRole("region", { name: "Ван Гог" });
    await waitFor(() => expect(cardTitles(view)).toEqual(["Звёздная ночь", "Ирисы"]));

    await user.click(within(view).getByRole("button", { name: "Позже: Звёздная ночь" }));
    await waitFor(() => expect(cardTitles(view)).toEqual(["Ирисы", "Звёздная ночь"]));

    await user.click(within(view).getByRole("button", { name: "Подпись в зале: Ирисы" }));
    const dialog = await screen.findByRole("dialog", { name: "Подпись в зале" });
    await user.type(within(dialog).getByLabelText("Подпись"), "Написаны в лечебнице");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    expect(await within(view).findByText("Написаны в лечебнице")).toBeVisible();
  });

  it("добавляет работы из коллекции, которых ещё нет в зале", async () => {
    const hall = mockHall({ title: "Пустой" });
    const { user } = open(`/museum/halls/${hall.id_}`, [night, lunch], [hall]);
    // Кнопка есть и в шапке, и в пустом зале: берём ту, что в пустом зале
    const view = await screen.findByRole("region", { name: "Пустой" });
    await user.click(within(view).getByRole("button", { name: "Добавить работы" }));
    const dialog = await screen.findByRole("dialog", { name: "Добавить работы" });
    await user.click(
      await within(dialog).findByRole("button", { name: "Повесить: Звёздная ночь" }),
    );
    await waitFor(() =>
      expect(within(dialog).queryByRole("button", { name: "Повесить: Звёздная ночь" })).toBeNull(),
    );
    expect(storedHalls()[0]?.exhibits.map((item) => item.work_id)).toEqual([night.id_]);
  });
});

describe("новая работа сразу в зал", () => {
  it("вешает работу в зал, выбранный при добавлении", async () => {
    const hall = mockHall({ title: "Портреты" });
    const { user, router } = open("/museum", [], [hall]);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.type(within(dialog).getByLabelText(/Название/), "Неизвестная");
    await user.selectOptions(await within(dialog).findByLabelText("Зал"), "Портреты");
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/museum\/works\//));
    expect(storedHalls()[0]?.exhibits.map((item) => item.work_id)).toEqual([storedWorks()[0]?.id_]);
  });

  it("создаёт работу прямо из зала и остаётся в нём", async () => {
    const hall = mockHall({ title: "Портреты" });
    const { user, router } = open(`/museum/halls/${hall.id_}`, [], [hall]);
    await user.click(await screen.findByRole("button", { name: "Новая работа" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await waitFor(() => expect(within(dialog).getByLabelText("Зал")).toHaveValue(hall.id_));
    await user.type(within(dialog).getByLabelText(/Название/), "Неизвестная");
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));

    const view = screen.getByRole("region", { name: "Портреты", hidden: true });
    await waitFor(() => expect(cardTitles(view)).toEqual(["Неизвестная"]));
    expect(router.state.location.pathname).toBe(`/museum/halls/${hall.id_}`);
  });

  it("не создаёт дубль, если повесить в зал не вышло", async () => {
    server.use(
      http.post("/api/museum/halls/:id/works", () =>
        HttpResponse.json({ detail: "Зал не найден" }, { status: 404 }),
      ),
    );
    const hall = mockHall({ title: "Портреты" });
    const { user } = open(`/museum/halls/${hall.id_}`, [], [hall]);
    await user.click(await screen.findByRole("button", { name: "Новая работа" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.type(within(dialog).getByLabelText(/Название/), "Неизвестная");
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));
    expect(
      await screen.findByText("Работа сохранена, но не попала в зал: Зал не найден"),
    ).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(storedWorks()).toHaveLength(1);
  });
});

describe("правка коллекции", () => {
  it("меняет поля работы и очищает необязательные", async () => {
    const { user } = open(`/museum/works/${night.id_}`);
    await user.click(await screen.findByRole("button", { name: "Изменить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Работа" });
    await user.clear(within(dialog).getByLabelText(/Год или эпоха/));
    await user.type(within(dialog).getByLabelText(/Год или эпоха/), "XVII век");
    await user.clear(within(dialog).getByLabelText("Автор"));
    await user.selectOptions(within(dialog).getByLabelText("Вид"), "drawing");
    // Кнопки «Сохранить» нет: поля сохраняются сами после паузы во вводе
    expect(within(dialog).queryByRole("button", { name: "Сохранить" })).toBeNull();
    await waitFor(() =>
      expect(stored(night.id_)).toMatchObject({ era: "XVII век", author: null, kind: "drawing" }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    const article = await screen.findByRole("article", { name: "Звёздная ночь" });
    expect(await within(article).findByText("Рисунок")).toBeVisible();
  });

  it("не сохраняет работу без названия", async () => {
    const { user } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Название/)).toHaveAttribute("aria-invalid", "true"),
    );
    expect(storedWorks()).toEqual([]);
  });

  it("не принимает дату встречи в будущем", async () => {
    const { user } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.type(within(dialog).getByLabelText(/Название/), "Будущее");
    const when = within(dialog).getByLabelText("Когда");
    expect(when).toHaveAttribute("max", today());
    fireEvent.change(when, { target: { value: "2030-05-05" } });
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));
    expect(
      await within(dialog).findByText("Дата встречи с работой не может быть в будущем"),
    ).toBeVisible();
    expect(when).toHaveAttribute("aria-invalid", "true");
    expect(storedWorks()).toEqual([]);

    fireEvent.change(when, { target: { value: today() } });
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));
    await waitFor(() => expect(storedWorks()).toHaveLength(1));
    expect(storedWorks()[0]?.seen_on).toBe(today());
  });

  it("переносит длинное слово в названии, а не растягивает страницу вбок", async () => {
    const long = mockWork({ title: "Оченьдлинноеназваниебезединогопробела".repeat(4) });
    open(`/museum/works/${long.id_}`, [long]);
    const article = await screen.findByRole("article", { name: long.title });
    expect(article).toHaveClass("grid-cols-1", "[overflow-wrap:anywhere]");
    expect(within(article).getByRole("heading", { name: long.title }).parentElement).toHaveClass(
      "min-w-0",
    );
  });

  it("убирает выбранное изображение до сохранения", async () => {
    const { user } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    const files = [
      new File(["a"], "a.png", { type: "image/png" }),
      new File(["b"], "notes.txt", { type: "text/plain" }),
    ];
    await user.upload(within(dialog).getByLabelText("Изображения работы"), files);
    expect(within(dialog).queryByText("notes.txt")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Убрать a.png" }));
    expect(within(dialog).queryByText("a.png")).toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("не создаёт работу второй раз, если одно изображение не загрузилось", async () => {
    server.use(
      http.post(
        "/api/museum/works/:id/images",
        () => HttpResponse.json({ detail: "Файл слишком большой" }, { status: 413 }),
        { once: true },
      ),
    );
    const { user, router } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.type(within(dialog).getByLabelText(/Название/), "Подсолнухи");
    await user.upload(within(dialog).getByLabelText("Изображения работы"), [
      new File(["a"], "big.png", { type: "image/png" }),
      new File(["b"], "small.png", { type: "image/png" }),
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));

    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/museum\/works\//));
    expect(await screen.findByText("big.png: Файл слишком большой")).toBeVisible();
    expect(storedWorks()).toHaveLength(1);
    expect(storedWorks()[0]?.images).toHaveLength(1);
  });

  it("показывает ошибку сохранения один раз и оставляет форму открытой", async () => {
    server.use(
      http.patch("/api/museum/works/:id", () =>
        HttpResponse.json({ detail: "Работа изменилась" }, { status: 409 }),
      ),
    );
    const { user } = open(`/museum/works/${night.id_}`);
    await user.click(await screen.findByRole("button", { name: "Изменить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Работа" });
    await user.type(within(dialog).getByLabelText("Заметки"), "!");
    expect(await screen.findByText("Работа изменилась")).toBeVisible();
    expect(screen.getAllByText("Работа изменилась")).toHaveLength(1);
    expect(within(dialog).getByText("Не сохранено")).toBeVisible();

    server.resetHandlers();
    await user.click(within(dialog).getByRole("button", { name: "Сохранить ещё раз" }));
    expect(await within(dialog).findByText("Сохранено")).toBeVisible();
    expect(stored(night.id_).notes).toBe("!");
  });

  it("досохраняет правку, если окно закрыли раньше паузы во вводе", async () => {
    const { user } = open(`/museum/works/${night.id_}`);
    await user.click(await screen.findByRole("button", { name: "Изменить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Работа" });
    await user.type(within(dialog).getByLabelText("Заметки"), "Синее");
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(stored(night.id_).notes).toBe("Синее"));
  });

  it("не возвращает старое значение, если окно открыли снова до конца сохранения", async () => {
    const sent: unknown[] = [];
    server.use(
      http.patch("/api/museum/works/:id", async ({ request }) => {
        sent.push(await request.json());
        await delay(300);
        return HttpResponse.json({ status: "ok" });
      }),
    );
    const { user } = open(`/museum/works/${night.id_}`);
    const change = async (label: string, value: string) => {
      await user.click(await screen.findByRole("button", { name: "Изменить работу" }));
      const dialog = await screen.findByRole("dialog", { name: "Работа" });
      fireEvent.change(within(dialog).getByLabelText(label), { target: { value } });
      await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    await change("Автор", "Ван Гог");
    await change("Заметки", "Синее");
    // Уходит только изменённое: устаревший автор из второго окна не отправляется
    await waitFor(() => expect(sent).toEqual([{ author: "Ван Гог" }, { notes: "Синее" }]));
  });

  it("не сохраняет правку с пустым названием и объясняет почему", async () => {
    const { user } = open(`/museum/works/${night.id_}`);
    await user.click(await screen.findByRole("button", { name: "Изменить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Работа" });
    await user.clear(within(dialog).getByLabelText(/Название/));
    expect(within(dialog).getByText("Исправь поля, пока не сохраняется")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(stored(night.id_).title).toBe("Звёздная ночь");
  });

  it("удаляет работу и возвращает к коллекции", async () => {
    const { user, router } = open(`/museum/works/${lunch.id_}`);
    await user.click(await screen.findByRole("button", { name: "Удалить работу" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить работу?" });
    expect(confirm).toHaveTextContent("«Обед на небоскрёбе»");
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/museum"));
    expect(storedWorks().map((work) => work.title)).toEqual(["Звёздная ночь", "Ирисы"]);
  });

  it("не запрашивает удалённую работу повторно", async () => {
    const requested: string[] = [];
    const listen = ({ request }: { request: Request }) => {
      requested.push(`${request.method} ${new URL(request.url).pathname}`);
    };
    server.events.on("request:start", listen);
    try {
      const { user, router } = open(`/museum/works/${lunch.id_}`);
      await user.click(await screen.findByRole("button", { name: "Удалить работу" }));
      await user.click(
        within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
      );
      await waitFor(() => expect(router.state.location.pathname).toBe("/museum"));
      await screen.findByRole("region", { name: "Работы" });
      const reads = requested.filter(
        (line) => line.startsWith("GET ") && line.endsWith(`/museum/works/${lunch.id_}`),
      );
      expect(reads).toHaveLength(1);
    } finally {
      server.events.removeListener("request:start", listen);
    }
  });

  it("добавляет и удаляет изображения работы", async () => {
    const { user } = open(`/museum/works/${irises.id_}`);
    const gallery = await screen.findByRole("region", { name: "Изображения" });
    const file = new File(["png"], "detail.png", { type: "image/png" });
    await user.upload(within(gallery).getByLabelText("Добавить изображения"), file);
    await waitFor(() => expect(stored(irises.id_).images).toHaveLength(2));
    await user.click(within(gallery).getByRole("button", { name: "Показать: Изображение" }));

    const [removeFirst] = within(gallery).getAllByRole("button", { name: "Удалить изображение" });
    await user.click(removeFirst as HTMLElement);
    await waitFor(() => expect(stored(irises.id_).images).toHaveLength(1));
  });

  it("добавляет на страницу работы изображение из буфера обмена", async () => {
    const { user } = open(`/museum/works/${irises.id_}`);
    await screen.findByRole("region", { name: "Изображения" });
    paste(new File(["png"], "image.png", { type: "image/png" }));
    await waitFor(() => expect(stored(irises.id_).images).toHaveLength(2));

    // В окне правки картинку принимает само окно, а галерея под ним её не дублирует
    await user.click(screen.getByRole("button", { name: "Изменить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Работа" });
    const uploads: string[] = [];
    const listen = ({ request }: { request: Request }) => {
      if (request.method === "POST") uploads.push(request.url);
    };
    server.events.on("request:start", listen);
    try {
      paste(
        new File(["png"], "image.png", { type: "image/png" }),
        within(dialog).getByLabelText("Заметки"),
      );
      expect(await screen.findByText("Добавлено изображений: 1")).toBeVisible();
      expect(uploads).toHaveLength(1);
      expect(stored(irises.id_).images).toHaveLength(3);
    } finally {
      server.events.removeListener("request:start", listen);
    }
  });

  it("не теряет изображение, вставленное во время загрузки предыдущего", async () => {
    let active = 0;
    let most = 0;
    let uploads = 0;
    server.use(
      http.post("/api/museum/works/:id/images", async () => {
        active += 1;
        most = Math.max(most, active);
        await delay(50);
        active -= 1;
        uploads += 1;
        return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );
    open(`/museum/works/${irises.id_}`);
    await screen.findByRole("region", { name: "Изображения" });
    paste(new File(["a"], "a.png", { type: "image/png" }));
    paste(new File(["b"], "b.png", { type: "image/png" }));
    await waitFor(() => expect(uploads).toBe(2));
    expect(most).toBe(1);
  });

  it("предупреждает, если изображение вставили, когда работа уже сохраняется", async () => {
    server.use(
      http.post("/api/museum/works", async () => {
        await delay(300);
        return HttpResponse.json({ detail: "Сбой" }, { status: 500 });
      }),
    );
    const { user } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    await user.type(within(dialog).getByLabelText(/Название/), "Ночь");
    await user.click(within(dialog).getByRole("button", { name: "Добавить в музей" }));
    paste(new File(["png"], "late.png", { type: "image/png" }), dialog);
    expect(await screen.findByText(/Работа уже сохраняется/)).toBeVisible();
    expect(within(dialog).queryByText("late.png")).toBeNull();
  });

  it("принимает изображение из буфера в новую работу при фокусе в названии", async () => {
    const { user } = open("/museum", []);
    await user.click(await screen.findByRole("button", { name: "Добавить работу" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая работа" });
    paste(
      new File(["png"], "copied.png", { type: "image/png" }),
      within(dialog).getByLabelText(/Название/),
    );
    expect(await within(dialog).findByText("copied.png")).toBeVisible();
  });

  it("показывает ошибку, если работы нет", async () => {
    open("/museum/works/00000000-0000-0000-0000-000000000000");
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось открыть работу");
  });

  it("сбрасывает поиск без результатов и отбирает по виду и эпохе", async () => {
    const { user } = open("/museum");
    await user.type(await screen.findByLabelText("Поиск по коллекции"), "нет такого");
    await user.click(await screen.findByRole("button", { name: "Сбросить поиск и фильтры" }));
    const works = screen.getByRole("region", { name: "Работы" });
    await waitFor(() => expect(cardTitles(works)).toHaveLength(3));

    const nav = screen.getByRole("navigation", { name: "Навигация по коллекции" });
    await user.click(within(nav).getByRole("button", { name: /Фотография/ }));
    await waitFor(() => expect(cardTitles(works)).toEqual(["Обед на небоскрёбе"]));
    await user.click(within(nav).getByRole("button", { name: /Фотография/ }));
    await user.click(within(nav).getByRole("button", { name: /XIX век/ }));
    await waitFor(() => expect(cardTitles(works)).toEqual(["Ирисы", "Звёздная ночь"]));
    expect(screen.getByRole("button", { name: "Снять отбор: XIX век" })).toBeVisible();
  });

  it("сворачивает длинный список авторов", async () => {
    const many = Array.from({ length: 10 }, (_, index) =>
      mockWork({ title: `Работа ${index}`, author: `Автор ${index}` }),
    );
    const { user } = open("/museum", many);
    const authors = await screen.findByRole("region", { name: "Авторы" });
    expect(within(authors).getAllByRole("listitem")).toHaveLength(8);
    await user.click(within(authors).getByRole("button", { name: "Ещё 2" }));
    expect(within(authors).getAllByRole("listitem")).toHaveLength(10);
    await user.click(within(authors).getByRole("button", { name: "Свернуть" }));
    expect(within(authors).getAllByRole("listitem")).toHaveLength(8);
  });
});

describe("правка залов", () => {
  const first = () => mockHall({ title: "Первый", position: 0 });
  const second = () => mockHall({ title: "Второй", position: 1 });

  it("меняет порядок залов", async () => {
    const [a, b] = [first(), second()];
    const { user } = open("/museum/halls", [night], [a, b]);
    await user.click(await screen.findByRole("button", { name: "Опустить зал «Первый»" }));
    await waitFor(() =>
      expect(storedHalls().map((hall) => hall.title)).toEqual(["Второй", "Первый"]),
    );
    await user.click(await screen.findByRole("button", { name: "Поднять зал «Первый»" }));
    await waitFor(() =>
      expect(storedHalls().map((hall) => hall.title)).toEqual(["Первый", "Второй"]),
    );
  });

  it("переименовывает зал, выбирает обложку и снимает работу", async () => {
    const hall = mockHall({
      title: "Ван Гог",
      exhibits: [
        { work_id: night.id_, caption: null },
        { work_id: irises.id_, caption: null },
      ],
    });
    const { user } = open(`/museum/halls/${hall.id_}`, [night, irises], [hall]);
    await user.click(await screen.findByRole("button", { name: "Изменить зал" }));
    const dialog = await screen.findByRole("dialog", { name: "Зал" });
    await user.clear(within(dialog).getByLabelText(/Название/));
    await user.type(within(dialog).getByLabelText(/Название/), "Винсент");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    const view = await screen.findByRole("region", { name: "Винсент" });

    await user.click(within(view).getByRole("button", { name: "Сделать обложкой зала: Ирисы" }));
    await waitFor(() => expect(storedHalls()[0]?.cover_work_id).toBe(irises.id_));
    await user.click(within(view).getByRole("button", { name: "Снять из зала: Звёздная ночь" }));
    await waitFor(() => expect(cardTitles(view)).toEqual(["Ирисы"]));
  });

  it("удаляет зал, оставляя работы, и не запрашивает его повторно", async () => {
    const hall = first();
    const reads: string[] = [];
    const listen = ({ request }: { request: Request }) => {
      if (request.method === "GET" && request.url.endsWith(`/museum/halls/${hall.id_}`)) {
        reads.push(request.url);
      }
    };
    server.events.on("request:start", listen);
    try {
      const { user, router } = open(`/museum/halls/${hall.id_}`, [night], [hall]);
      await user.click(await screen.findByRole("button", { name: "Удалить зал" }));
      const confirm = await screen.findByRole("alertdialog", { name: "Удалить зал?" });
      expect(confirm).toHaveTextContent(`«${hall.title}»`);
      await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
      await waitFor(() => expect(router.state.location.pathname).toBe("/museum/halls"));
      expect(storedHalls()).toEqual([]);
      expect(storedWorks()).toHaveLength(1);
      expect(reads).toHaveLength(1);
    } finally {
      server.events.removeListener("request:start", listen);
    }
  });
});

describe("работа дня в дневнике", () => {
  it("показывает работу с изображением и по кнопке — другую", async () => {
    const { user } = open("/diary");
    const block = await screen.findByRole("region", { name: "Работа дня" });
    expect(within(block).getByText("Звёздная ночь")).toBeVisible();
    expect(within(block).getByRole("link")).toHaveAttribute("href", `/museum/works/${night.id_}`);

    await user.click(within(block).getByRole("button", { name: "Другая работа" }));
    expect(await within(block).findByText("Ирисы")).toBeVisible();
  });

  it("не показывает блок, если в музее нет работ с изображениями", async () => {
    open("/diary", [lunch]);
    expect(await screen.findByRole("region", { name: "Календарь" })).toBeVisible();
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Работа дня" })).not.toBeInTheDocument(),
    );
  });
});

describe("музей: в публикацию", () => {
  it("одним выбором кладёт все изображения работы в картинки публикации без повторов", async () => {
    const draft = mockPublication({ title: "Ван Гог осенью" });
    resetPublications([draft]);
    const { user } = open(`/museum/works/${night.id_}`);

    await user.click(await screen.findByRole("button", { name: "В публикацию" }));
    const dialog = await screen.findByRole("dialog", { name: "В публикацию" });
    await user.click(await within(dialog).findByRole("button", { name: /Ван Гог осенью/ }));
    await waitFor(() =>
      expect(publicationItems()[0]?.illustrations.map((it) => it.caption)).toEqual([
        "Звёздная ночь, Винсент Ван Гог, 1889",
        "Табличка",
      ]),
    );
    expect(await screen.findByText("2 изображения в публикации")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "В публикацию" }));
    const again = await screen.findByRole("dialog", { name: "В публикацию" });
    await user.click(await within(again).findByRole("button", { name: /Ван Гог осенью/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(publicationItems()[0]?.illustrations).toHaveLength(2);
  });

  it("создаёт новую заготовку с названием работы", async () => {
    resetPublications([]);
    const { user } = open(`/museum/works/${irises.id_}`);
    await user.click(await screen.findByRole("button", { name: "В публикацию" }));
    await user.click(await screen.findByRole("button", { name: "Новая заготовка" }));
    await waitFor(() =>
      expect(publicationItems().map((item) => [item.title, item.illustrations.length])).toEqual([
        ["Ирисы", 1],
      ]),
    );
  });

  it("прячет перенос, когда сервис публикаций не отвечает", async () => {
    server.use(
      http.get("/api/check_all_services", () =>
        HttpResponse.json({ gateway: { status: "ok" }, museum: { status: "ok" } }),
      ),
    );
    open(`/museum/works/${night.id_}`);
    expect(await screen.findByRole("heading", { name: "Звёздная ночь" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("button", { name: "В публикацию" })).toBeNull());
  });

  it("не предлагает перенос работы без изображений", async () => {
    open(`/museum/works/${lunch.id_}`);
    expect(await screen.findByRole("heading", { name: "Обед на небоскрёбе" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "В публикацию" })).toBeNull();
  });
});
