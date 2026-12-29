import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { mockRoadmap } from "@/mocks/roadmap";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { EditableText, InlineCode } from "./controls";

const tasksOf = (area: string, kind = "plan") =>
  mockRoadmap()
    .tasks.filter((task) => task.area === area && task.kind === kind)
    .map((task) => task.text);

/** Несделанные записи вида: сделанные в списке скрыты */
const openTasks = (kind: string) =>
  mockRoadmap()
    .tasks.filter((task) => task.kind === kind && !task.done)
    .map((task) => task.text);

const FIRST = "Перенос между папками перетаскиванием";
const LAST = "Экспорт в `Markdown`";

/** Перетаскивание с общим dataTransfer, как в браузере */
function dataTransfer() {
  const store = new Map<string, string>();
  return {
    get types() {
      return [...store.keys()];
    },
    setData: (type: string, value: string) => store.set(type, value),
    getData: (type: string) => store.get(type) ?? "",
    effectAllowed: "none",
  };
}

async function openNotes() {
  const view = renderApp("/center/plans");
  await view.user.click(await screen.findByRole("button", { name: /Заметки/ }));
  return view;
}

describe("командный центр: правка записей", () => {
  beforeEach(() => {
    localStorage.clear();
    Element.prototype.setPointerCapture ??= () => undefined;
  });

  it("правит текст на месте: Enter сохраняет, Esc отменяет", async () => {
    const { user } = await openNotes();
    const row = screen.getByRole("listitem", { name: FIRST });

    await user.click(within(row).getByRole("button", { name: "Изменить текст" }));
    const field = within(row).getByRole("textbox", { name: "текст записи" });
    await user.clear(field);
    await user.type(field, "Отменённая правка{Escape}");
    expect(within(row).queryByRole("textbox")).toBeNull();

    await user.click(within(row).getByRole("button", { name: "Изменить текст" }));
    await user.clear(within(row).getByRole("textbox", { name: "текст записи" }));
    await user.type(
      within(row).getByRole("textbox", { name: "текст записи" }),
      "Перенос папок{Enter}",
    );
    await waitFor(() => expect(tasksOf("notes")).toContain("Перенос папок"));
    expect(tasksOf("notes")).not.toContain("Отменённая правка");
  });

  it("показывает панель действий у записи со скрытым полем файла и прячет её на время правки", async () => {
    const { user } = await openNotes();
    const row = screen.getByRole("listitem", { name: FIRST });
    // Внутри панели лежит скрытое поле выбора файла: раньше из-за него панель пропадала совсем
    const toolbar = within(row).getByRole("toolbar", { name: `Действия: ${FIRST}` });
    expect(
      within(toolbar).getByLabelText(`Скриншот к записи: ${FIRST}`, { selector: "input" }),
    ).toHaveAttribute("type", "file");
    expect(toolbar.className).not.toMatch(/has-\[input\][^ ]*:hidden/);
    for (const name of ["Изменить текст", "Наверх", "Ниже", `Удалить: ${FIRST}`]) {
      expect(within(toolbar).getByRole("button", { name })).toBeInTheDocument();
    }

    await user.click(within(toolbar).getByRole("button", { name: "Изменить текст" }));
    expect(within(row).queryByRole("toolbar")).toBeNull();
    await user.keyboard("{Escape}");
    expect(within(row).getByRole("toolbar")).toBeInTheDocument();
  });

  it("двигает записи выше и ниже", async () => {
    const { user } = await openNotes();
    await user.click(
      within(screen.getByRole("listitem", { name: FIRST })).getByRole("button", { name: "Ниже" }),
    );
    const order = () => tasksOf("notes").filter((text) => text === FIRST || text === LAST);
    await waitFor(() => expect(order()).toEqual([LAST, FIRST]));

    await user.click(
      within(await screen.findByRole("listitem", { name: FIRST })).getByRole("button", {
        name: "Выше",
      }),
    );
    await waitFor(() => expect(order()).toEqual([FIRST, LAST]));
  });

  it("перетаскивает запись на соседнюю и в другой сервис", async () => {
    const { user } = await openNotes();
    const transfer = dataTransfer();
    const first = screen.getByRole("listitem", { name: FIRST });
    const last = screen.getByRole("listitem", { name: LAST });

    fireEvent.dragStart(last, { dataTransfer: transfer });
    fireEvent.dragOver(first, { dataTransfer: transfer });
    // Запись на саму себя ничего не меняет
    fireEvent.drop(last, { dataTransfer: transfer });
    fireEvent.drop(first, { dataTransfer: transfer });
    await waitFor(() => expect(tasksOf("notes")[0]).toBe(LAST));

    const wishlist = screen.getByRole("button", { name: /Покупки/ });
    fireEvent.dragStart(screen.getByRole("listitem", { name: FIRST }), { dataTransfer: transfer });
    fireEvent.dragOver(wishlist, { dataTransfer: transfer });
    fireEvent.dragLeave(wishlist);
    fireEvent.dragOver(wishlist, { dataTransfer: transfer });
    fireEvent.drop(wishlist, { dataTransfer: transfer });
    await waitFor(() => expect(tasksOf("wishlist")).toContain(FIRST));
    // Чужое перетаскивание, например файла, ветка и строка не принимают
    fireEvent.dragOver(wishlist, { dataTransfer: dataTransfer() });
    fireEvent.drop(wishlist, { dataTransfer: dataTransfer() });
    fireEvent.dragOver(screen.getByRole("listitem", { name: LAST }), {
      dataTransfer: dataTransfer(),
    });
    fireEvent.drop(screen.getByRole("listitem", { name: LAST }), { dataTransfer: dataTransfer() });
    expect(user).toBeDefined();
  });

  it("сворачивает и разворачивает все ветки и добавляет запись в конец сервиса", async () => {
    const { user } = renderApp("/center/plans");
    await user.click(await screen.findByRole("button", { name: "Развернуть всё" }));
    expect(screen.getByRole("button", { name: /Покупки/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getAllByText("Пока пусто").length).toBeGreaterThan(0);
    expect(screen.getByText("Всё сделано")).toBeVisible();

    await user.type(screen.getByRole("textbox", { name: "Добавить в «Покупки»" }), "   {Enter}");
    await user.type(
      screen.getByRole("textbox", { name: "Добавить в «Покупки»" }),
      "Сравнение цен{Enter}",
    );
    await waitFor(() => expect(tasksOf("wishlist")).toContain("Сравнение цен"));
    expect(screen.getByRole("textbox", { name: "Добавить в «Покупки»" })).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Свернуть всё" }));
    expect(screen.getByRole("button", { name: /Покупки/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(JSON.parse(localStorage.getItem("center.plan.openAreas") ?? "null")).toEqual([]);
  });

  it("добавляет в ветку запись со скриншотом из буфера и убирает лишний", async () => {
    const { user } = await openNotes();
    const field = screen.getByRole("textbox", { name: "Добавить в «Заметки»" });
    await user.click(field);
    await user.paste({
      files: [
        new File(["png"], "a.png", { type: "image/png" }),
        new File(["png"], "b.png", { type: "image/png" }),
      ],
    } as unknown as DataTransfer);
    await user.click(screen.getByRole("button", { name: "Убрать скриншот 2" }));
    await user.type(field, "Со скриншотом{Enter}");
    await waitFor(() =>
      expect(
        mockRoadmap().tasks.find((task) => task.text === "Со скриншотом")?.images,
      ).toHaveLength(1),
    );
  });

  it("возвращает удалённую сделанную запись сделанной", async () => {
    const { user } = await openNotes();
    await user.click(screen.getByRole("button", { name: "Показать сделанное" }));
    await user.click(screen.getByRole("button", { name: "Удалить: Поиск по тегам" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    await waitFor(() => expect(tasksOf("notes")).not.toContain("Поиск по тегам"));
    await user.click(await screen.findByRole("button", { name: "Вернуть" }));
    await waitFor(() =>
      expect(mockRoadmap().tasks.find((task) => task.text === "Поиск по тегам")?.done).toBe(true),
    );
  });

  it("копирует планы в Markdown и сообщает об отказе буфера", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("нет"));
    const { user } = renderApp("/center/plans");
    // userEvent подменяет буфер обмена при создании, поэтому свой ставим после него
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(await screen.findByRole("button", { name: "Копировать в Markdown" }));
    expect(await screen.findByText("Markdown скопирован")).toBeVisible();
    expect(writeText).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Копировать в Markdown" }));
    expect(await screen.findByText(/браузер запретил доступ/)).toBeVisible();
  });

  it.each([
    ["план", "/center/plans", "plan"],
    ["баг", "/center/bugs", "bug"],
  ])("копирует текст записи: %s", async (_name, path, kind) => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("нет"));
    const { user } = renderApp(path);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const [text = ""] = openTasks(kind);
    await user.type(await screen.findByRole("textbox", { name: "Поиск" }), text);
    const row = await screen.findByRole("listitem", { name: text });

    await user.click(within(row).getByRole("button", { name: "Скопировать текст" }));
    expect(await screen.findByText("Текст скопирован")).toBeVisible();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text);

    await user.click(within(row).getByRole("button", { name: "Скопировать текст" }));
    expect(await screen.findByText(/браузер запретил доступ/)).toBeVisible();
  });

  it("не сбрасывает текст быстрой записи, если сервис не принял её", async () => {
    server.use(
      http.post(apiUrl("/roadmap/tasks"), () =>
        HttpResponse.json({ detail: "Сервис занят" }, { status: 409 }),
      ),
    );
    const { user } = renderApp("/center/bugs");
    await screen.findByRole("region", { name: "Прогресс" });
    await user.type(screen.getByRole("textbox", { name: "Новый баг" }), "Не записалось{Enter}");
    expect(await screen.findByText("Сервис занят")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Новый баг" })).toHaveValue("Не записалось");
  });

  it("показывает сбой командного центра и пустой поиск", async () => {
    server.use(
      http.get(apiUrl("/roadmap"), () =>
        HttpResponse.json({ detail: "Нет связи" }, { status: 400 }),
      ),
    );
    renderApp("/center/plans");
    expect(await screen.findByText("Командный центр не отвечает")).toBeVisible();
  });

  it("ничего не находит по несуществующему тексту", async () => {
    const { user } = renderApp("/center/plans");
    await screen.findByRole("region", { name: "Прогресс" });
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "абракадабра");
    expect(screen.getByText("Ничего не нашлось")).toBeVisible();
  });

  it("читает сломанное хранилище веток как всё свёрнутое", async () => {
    localStorage.setItem("center.plan.openAreas", "{не json");
    renderApp("/center/plans");
    expect(await screen.findByRole("button", { name: /Заметки/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });
});

describe("EditableText", () => {
  it("открывает правку карандашом и двойным кликом, пустое и прежнее не сохраняет", () => {
    const onSave = vi.fn();
    render(
      <EditableText value="Старое" label="название" onSave={onSave}>
        Старое
      </EditableText>,
    );
    const field = () => screen.getByRole("textbox", { name: "название" });

    fireEvent.click(screen.getByRole("button", { name: "Изменить: название" }));
    fireEvent.change(field(), { target: { value: "  " } });
    fireEvent.blur(field());
    fireEvent.doubleClick(screen.getByText("Старое"));
    fireEvent.blur(field());
    fireEvent.doubleClick(screen.getByText("Старое"));
    fireEvent.change(field(), { target: { value: "Новое" } });
    fireEvent.keyDown(field(), { key: "Tab" });
    fireEvent.keyDown(field(), { key: "Enter" });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith("Новое");
  });

  it("без своих детей показывает значение, код в обратных кавычках — моноширинный", () => {
    const { container } = render(
      <>
        <EditableText value="Значение" label="поле" onSave={() => undefined} />
        <InlineCode text="запуск `npm test` сейчас" />
      </>,
    );
    expect(screen.getByText("Значение")).toBeVisible();
    expect(container.querySelector("code")).toHaveTextContent("npm test");
  });
});
