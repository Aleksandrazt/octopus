import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { parseTags } from "@/lib/tags";
import { mockNote, mockStep, resetNotes, storedNotes, type MockNote } from "@/mocks/notes";
import { renderApp } from "@/test/renderApp";

import { hashtags, noteHeading, noteSnippet } from "./options";

const TRAVEL = { id_: "0e0e0000-0000-4000-8000-000000000001", name: "Путешествия" };

const paints = mockNote({ body: "Купить краски\nакварель и кисти", tags: ["покупки"] });
const octopus = mockNote({
  kind: "idea",
  title: "Пост про осьминогов",
  body: "Три сердца и голубая кровь",
  tags: ["пост"],
  pinned: true,
});
const spanish = mockNote({
  kind: "goal",
  title: "Выучить испанский",
  body: "Для поездки",
  folder_id: TRAVEL.id_,
  horizon: "year",
  steps: [mockStep("Учебник A2", { done: true }), mockStep("Разговорный клуб", { position: 1 })],
});
const archived = mockNote({ body: "Старая мысль", archived: true });

function open(path = "/notes", notes: MockNote[] = [paints, octopus, spanish, archived]) {
  resetNotes(notes, [TRAVEL]);
  return renderApp(path);
}

function stored(id: string): MockNote {
  const note = storedNotes().find((item) => item.id_ === id);
  if (!note) {
    throw new Error(`нет записи ${id}`);
  }
  return note;
}

/** Заголовки записей в порядке карточек */
function headings() {
  return screen
    .getAllByRole("listitem")
    .map((row) => row.getAttribute("aria-label"))
    .filter(Boolean);
}

describe("теги и заголовки записей", () => {
  it("берёт теги из #слов текста так же, как бот", () => {
    expect(hashtags("Идея #Пост про #осьминогов и #пост, a#b не тег, ##нет, #план-2027")).toEqual([
      "пост",
      "осьминогов",
      "план-2027",
    ]);
    expect(parseTags("#Испанский, путешествия  испанский")).toEqual(["испанский", "путешествия"]);
  });

  it("пропускает слишком длинные теги и берёт не больше двадцати", () => {
    const long = "я".repeat(51);
    expect(hashtags(`#${long} #ок #${"я".repeat(50)}`)).toEqual(["ок", "я".repeat(50)]);
    const many = Array.from({ length: 25 }, (_, index) => `#тег${index}`).join(" ");
    expect(hashtags(many)).toHaveLength(20);
    expect(
      parseTags(`${long}, один, ${Array.from({ length: 25 }, (_, i) => `т${i}`).join(" ")}`),
    ).toHaveLength(20);
    expect(parseTags(`${long}, один`)).toEqual(["один"]);
  });

  it("без заголовка берёт первую непустую строку и не повторяет её в тексте", () => {
    const note = { title: null, body: "\n  Первая строка \nвторая" };
    expect(noteHeading(note)).toBe("Первая строка");
    expect(noteSnippet(note)).toBe("вторая");
    expect(noteSnippet({ title: "Заголовок", body: "текст" })).toBe("текст");
    expect(noteHeading({ title: null, body: "Пробежать полумарафон #спорт #план-2027" })).toBe(
      "Пробежать полумарафон",
    );
    expect(noteHeading({ title: null, body: "Снять #видео про осьминога" })).toBe(
      "Снять #видео про осьминога",
    );
    expect(noteHeading({ title: null, body: "#идея #пост" })).toBe("#идея #пост");
  });
});

