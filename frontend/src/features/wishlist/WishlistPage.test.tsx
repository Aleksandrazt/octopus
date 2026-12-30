import { screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockWish, resetWishes, wishes } from "@/mocks/wishlist";
import { formatShortDay } from "@/lib/dates";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { currencyName, groupByCategory, groupByCurrency } from "./grouping";
import { formatMoney, linkHost, PRICE_ERROR } from "./options";

const sneakers = mockWish({
  title: "Кроссовки",
  price: "12990.00",
  currency: "RUB",
  category: "Спорт",
  priority: "high",
  url: "https://www.shop.example/sneakers",
  target_date: "2027-03-01",
});
const coffee = mockWish({
  title: "Кофемашина",
  price: "45000.00",
  currency: "RUB",
  category: "Дом",
  status: "in_progress",
});
// Одинаковый приоритет сервис упорядочивает по UUID, поэтому у этих двух он задан
const reader = mockWish({
  id_: "ffffffff-0000-4000-8000-000000000000",
  title: "Электронная книга",
  price: "189.99",
  currency: "USD",
  category: "Техника",
  priority: "low",
});
const blanket = mockWish({
  id_: "00000000-0000-4000-8000-000000000000",
  title: "Плед",
  category: "Дом",
  priority: "low",
});
const mat = mockWish({
  title: "Коврик",
  price: "2500.00",
  currency: "RUB",
  status: "purchased",
  purchased_at: "2026-11-20",
});

/** Сумма как в тексте страницы: Intl ставит узкие неразрывные пробелы, DOM их нормализует */
function money(amount: string, currency: string) {
  return formatMoney(amount, currency).replace(/\s/g, " ");
}

function open(path = "/wishlist") {
  resetWishes([sneakers, coffee, reader, blanket, mat]);
  return renderApp(path);
}

/** Названия покупок в порядке строк списка */
function titles() {
  // Уведомления Sonner тоже элементы списка, но без подписи
  return screen
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"))
    .filter(Boolean);
}