describe("раздел заметок", () => {
  it("показывает закреплённые отдельно, прогресс цели и отбирает по виду, тегу и папке", async () => {
    const { user } = open();

    expect(await screen.findByRole("listitem", { name: "Купить краски" })).toBeInTheDocument();
    expect(headings()).toEqual(["Пост про осьминогов", "Выучить испанский", "Купить краски"]);
    expect(
      within(screen.getByRole("region", { name: "Закреплённые" })).getByText(
        "Три сердца и голубая кровь",
      ),
    ).toBeVisible();
    const goal = screen.getByRole("listitem", { name: "Выучить испанский" });
    expect(within(goal).getByText("Шаги 1/2")).toBeVisible();
    expect(within(goal).getByText("На год")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Отбор" }));
    await user.click(screen.getByRole("button", { name: "Цели" }));
    await waitFor(() => expect(headings()).toEqual(["Выучить испанский"]));
    expect(screen.getByRole("button", { name: "Отбор: Цели" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Цели" }));
    await user.keyboard("{Escape}");

    await user.click(
      within(screen.getByRole("listitem", { name: "Купить краски" })).getByRole("button", {
        name: "#покупки",
      }),
    );
    await waitFor(() => expect(headings()).toEqual(["Купить краски"]));
    await user.click(screen.getByRole("button", { name: "Отбор: #покупки" }));
    const menu = screen.getByRole("dialog", { name: "Отбор" });
    await user.click(within(menu).getByRole("button", { name: "#покупки" }));
    await user.keyboard("{Escape}");

    const folders = await screen.findByRole("navigation", { name: "Папки" });
    await user.click(await within(folders).findByRole("button", { name: /^Путешествия/ }));
    await waitFor(() => expect(headings()).toEqual(["Выучить испанский"]));
    const inbox = within(folders).getByRole("button", { name: /^Входящие/ });
    await waitFor(() => expect(inbox).toHaveTextContent("Входящие2"));
    expect(inbox).toHaveAttribute("title", expect.stringContaining("Записи без папки"));
    await user.click(inbox);
    await waitFor(() => expect(headings()).toEqual(["Пост про осьминогов", "Купить краски"]));

    await user.click(screen.getByRole("button", { name: "Отбор" }));
    await user.click(screen.getByRole("button", { name: "Архив" }));
    await waitFor(() => expect(headings()).toEqual(["Старая мысль"]));
    await user.click(screen.getByRole("button", { name: "Очистить отбор" }));
    await waitFor(() => expect(headings()).toEqual(["Пост про осьминогов", "Купить краски"]));
  });

  it("ищет по тексту и предлагает сбросить отбор, если ничего нет", async () => {
    const { user } = open();
    await screen.findByRole("listitem", { name: "Купить краски" });

    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "клуб");
    await waitFor(() => expect(headings()).toEqual(["Выучить испанский"]));
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "-нет-такого");
    await user.click(await screen.findByRole("button", { name: "Сбросить поиск и фильтры" }));
    await waitFor(() => expect(headings()).toHaveLength(3));
  });

  it("быстро записывает мысль с тегами в открытую папку", async () => {
    const { user } = open();
    const folders = await screen.findByRole("navigation", { name: "Папки" });
    await user.click(await within(folders).findByRole("button", { name: /^Путешествия/ }));

    const capture = screen.getByRole("textbox", { name: "Новая запись" });
    await user.click(screen.getByRole("button", { name: "Идея" }));
    await user.type(capture, "Съездить в Севилью #Испания #весна");
    await user.keyboard("{Control>}{Enter}{/Control}");

    expect(await screen.findByRole("listitem", { name: "Съездить в Севилью" })).toBeInTheDocument();
    expect(capture).toHaveValue("");
    const created = storedNotes().find((note) => note.body.startsWith("Съездить"));
    expect(created).toMatchObject({
      kind: "idea",
      tags: ["испания", "весна"],
      folder_id: TRAVEL.id_,
    });
  });

  it("отмечает запись для плана дня и закрепляет прямо из списка", async () => {
    const { user } = open();
    const row = await screen.findByRole("listitem", { name: "Купить краски" });

    await user.click(within(row).getByRole("button", { name: "В план дня" }));
    await waitFor(() => expect(stored(paints.id_).day_plan).toBe(true));
    expect(await within(row).findByText("В плане дня")).toBeVisible();

    await user.click(within(row).getByRole("button", { name: "Закрепить" }));
    await waitFor(() => expect(stored(paints.id_).pinned).toBe(true));
  });

  it("редактирует запись в окне: автосохранение, вид, теги, шаги и заготовка поста", async () => {
    const { user, router } = open(`/notes?note=${paints.id_}`);
    const dialog = await screen.findByRole("dialog", { name: "Купить краски" });

    await user.type(within(dialog).getByRole("textbox", { name: "Заголовок" }), "Краски");
    await waitFor(() => expect(stored(paints.id_).title).toBe("Краски"));
    expect(await within(dialog).findByText("Сохранено")).toBeVisible();

    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Вид" }), "goal");
    await waitFor(() => expect(stored(paints.id_).goal_status).toBe("active"));
    await user.selectOptions(
      await within(dialog).findByRole("combobox", { name: "Горизонт" }),
      "month",
    );
    await waitFor(() => expect(stored(paints.id_).horizon).toBe("month"));

    const tags = within(dialog).getByRole("textbox", { name: "Теги" });
    await user.clear(tags);
    await user.type(tags, "#Хобби, покупки{Enter}");
    await waitFor(() => expect(stored(paints.id_).tags).toEqual(["хобби", "покупки"]));

    await user.type(
      within(dialog).getByRole("textbox", { name: "Новый шаг" }),
      "Выбрать бумагу{Enter}",
    );
    const step = await within(dialog).findByRole("listitem", { name: "Выбрать бумагу" });
    await user.click(within(step).getByRole("checkbox"));
    await waitFor(() => expect(stored(paints.id_).steps[0]?.done).toBe(true));
    await user.click(within(step).getByRole("button", { name: "Шаг в план дня" }));
    await waitFor(() => expect(stored(paints.id_).steps[0]?.day_plan).toBe(true));

    await user.click(within(dialog).getByRole("button", { name: "Заготовка поста" }));
    const link = await within(dialog).findByRole("link", { name: "Открыть заготовку поста" });
    expect(link).toHaveAttribute("href", `/publications/${stored(paints.id_).publication_id}`);

    await user.click(within(dialog).getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(router.state.location.search).toBe(""));
  });

  it("прячет кнопку заготовки без публикаций и удаляет запись после подтверждения", async () => {
    resetNotes([paints], [], false);
    const { user } = renderApp(`/notes?note=${paints.id_}`);
    const dialog = await screen.findByRole("dialog", { name: "Купить краски" });
    expect(
      within(dialog).queryByRole("button", { name: "Заготовка поста" }),
    ).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Удалить: Купить краски" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить запись?" });
    expect(confirm).toHaveTextContent("«Купить краски»");
    expect(storedNotes()).toHaveLength(1);
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(storedNotes()).toEqual([]));
    expect(await screen.findByText(/Здесь пусто/)).toBeVisible();
  });

  it("переносит запись перетаскиванием на папку", async () => {
    open();
    const card = await screen.findByRole("listitem", { name: "Купить краски" });
    const folders = screen.getByRole("navigation", { name: "Папки" });
    const travel = await within(folders).findByRole("button", {
      name: new RegExp(`^${TRAVEL.name}`),
    });
    const data = new Map<string, string>();
    const dataTransfer = {
      get types() {
        return [...data.keys()];
      },
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? "",
      effectAllowed: "",
      dropEffect: "",
    };
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(travel, { dataTransfer });
    fireEvent.drop(travel, { dataTransfer });
    await waitFor(() =>
      expect(storedNotes().find((note) => note.id_ === paints.id_)?.folder_id).toBe(TRAVEL.id_),
    );
    expect(await screen.findByText(`Перенесено в «${TRAVEL.name}»`)).toBeVisible();
  });

  it("переносит, архивирует и удаляет запись прямо из списка, без открытия", async () => {
    const { user } = open();
    const card = await screen.findByRole("listitem", { name: "Купить краски" });
    const select = within(card).getByRole("combobox", { name: "Папка: Купить краски" });
    await within(select).findByRole("option", { name: TRAVEL.name });
    await user.selectOptions(select, TRAVEL.id_);
    await waitFor(() =>
      expect(storedNotes().find((note) => note.id_ === paints.id_)?.folder_id).toBe(TRAVEL.id_),
    );

    await user.click(within(card).getByRole("button", { name: "Удалить: Купить краски" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить запись?" });
    expect(confirm).toHaveTextContent("«Купить краски»");
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(storedNotes().some((note) => note.id_ === paints.id_)).toBe(false));
  });

  it("не удаляет запись, если в окне подтверждения нажать «Отмена»", async () => {
    const { user } = open();
    const card = await screen.findByRole("listitem", { name: "Купить краски" });
    expect(within(card).getByRole("button", { name: "Удалить: Купить краски" })).toHaveAttribute(
      "title",
      "Удалить: Купить краски",
    );
    await user.click(within(card).getByRole("button", { name: "Удалить: Купить краски" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить запись?" });
    await user.click(within(confirm).getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(storedNotes().some((note) => note.id_ === paints.id_)).toBe(true);
  });

  it("создаёт папку, а при её удалении записи возвращаются во «Входящие»", async () => {
    const { user } = open();
    const folders = await screen.findByRole("navigation", { name: "Папки" });
    await user.click(await within(folders).findByRole("button", { name: "Новая папка" }));
    await user.type(
      within(folders).getByRole("textbox", { name: "Название папки" }),
      "Книги{Enter}",
    );
    const books = await within(folders).findByRole("button", { name: /^Книги/ });
    await waitFor(() => expect(books).toHaveAttribute("aria-current", "page"));

    await user.click(within(folders).getByRole("button", { name: "Удалить папку Путешествия" }));
    await user.click(await screen.findByRole("button", { name: "Удалить папку" }));
    await waitFor(() => expect(stored(spanish.id_).folder_id).toBeNull());
  });

  it("в окне цели меняет папку, отметки, состояние и срок, правит и удаляет шаги", async () => {
    const { user } = open(`/notes?note=${spanish.id_}`);
    const dialog = await screen.findByRole("dialog", { name: "Выучить испанский" });

    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Папка" }), "");
    await waitFor(() => expect(stored(spanish.id_).folder_id).toBeNull());

    const marks = within(dialog).getByRole("group", { name: "Отметки" });
    await user.click(within(marks).getByRole("button", { name: /В план дня/ }));
    await waitFor(() => expect(stored(spanish.id_).day_plan).toBe(true));
    await user.click(within(marks).getByRole("button", { name: /Закрепить/ }));
    await waitFor(() => expect(stored(spanish.id_).pinned).toBe(true));
    await user.click(within(marks).getByRole("button", { name: /В архиве/ }));
    await waitFor(() => expect(stored(spanish.id_).archived).toBe(true));

    await user.selectOptions(
      within(dialog).getByRole("combobox", { name: "Состояние цели" }),
      "paused",
    );
    await waitFor(() => expect(stored(spanish.id_).goal_status).toBe("paused"));
    const deadline = within(dialog).getByLabelText("Срок");
    await user.clear(deadline);
    await user.type(deadline, "2027-05-01");
    await waitFor(() => expect(stored(spanish.id_).target_date).toBe("2027-05-01"));

    const first = spanish.steps[0];
    if (!first) throw new Error("у цели в фикстуре нет шагов");
    const row = within(dialog).getByRole("listitem", { name: first.text });
    const text = within(row).getByRole("textbox", { name: "Текст шага" });
    await user.clear(text);
    await user.type(text, "Новый текст шага{Enter}");
    await waitFor(() => expect(stored(spanish.id_).steps[0]?.text).toBe("Новый текст шага"));

    const renamed = await within(dialog).findByRole("listitem", { name: "Новый текст шага" });
    const emptied = within(renamed).getByRole("textbox", { name: "Текст шага" });
    await user.clear(emptied);
    await user.tab();
    expect(emptied).toHaveValue("Новый текст шага");

    await user.click(within(renamed).getByRole("button", { name: "Удалить шаг" }));
    await waitFor(() =>
      expect(stored(spanish.id_).steps.map((step) => step.text)).not.toContain("Новый текст шага"),
    );
  });

  it("переименовывает папку и отменяет новую папку", async () => {
    const { user } = open();
    const folders = await screen.findByRole("navigation", { name: "Папки" });
    await user.click(
      await within(folders).findByRole("button", { name: "Переименовать папку Путешествия" }),
    );
    const name = within(folders).getByRole("textbox", { name: "Новое название папки" });
    await user.clear(name);
    await user.type(name, "Поездки{Enter}");
    expect(await within(folders).findByRole("button", { name: /^Поездки/ })).toBeVisible();

    await user.click(within(folders).getByRole("button", { name: "Новая папка" }));
    await user.type(within(folders).getByRole("textbox", { name: "Название папки" }), "Черновик");
    await user.click(within(folders).getByRole("button", { name: "Отменить" }));
    expect(
      within(folders).queryByRole("textbox", { name: "Название папки" }),
    ).not.toBeInTheDocument();

    await user.click(within(folders).getByRole("button", { name: "Новая папка" }));
    await user.keyboard("{Escape}");
    expect(
      within(folders).queryByRole("textbox", { name: "Название папки" }),
    ).not.toBeInTheDocument();
  });
});