describe("раздел покупок", () => {
  it("показывает список желаний с ценой, ссылкой, категорией и итогом", async () => {
    open();

    expect(await screen.findByRole("listitem", { name: "Кроссовки" })).toBeInTheDocument();
    expect(titles()).toEqual(["Кроссовки", "Кофемашина", "Электронная книга", "Плед"]);
    const row = screen.getByRole("listitem", { name: "Кроссовки" });
    expect(within(row).getByRole("link", { name: "shop.example" })).toHaveAttribute(
      "href",
      "https://www.shop.example/sneakers",
    );
    expect(within(row).getByText("Спорт")).toBeInTheDocument();
    expect(row).toHaveTextContent(money("12990.00", "RUB"));
    expect(within(row).getByText(/1 марта 2027/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("listitem", { name: "Плед" })).getByText("без цены"),
    ).toBeVisible();
    expect(await screen.findByLabelText("Итого")).toHaveTextContent(
      `${money("57990.00", "RUB")} + ${money("189.99", "USD")}`,
    );
  });

  it("сортирует по цене внутри валюты, по названию, новизне и группирует по категориям", async () => {
    const { user, router } = open();
    const sort = await screen.findByRole("combobox", { name: "Сортировка" });
    await screen.findByRole("listitem", { name: "Кроссовки" });

    // 189,99 $ дороже 45 000 ₽ или дешевле — без курса не сказать, поэтому валюты не смешиваются
    await user.selectOptions(sort, "Сначала дорогие");
    await waitFor(() =>
      expect(titles()).toEqual(["Электронная книга", "Кофемашина", "Кроссовки", "Плед"]),
    );
    expect(router.state.location.search).toBe("?sort=expensive");
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(["доллар США", "российский рубль", "Без цены"]);

    await user.selectOptions(sort, "Сначала дешёвые");
    await waitFor(() =>
      expect(titles()).toEqual(["Плед", "Кроссовки", "Кофемашина", "Электронная книга"]),
    );
    const rubles = screen.getByRole("region", { name: "российский рубль" });
    expect(within(rubles).getAllByRole("listitem")).toHaveLength(2);

    await user.selectOptions(sort, "По названию");
    await waitFor(() =>
      expect(titles()).toEqual(["Кофемашина", "Кроссовки", "Плед", "Электронная книга"]),
    );

    await user.selectOptions(sort, "Новые сверху");
    await waitFor(() => expect(titles()[0]).toBe("Плед"));

    await user.selectOptions(sort, "По категориям");
    const home = await screen.findByRole("region", { name: "Дом" });
    expect(within(home).getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Техника" })).toBeInTheDocument();
  });

  it("отбирает по статусу, категории, приоритету и поиску", async () => {
    const { user, router } = open();
    await screen.findByRole("listitem", { name: "Кроссовки" });

    await user.click(screen.getByRole("button", { name: "Куплено" }));
    await waitFor(() => expect(titles()).toEqual(["Коврик"]));
    expect(screen.getByText(/куплено 20 ноября 2026/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Все" }));
    await waitFor(() => expect(titles()).toHaveLength(5));

    await user.selectOptions(screen.getByRole("combobox", { name: "Категория" }), "Дом (2)");
    await waitFor(() => expect(titles()).toEqual(["Кофемашина", "Плед"]));
    await user.click(screen.getByRole("button", { name: "Приоритет" }));
    await user.click(screen.getByRole("button", { name: "Низкий" }));
    await waitFor(() => expect(titles()).toEqual(["Плед"]));
    expect(router.state.location.search).toContain("priority=low");

    await user.click(screen.getByRole("button", { name: "Низкий" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Категория" }), "Все категории");
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "книга");
    await waitFor(() => expect(titles()).toEqual(["Электронная книга"]));
  });

  it("на пустой поиск предлагает сбросить поиск и фильтры, вкладка остаётся", async () => {
    const { user, router } = open();
    await screen.findByRole("listitem", { name: "Кроссовки" });
    await user.click(screen.getByRole("button", { name: "Приоритет" }));
    await user.click(screen.getByRole("button", { name: "Низкий" }));
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "нет такой покупки");
    expect(await screen.findByText(/Ничего не нашлось/)).toBeInTheDocument();
    expect(screen.queryByText(/Здесь пусто/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Сбросить поиск и фильтры" }));
    await waitFor(() => expect(titles()).toHaveLength(4));
    expect(screen.getByRole("textbox", { name: "Поиск" })).toHaveValue("");
    expect(router.state.location.search).not.toContain("priority");
    expect(screen.getByRole("button", { name: "Хочу купить" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("открывает список в виде из адреса", async () => {
    open("/wishlist?tab=cancelled&sort=unknown");

    expect(await screen.findByText(/Здесь пусто/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Отменено" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("combobox", { name: "Сортировка" })).toHaveValue("priority");
  });

  it("добавляет покупку с ценой через пробелы и запятую", async () => {
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog", { name: "Новая покупка" });
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));
    expect(within(dialog).getByLabelText("Название")).toHaveAttribute("aria-invalid", "true");

    await user.type(within(dialog).getByLabelText("Название"), "Палатка");
    await user.type(within(dialog).getByLabelText("Ссылка"), "https://tents.example/a");
    await user.type(within(dialog).getByLabelText("Цена"), "18 490,50");
    await user.selectOptions(within(dialog).getByLabelText("Валюта"), "EUR");
    await user.type(within(dialog).getByLabelText("Категория"), "Походы");
    await user.click(within(dialog).getByRole("radio", { name: "Высокий" }));
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    expect(await screen.findByText("Покупка добавлена")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(wishes().find((item) => item.title === "Палатка")).toMatchObject({
      url: "https://tents.example/a",
      price: "18490.50",
      currency: "EUR",
      category: "Походы",
      priority: "high",
      description: null,
      target_date: null,
    });
  });

  it("не отправляет форму с неверной ссылкой и ценой", async () => {
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Добавить" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Название"), "Палатка");
    await user.type(within(dialog).getByLabelText("Ссылка"), "tents.example");
    await user.type(within(dialog).getByLabelText("Цена"), "дорого");
    await user.click(within(dialog).getByRole("button", { name: "Добавить" }));

    expect(within(dialog).getByLabelText("Ссылка")).toHaveAttribute("aria-invalid", "true");
    expect(within(dialog).getByLabelText("Цена")).toHaveAttribute("aria-invalid", "true");
    // Кроме красной рамки виден текст: что не так с ценой
    expect(within(dialog).getByLabelText("Цена")).toHaveAccessibleDescription(PRICE_ERROR);
    expect(within(dialog).getByText(PRICE_ERROR)).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("изменяет покупку и убирает цену вместе с валютой", async () => {
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Изменить: Кроссовки" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Цена")).toHaveValue("12990.00");
    await user.clear(within(dialog).getByLabelText("Цена"));
    await user.clear(within(dialog).getByLabelText("Купить к дате"));
    await user.type(within(dialog).getByLabelText("Заметка"), "Размер 38");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Покупка сохранена")).toBeInTheDocument();
    expect(wishes().find((item) => item.id_ === sneakers.id_)).toMatchObject({
      price: null,
      currency: null,
      description: "Размер 38",
      target_date: null,
    });
  });

  it("при правке купленной позиции отправляет только изменённое и сохраняет дату покупки", async () => {
    let body: Record<string, unknown> = {};
    server.events.on("request:start", async ({ request }) => {
      if (request.method === "PATCH") {
        body = (await request.clone().json()) as Record<string, unknown>;
      }
    });
    const { user } = open("/wishlist?tab=purchased");

    await user.click(await screen.findByRole("button", { name: "Изменить: Коврик" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Заметка"), "Толщина 6 мм");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Покупка сохранена")).toBeInTheDocument();
    expect(body).toEqual({ description: "Толщина 6 мм" });
    expect(wishes().find((item) => item.id_ === mat.id_)).toMatchObject({
      status: "purchased",
      purchased_at: "2026-11-20",
    });
    server.events.removeAllListeners();
  });

  it("оставляет валюту, которой нет в списке формы", async () => {
    const lens = mockWish({ title: "Объектив", price: "300.00", currency: "GBP" });
    resetWishes([lens]);
    const { user } = renderApp("/wishlist");

    await user.click(await screen.findByRole("button", { name: "Изменить: Объектив" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Валюта")).toHaveValue("GBP");
    await user.type(within(dialog).getByLabelText("Название"), " 50 мм");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() =>
      expect(wishes()[0]).toMatchObject({ title: "Объектив 50 мм", currency: "GBP" }),
    );
  });

  it("показывает ошибку сервиса и оставляет форму открытой", async () => {
    server.use(
      http.patch(apiUrl("/wishlist/items/:id"), () =>
        HttpResponse.json({ detail: "Данные противоречат друг другу" }, { status: 409 }),
      ),
    );
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Кофемашина" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Данные противоречат друг другу")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("отмечает купленным, возвращает в список и удаляет", async () => {
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Куплено: Кроссовки" }));
    expect(await screen.findByText("Отмечено купленным")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("listitem", { name: "Кроссовки" })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Куплено" }));
    await user.click(await screen.findByRole("button", { name: "Вернуть в список: Кроссовки" }));
    expect(await screen.findByText("Возвращено в список")).toBeInTheDocument();
    expect(wishes().find((item) => item.id_ === sneakers.id_)?.status).toBe("planned");

    await user.click(await screen.findByRole("button", { name: "Удалить: Коврик" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Покупка удалена")).toBeInTheDocument();
    expect(wishes().some((item) => item.id_ === mat.id_)).toBe(false);
  });

  it("сообщает об ошибках списка и быстрых действий", async () => {
    const failure = () => HttpResponse.json({ detail: "Wishlist недоступен" }, { status: 400 });
    server.use(http.patch(apiUrl("/wishlist/items/:id"), failure));
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Куплено: Плед" }));
    expect(await screen.findByText("Wishlist недоступен")).toBeInTheDocument();

    server.use(http.get(apiUrl("/wishlist/items"), failure));
    await user.click(screen.getByRole("button", { name: "Отменено" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wishlist недоступен");
  });

  it("подгружает следующую страницу", async () => {
    server.use(
      http.get(apiUrl("/wishlist/items"), ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        return HttpResponse.json(
          cursor
            ? { items: [reader], next_cursor: null }
            : { items: [sneakers], next_cursor: "next" },
        );
      }),
    );
    const { user } = open();

    await user.click(await screen.findByRole("button", { name: "Показать ещё" }));

    expect(await screen.findByRole("listitem", { name: "Электронная книга" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Показать ещё" })).not.toBeInTheDocument();
  });
});

describe("вспомогательные функции покупок", () => {
  it("форматирует деньги, даты и ссылки", () => {
    expect(formatMoney("500.5", "XYZ1")).toBe("500.5 XYZ1");
    expect(money("18490.50", "RUB")).toBe("18 490,50 ₽");
    expect(money("18490.00", "RUB")).toBe("18 490 ₽");
    expect(money("189.9", "USD")).toBe("189,90 $");
    expect(formatShortDay("2026-11-20")).toBe("20 ноября 2026");
    expect(linkHost("not a url")).toBe("not a url");
  });

  it("называет группы валют, а неизвестный код оставляет как есть", () => {
    const groups = groupByCurrency([
      { price: null, currency: null },
      { price: "1.00", currency: "EUR" },
      { price: "2.00", currency: "EUR" },
      { price: "3.00", currency: "ZZZ" },
    ] as never);
    expect(groups.map(({ title, wishes: items }) => [title, items.length])).toEqual([
      ["Без цены", 1],
      ["евро", 2],
      ["ZZZ", 1],
    ]);
    expect(currencyName("not-a-code")).toBe("not-a-code");
  });

  it("собирает подряд идущие покупки одной категории в группы", () => {
    const groups = groupByCategory([
      { category: null },
      { category: "Дом" },
      { category: "Дом" },
    ] as never);
    expect(groups.map(({ title, wishes: items }) => [title, items.length])).toEqual([
      ["Без категории", 1],
      ["Дом", 2],
    ]);
  });
});
