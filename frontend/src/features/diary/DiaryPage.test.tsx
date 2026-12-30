import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_TEMPLATES,
  diaryEntries,
  diaryTemplates,
  mockEntry,
  mockPhoto,
  mockTemplate,
  resetDiary,
} from "@/mocks/diary";
import { mockPlanItem, plannerItems, resetPlanner } from "@/mocks/planner";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

import { diaryApi } from "./api";

const TODAY = "2026-12-15";

const sea = mockPhoto({ caption: "Закат", tags: ["море", "отпуск"] });
const cat = mockPhoto({ caption: "Барсик", tags: ["кот"] });

const todayEntry = mockEntry({
  entry_date: TODAY,
  title: "Первый снег",
  text: "Гуляли в парке",
  photos: [cat],
});
const yearAgoEntry = mockEntry({ entry_date: "2025-12-15", title: "Ужин с семьёй" });
const twoYearsAgo = mockEntry({ entry_date: "2024-12-15", photos: [sea] });
const summer = mockEntry({ entry_date: "2026-07-01", text: "Лето" });

beforeEach(() => {
  // Подменяем только дату: таймеры остаются настоящими для user-event и TanStack Query
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
  resetDiary([todayEntry, yearAgoEntry, twoYearsAgo, summer]);
});

afterEach(() => {
  vi.useRealTimers();
});

/** Открыть запись дня в редакторе: по умолчанию записи показываются только для чтения */
async function openEditor(user: ReturnType<typeof renderApp>["user"], scope?: HTMLElement) {
  const root = scope ? within(scope) : screen;
  await user.click(await root.findByRole("button", { name: "Изменить" }));
}

describe("календарь дневника", () => {
  it("показывает дни месяца с записями и пустые дни", async () => {
    renderApp("/diary");

    expect(await screen.findByRole("heading", { name: "декабрь 2026" })).toBeInTheDocument();
    expect(
      await screen.findByRole("link", { name: "2026-12-15: записей 1, фото 1" }),
    ).toHaveAttribute("href", "/diary/day/2026-12-15");
    expect(screen.getByRole("link", { name: "2026-12-14: нет записей" })).toBeInTheDocument();
  });

  it("листает месяцы и возвращается к текущему", async () => {
    const { user, router } = renderApp("/diary?month=2026-07");

    expect(
      await screen.findByRole("link", { name: "2026-07-01: записей 1, фото 0" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Следующий месяц" }));
    expect(router.state.location.search).toBe("?month=2026-08");
    await user.click(screen.getByRole("button", { name: "Предыдущий месяц" }));
    await user.click(screen.getByRole("button", { name: "Предыдущий месяц" }));
    expect(router.state.location.search).toBe("?month=2026-06");
    await user.click(screen.getByRole("button", { name: "Этот месяц" }));
    expect(router.state.location.search).toBe("?month=2026-12");
  });

  it("выбирает месяц и год по нажатию на название месяца", async () => {
    const { user, router } = renderApp("/diary?month=2026-12");

    await user.click(await screen.findByRole("button", { name: "декабрь 2026" }));
    const picker = await screen.findByRole("dialog", { name: "Выбрать месяц и год" });
    expect(within(picker).getByRole("button", { name: "дек." })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(picker).getByRole("button", { name: "Предыдущий год" }));
    await user.click(within(picker).getByRole("button", { name: "Предыдущий год" }));
    expect(picker).toHaveTextContent("2024");
    await user.click(within(picker).getByRole("button", { name: "март" }));

    expect(router.state.location.search).toBe("?month=2024-03");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "март 2024" })).toBeInTheDocument();

    // Открытый заново выбор начинается с года показанного месяца, а не с пролистанного
    await user.click(screen.getByRole("button", { name: "март 2024" }));
    await user.click(screen.getByRole("button", { name: "Следующий год" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "март 2024" }));
    const reopened = screen.getByRole("dialog");
    expect(reopened).toHaveTextContent("2024");
    await user.click(within(reopened).getByRole("button", { name: "Этот месяц" }));
    expect(router.state.location.search).toBe(`?month=${TODAY.slice(0, 7)}`);
  });

  it("открывает другой день по нажатию на дату дня", async () => {
    const { user, router } = renderApp("/diary/day/2026-12-15");

    await user.click(await screen.findByRole("button", { name: "Вторник, 15 декабря" }));
    const picker = await screen.findByRole("dialog", { name: "Выбрать другой день" });
    expect(within(picker).getByRole("button", { name: "15 декабря 2026 г." })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(picker).getByRole("button", { name: "Следующий месяц" }));
    await user.click(within(picker).getByRole("button", { name: "Предыдущий месяц" }));
    await user.click(within(picker).getByRole("button", { name: "3 декабря 2026 г." }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/day/2026-12-03"));

    await user.click(await screen.findByRole("button", { name: "Четверг, 3 декабря" }));
    await user.click(screen.getByRole("button", { name: "Сменить месяц и год: декабрь 2026" }));
    await user.click(screen.getByRole("button", { name: "Предыдущий год" }));
    await user.click(screen.getByRole("button", { name: "Следующий год" }));
    await user.click(screen.getByRole("button", { name: "Предыдущий год" }));
    await user.click(screen.getByRole("button", { name: "июль" }));
    await user.click(screen.getByRole("button", { name: "21 июля 2025 г." }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/day/2025-07-21"));

    await user.click(await screen.findByRole("button", { name: "Понедельник, 21 июля 2025" }));
    await user.click(screen.getByRole("button", { name: "Сегодня" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/diary/day/${TODAY}`));
  });

  it("вспоминает записи прошлых лет за сегодня", async () => {
    renderApp("/diary");

    const onThisDay = await screen.findByRole("region", { name: "В этот день" });
    const cards = await within(onThisDay).findAllByRole("link");
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual([
      "1 год назад: Ужин с семьёй",
      "2 года назад: Закат",
    ]);
  });

  it("перемешивает случайные воспоминания по кнопке", async () => {
    let calls = 0;
    server.use(
      http.get(apiUrl("/diary/memories/random"), () => {
        calls += 1;
        return HttpResponse.json(calls === 1 ? [summer] : [yearAgoEntry]);
      }),
    );
    const { user } = renderApp("/diary");
    const memories = await screen.findByRole("region", { name: "Воспоминания" });

    expect(await within(memories).findByRole("link", { name: /Лето/ })).toBeInTheDocument();
    await user.click(within(memories).getByRole("button", { name: "Перемешать" }));
    expect(await within(memories).findByRole("link", { name: /Ужин с семьёй/ })).toBeVisible();
  });

  it("сообщает, что вспоминать пока нечего", async () => {
    resetDiary([]);
    renderApp("/diary");

    expect(await screen.findByText(/в прошлые годы записей нет/)).toBeInTheDocument();
    expect(await screen.findByText(/появятся случайные записи/)).toBeInTheDocument();
  });

  it("показывает ошибки календаря и воспоминаний", async () => {
    const failure = () => HttpResponse.json({ detail: "Diary недоступен" }, { status: 400 });
    server.use(
      http.get(apiUrl("/diary/calendar"), failure),
      http.get(apiUrl("/diary/memories/on-this-day"), failure),
      http.get(apiUrl("/diary/memories/random"), failure),
    );
    renderApp("/diary");

    expect(await screen.findByRole("alert")).toHaveTextContent("Diary недоступен");
    expect(await screen.findAllByText(/Не удалось загрузить: Diary недоступен/)).toHaveLength(2);
  });
});

describe("день дневника", () => {
  it("открывает день с заметкой, фото и тегами", async () => {
    renderApp(`/diary/day/${TODAY}`);

    expect(await screen.findByRole("heading", { name: "Вторник, 15 декабря" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Первый снег" })).toBeInTheDocument();
    expect(screen.getByText("Гуляли в парке")).toBeInTheDocument();
    // Запись открывается для чтения: полей ввода нет, пока не нажата «Изменить»
    expect(screen.queryByLabelText("Заголовок")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Барсик" })).toHaveAttribute(
      "src",
      `/api/diary/photos/${cat.id_}/content`,
    );
    expect(screen.getByRole("link", { name: "#кот" })).toHaveAttribute(
      "href",
      `/diary/photos/${encodeURIComponent("кот")}`,
    );
  });

  it("переходит на соседние дни и на год назад", async () => {
    const { user, router } = renderApp(`/diary/day/${TODAY}`);

    await user.click(await screen.findByRole("link", { name: "Год назад" }));
    expect(router.state.location.pathname).toBe("/diary/day/2025-12-15");
    expect(await screen.findByRole("heading", { name: "Ужин с семьёй" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Следующий день" }));
    expect(router.state.location.pathname).toBe("/diary/day/2025-12-16");
    await user.click(screen.getByRole("link", { name: "Предыдущий день" }));
    await user.click(screen.getByRole("link", { name: "Предыдущий день" }));
    expect(router.state.location.pathname).toBe("/diary/day/2025-12-14");
    await user.click(screen.getByRole("link", { name: "декабрь 2025" }));
    // Страница календаря загружается отдельно: адрес меняется не сразу после нажатия
    await waitFor(() => expect(router.state.location.search).toBe("?month=2025-12"));
  });

  it("создаёт запись в пустой день и сохраняет заметку", async () => {
    const { user } = renderApp("/diary/day/2026-12-01");

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    const title = await screen.findByLabelText("Заголовок");
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();
    await user.type(title, "Ёлка");
    await user.type(screen.getByLabelText("Заметка"), "Нарядили всей семьёй");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Запись сохранена")).toBeInTheDocument();
    const saved = diaryEntries().find((entry) => entry.entry_date === "2026-12-01");
    expect(saved).toMatchObject({ title: "Ёлка", text: "Нарядили всей семьёй" });
  });

  it("очищает поля пустыми значениями, а брошенный черновик не сохраняет", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.clear(await screen.findByLabelText("Заголовок"));
    await user.clear(screen.getByLabelText("Заметка"));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(diaryEntries()[0]).toMatchObject({ title: null, text: null }));
    // После сохранения запись возвращается к просмотру
    expect(await screen.findByRole("button", { name: "Изменить" })).toBeInTheDocument();
    const before = diaryEntries().length;

    await user.click(screen.getByRole("button", { name: "Ещё запись" }));
    const draft = screen.getByRole("article", { name: "Новая запись" });
    expect(within(draft).getByLabelText("Заголовок")).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Ещё запись" })).not.toBeInTheDocument();
    await user.type(within(draft).getByLabelText("Заметка"), "   ");
    expect(within(draft).getByRole("button", { name: "Сохранить" })).toBeDisabled();
    await user.click(within(draft).getByRole("button", { name: "Отменить запись" }));

    expect(screen.queryByRole("article", { name: "Новая запись" })).not.toBeInTheDocument();
    expect(diaryEntries()).toHaveLength(before);
  });

  it("создаёт запись из одних фото и оставляет её в редакторе, а уход со страницы черновик не сохраняет", async () => {
    const { user } = renderApp("/diary/day/2026-12-02");

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.click(screen.getByRole("link", { name: "Предыдущий день" }));
    await screen.findByRole("button", { name: "Новая запись" });
    expect(diaryEntries().some((entry) => entry.entry_date === "2026-12-02")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Новая запись" }));
    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["png"], "snow.png", { type: "image/png" }),
    );

    expect(await screen.findByText("Добавлено: 1 фото")).toBeInTheDocument();
    const saved = diaryEntries().find((entry) => entry.entry_date === "2026-12-01");
    expect(saved).toMatchObject({ title: null, text: null });
    expect(saved?.photos).toHaveLength(1);
    await waitFor(() =>
      expect(screen.queryByRole("article", { name: "Новая запись" })).not.toBeInTheDocument(),
    );
    // Первое фото сохраняет запись, но не закрывает правку: можно дописать текст и добавить ещё
    expect(
      await screen.findByRole("button", { name: "Закончить редактирование" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Файлы фото и видео")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Фото и видео записи" })).toBeInTheDocument();
  });

  it("сворачивает длинный текст и переносит к выбранной записи дня", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView() {
      scrolled.push(this);
    };
    resetDiary([
      mockEntry({ entry_date: TODAY, title: "Бесы", text: "Роман Достоевского. ".repeat(100) }),
      mockEntry({ entry_date: TODAY, text: "Короткая заметка" }),
    ]);
    const { user } = renderApp(`/diary/day/${TODAY}`);

    const long = await screen.findByRole("article", { name: "Бесы" });
    const more = within(long).getByRole("button", { name: "Показать полностью" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    await user.click(within(long).getByRole("button", { name: "Свернуть" }));
    expect(within(long).getByRole("button", { name: "Показать полностью" })).toBeVisible();
    const short = screen.getByRole("article", { name: "Запись" });
    expect(within(short).queryByRole("button", { name: "Показать полностью" })).toBeNull();

    const nav = screen.getByRole("navigation", { name: "Перейти к записи" });
    await user.click(within(nav).getByRole("button", { name: "Короткая заметка" }));
    expect(scrolled.at(-1)).toBe(short.parentElement);
  });

  it("различает в навигации записи без заголовка", async () => {
    const quotes = mockTemplate({ name: "Цитата", fields: [], display: "quote" });
    const at = (hour: number) => ({ entry_date: TODAY, created_at: `${TODAY}T0${hour}:00:00Z` });
    resetDiary(
      [
        mockEntry({ ...at(1), template_id: quotes.id_, text: "Красота спасёт мир" }),
        mockEntry({ ...at(2), template_id: quotes.id_, text: "Рукописи не горят" }),
        mockEntry({ ...at(3), photos: [mockPhoto({})] }),
        mockEntry({ ...at(4), photos: [mockPhoto({})] }),
      ],
      [quotes],
    );
    renderApp(`/diary/day/${TODAY}`);

    const nav = await screen.findByRole("navigation", { name: "Перейти к записи" });
    await within(nav).findByText("Красота спасёт мир");
    const names = within(nav).getAllByRole("button");
    expect(names.map((button) => button.textContent)).toEqual([
      "Красота спасёт мир",
      "Рукописи не горят",
      "Фото 1",
      "Фото 2",
    ]);
  });

  it("оставляет запись на месте черновика после первого фото", async () => {
    const awards = mockTemplate({ name: "Ачивка", fields: [], counts_as_activity: false });
    const at = (hour: number) => `${TODAY}T0${hour}:00:00Z`;
    const morning = mockEntry({ entry_date: TODAY, title: "Утро", created_at: at(1) });
    const noon = mockEntry({ entry_date: TODAY, title: "Полдень", created_at: at(2) });
    const award = mockEntry({
      entry_date: TODAY,
      title: "Награда",
      template_id: awards.id_,
      created_at: at(3),
    });
    resetDiary([morning, noon, award], [awards]);
    // Настоящий сервис упорядочивает записи одного дня по случайному UUID: новая — первой
    server.use(
      http.get(apiUrl("/diary/entries"), () =>
        HttpResponse.json({ items: diaryEntries().reverse(), next_cursor: null }),
      ),
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);
    const names = () =>
      within(screen.getByRole("region", { name: "Записи дня" }))
        .getAllByRole("article")
        .map((article) => article.getAttribute("aria-label"));

    await user.click(await screen.findByRole("button", { name: "Ещё запись" }));
    await waitFor(() => expect(names()).toEqual(["Утро", "Полдень", "Новая запись", "Награда"]));
    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["png"], "snow.png", { type: "image/png" }),
    );

    await screen.findByRole("button", { name: "Закончить редактирование" });
    await waitFor(() => expect(names()).toEqual(["Утро", "Полдень", "Запись", "Награда"]));
  });

  it("не сохраняет второй раз файл, который уже есть в этом дне", async () => {
    resetDiary([]);
    const { user } = renderApp("/diary/day/2026-12-03");
    const snow = () => new File(["same-bytes"], "snow.png", { type: "image/png" });

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.type(screen.getByLabelText("Заголовок"), "Утро");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await openEditor(user, await screen.findByRole("article", { name: "Утро" }));
    const card = screen.getByRole("article", { name: "Утро" });
    // Один и тот же файл выбран дважды за раз: сохраняется только первый.
    // Тосты sonner переживают тест, поэтому подписи здесь не совпадают с соседними тестами
    const rain = new File(["other-bytes"], "rain.png", { type: "image/png" });
    await user.upload(within(card).getByLabelText("Файлы фото и видео"), [snow(), snow(), rain]);

    expect(await screen.findByText("Уже есть в этом дне: 1 фото")).toBeInTheDocument();
    expect(screen.getByText("Добавлено: 2 фото")).toBeInTheDocument();
    await waitFor(() => expect(diaryEntries()[0]?.photos).toHaveLength(2));

    // Файлы можно перетащить на карточку записи вместо выбора в диалоге
    const dropped = ["hail", "fog", "wind"].map(
      (name) => new File([`${name}-bytes`], `${name}.png`, { type: "image/png" }),
    );
    fireEvent.drop(screen.getByRole("article", { name: "Утро" }), {
      dataTransfer: { files: dropped, items: [], types: ["Files"] },
    });
    expect(await screen.findByText("Добавлено: 3 фото")).toBeInTheDocument();
    await waitFor(() => expect(diaryEntries()[0]?.photos).toHaveLength(5));

    // Черновик только из такого файла не оставляет пустую запись
    await user.click(screen.getByRole("button", { name: "Ещё запись" }));
    await user.upload(
      within(screen.getByRole("article", { name: "Новая запись" })).getByLabelText(
        "Файлы фото и видео",
      ),
      snow(),
    );
    await waitFor(() =>
      expect(screen.queryByRole("article", { name: "Новая запись" })).not.toBeInTheDocument(),
    );
    expect(diaryEntries()).toHaveLength(1);
  });

  it("загружает несколько фото и сообщает об отклонённом файле", async () => {
    server.use(
      http.post(apiUrl("/diary/entries/:id/photos"), async ({ request }) => {
        const file = (await request.formData()).get("file") as Blob;
        return (await file.text()) === "bad"
          ? HttpResponse.json({ detail: "Файл не является изображением" }, { status: 415 })
          : HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.upload(await screen.findByLabelText("Файлы фото и видео"), [
      new File(["png"], "a.png", { type: "image/png" }),
      new File(["bad"], "bad.png", { type: "image/png" }),
    ]);

    expect(await screen.findByText("Добавлено: 1 фото")).toBeInTheDocument();
    expect(await screen.findByText("Файл не является изображением")).toBeInTheDocument();
  });

  it("не отправляет HEIC и объясняет, какие форматы принимаются", async () => {
    let uploads = 0;
    server.use(
      http.post(apiUrl("/diary/entries/:id/photos"), () => {
        uploads += 1;
        return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);
    await openEditor(user);
    const input = await screen.findByLabelText("Файлы фото и видео");
    expect(input).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm",
    );

    // Выбор «Все файлы» в диалоге обходит accept, поэтому проверяем и сам список файлов
    fireEvent.change(input, {
      target: {
        files: [
          new File(["heic"], "IMG_0001.HEIC", { type: "image/heic" }),
          new File(["png"], "a.png", { type: "image/png" }),
        ],
      },
    });

    expect(
      await screen.findByText(/1 не загружено\. Подходят фото JPEG, PNG, GIF, WebP и видео MP4/),
    ).toBeInTheDocument();
    await waitFor(() => expect(uploads).toBe(1));
  });

  it("добавляет фото в мок и показывает его в записи", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.upload(
      await screen.findByLabelText("Файлы фото и видео"),
      new File(["png"], "garden.png", { type: "image/png" }),
    );

    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /Открыть фото/ })).toHaveLength(2),
    );
  });

  it("загружает видео по порядку выбора и показывает его в записи и календаре", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.upload(await screen.findByLabelText("Файлы фото и видео"), [
      new File(["mp4"], "first.mp4", { type: "video/mp4" }),
      new File(["png"], "second.png", { type: "image/png" }),
      new File(["mov"], "third.mov", { type: "video/quicktime" }),
    ]);

    expect(await screen.findByText("Добавлено: 1 фото и 2 видео")).toBeInTheDocument();
    const photos = diaryEntries()[0]?.photos ?? [];
    expect(photos.map((photo) => photo.content_type)).toEqual([
      "image/svg+xml",
      "video/mp4",
      "image/png",
      "video/quicktime",
    ]);
    await waitFor(() =>
      expect(
        screen.getAllByRole("button", { name: "Открыть видео: Видео без подписи" }),
      ).toHaveLength(2),
    );

    await user.click(screen.getByRole("link", { name: "Календарь" }));
    expect(
      await screen.findByLabelText(`${TODAY}: записей 1, фото 2, видео 2`),
    ).toBeInTheDocument();
  });

  it("не отправляет слишком большое видео", async () => {
    let uploads = 0;
    server.use(
      http.post(apiUrl("/diary/entries/:id/photos"), () => {
        uploads += 1;
        return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);
    await openEditor(user);
    const big = new File(["x"], "trip.mp4", { type: "video/mp4" });
    Object.defineProperty(big, "size", { value: 501 * 1024 * 1024 });

    fireEvent.change(await screen.findByLabelText("Файлы фото и видео"), {
      target: { files: [big] },
    });

    expect(await screen.findByText("«trip.mp4» больше 500 МБ")).toBeInTheDocument();
    expect(uploads).toBe(0);
  });

  it("выбирает обложку дня из фото любой записи и показывает её в календаре", async () => {
    const lake = mockPhoto({ caption: "Озеро" });
    const clip = mockPhoto({ content_type: "video/mp4", caption: "Ролик", position: 1 });
    const forest = mockPhoto({ caption: "Лес" });
    resetDiary([
      mockEntry({
        entry_date: TODAY,
        title: "Утро",
        photos: [lake, clip],
        created_at: "2026-12-15T08:00:00Z",
      }),
      mockEntry({
        entry_date: TODAY,
        title: "Вечер",
        photos: [forest],
        created_at: "2026-12-15T20:00:00Z",
      }),
    ]);
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await user.click(await screen.findByRole("button", { name: "Обложка дня" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Обложка дня" }));
    // Видео обложкой не бывает, а пока ничего не выбрано, обложка — первое фото дня
    expect(dialog.getAllByRole("listitem")).toHaveLength(2);
    expect(dialog.getByRole("button", { name: "Озеро — обложка дня" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(dialog.getByRole("button", { name: "Сделать обложкой: Лес" }));

    expect(await screen.findByText("Обложка дня выбрана")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Обложка дня" })).not.toBeInTheDocument(),
    );
    const covers = diaryEntries().flatMap((entry) => entry.photos.filter((p) => p.day_cover));
    expect(covers.map((photo) => photo.caption)).toEqual(["Лес"]);
    const calendar = await diaryApi.calendar(2026, 12);
    expect(calendar.find((day) => day.date === TODAY)?.coverSrc).toContain(forest.id_);
  });

  it("не предлагает выбирать обложку дня, если фото в дне одно", async () => {
    resetDiary([mockEntry({ entry_date: TODAY, title: "Поход", photos: [mockPhoto()] })]);
    renderApp(`/diary/day/${TODAY}`);

    expect(await screen.findByRole("article", { name: "Поход" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Обложка дня" })).not.toBeInTheDocument();
  });

  it("делает выбранное фото обложкой записи, а видео обложкой не предлагает", async () => {
    const lake = mockPhoto({ caption: "Озеро", position: 0 });
    const clip = mockPhoto({ content_type: "video/mp4", caption: "Ролик", position: 1 });
    const forest = mockPhoto({ caption: "Лес", position: 2 });
    resetDiary([mockEntry({ entry_date: TODAY, title: "Поход", photos: [lake, clip, forest] })]);
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    const media = within(await screen.findByRole("list", { name: "Фото и видео записи" }));
    const [lakeCard, clipCard, forestCard] = media.getAllByRole("listitem") as HTMLElement[];
    expect(within(lakeCard as HTMLElement).getByText("Обложка")).toBeInTheDocument();
    expect(
      within(clipCard as HTMLElement).queryByRole("button", { name: "Сделать обложкой" }),
    ).not.toBeInTheDocument();

    await user.click(
      within(forestCard as HTMLElement).getByRole("button", { name: "Сделать обложкой" }),
    );
    await waitFor(() =>
      expect(diaryEntries()[0]?.photos.map((photo) => photo.caption)).toEqual([
        "Лес",
        "Озеро",
        "Ролик",
      ]),
    );
  });

  it("проигрывает видео, а если браузер не умеет — предлагает скачать", async () => {
    const video = mockPhoto({ content_type: "video/mp4", caption: "Салют", tags: ["праздник"] });
    resetDiary([mockEntry({ entry_date: TODAY, title: "Новый год", photos: [video] })]);
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.click(await screen.findByRole("button", { name: "Открыть видео: Салют" }));
    const dialog = await screen.findByRole("dialog", { name: "Видео" });
    const player = within(dialog).getByLabelText("Салют");
    expect(player).toHaveAttribute("controls");
    expect(within(dialog).getByText(/По тегу видео находится/)).toBeInTheDocument();

    fireEvent.error(player);
    expect(within(dialog).getByRole("alert")).toHaveTextContent("HEVC");
    expect(within(dialog).getByRole("link", { name: "Скачать видео" })).toHaveAttribute(
      "href",
      expect.stringContaining(`/diary/photos/${video.id_}/content`),
    );
  });

  it("показывает видео в поиске по тегу и в воспоминаниях", async () => {
    const video = mockPhoto({ content_type: "video/webm", tags: ["праздник"] });
    resetDiary([mockEntry({ entry_date: "2025-12-15", title: "Ёлка", photos: [video] })]);
    const { unmount } = renderApp("/diary/photos/праздник");
    const found = await screen.findByRole("link", { name: "15 декабря 2025: видео" });
    expect(found.querySelector("video")).toHaveAttribute("preload", "metadata");
    unmount();

    renderApp("/diary");
    const memory = await screen.findByRole("link", { name: "1 год назад: Ёлка" });
    expect(memory.querySelector("video")).toBeInTheDocument();
  });

  it("меняет подпись и теги фото", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.click(await screen.findByRole("button", { name: "Изменить фото" }));
    const dialog = await screen.findByRole("dialog");
    const caption = within(dialog).getByLabelText("Подпись");
    await user.clear(caption);
    await user.type(caption, "Барсик спит");
    await user.click(within(dialog).getByRole("button", { name: "Убрать тег кот" }));
    const tags = within(dialog).getByLabelText("Теги");
    await user.type(tags, "Кот{Enter}дом,");
    await user.type(tags, "уют");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(diaryEntries()[0]?.photos[0]).toMatchObject({
      caption: "Барсик спит",
      tags: ["кот", "дом", "уют"],
    });
    expect(await screen.findByRole("link", { name: "#уют" })).toBeInTheDocument();
  });

  it("убирает последний тег клавишей Backspace и закрывает окно без сохранения", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.click(await screen.findByRole("button", { name: "Открыть фото: Барсик" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Теги"), "{Backspace}");
    expect(within(dialog).queryByRole("list", { name: "Теги фото" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(diaryEntries()[0]?.photos[0]?.tags).toEqual(["кот"]);
  });

  it("оставляет окно фото открытым при ошибке сохранения", async () => {
    server.use(
      http.patch(apiUrl("/diary/photos/:id"), () =>
        HttpResponse.json({ detail: "Слишком длинный тег" }, { status: 422 }),
      ),
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.click(await screen.findByRole("button", { name: "Изменить фото" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Сохранить" }),
    );

    expect(await screen.findByText("Слишком длинный тег")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("удаляет фото и запись после подтверждения", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.click(await screen.findByRole("button", { name: "Удалить фото" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Фото удалено")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("img", { name: "Барсик" })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Удалить запись" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("«Первый снег»")).toBeVisible();
    expect(within(confirm).getByText(/Запись и все её фото/)).toBeVisible();
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));
    expect(await screen.findByText("Запись удалена")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Новая запись" })).toBeInTheDocument();
  });

  it("не даёт начать запись за день, который ещё не наступил", async () => {
    renderApp(`/diary/day/2026-12-16?template=${DEFAULT_TEMPLATES.SPORT.id_}`);

    expect(await screen.findByText(/Этот день ещё не наступил/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Новая запись" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Что запомнилось сегодня")).not.toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Новая запись" })).not.toBeInTheDocument();
  });

  it("сообщает о несуществующей дате", async () => {
    renderApp("/diary/day/2026-02-30");

    expect(await screen.findByText(/Такой даты нет/)).toBeInTheDocument();
  });

  it("показывает ошибку загрузки дня", async () => {
    server.use(
      http.get(apiUrl("/diary/entries"), () =>
        HttpResponse.json({ detail: "Сервис недоступен" }, { status: 400 }),
      ),
    );
    renderApp(`/diary/day/${TODAY}`);

    expect(await screen.findByRole("alert")).toHaveTextContent("Сервис недоступен");
  });

  it("сообщает об ошибке создания записи", async () => {
    server.use(
      http.post(apiUrl("/diary/entries"), () =>
        HttpResponse.json({ detail: "Не удалось создать" }, { status: 400 }),
      ),
    );
    const { user } = renderApp("/diary/day/2026-12-01");

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.type(screen.getByLabelText("Заголовок"), "Каток");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Не удалось создать")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: "Новая запись" })).toBeInTheDocument();
    expect(screen.getByLabelText("Заголовок")).toHaveValue("Каток");
  });
});

describe("фото по тегам", () => {
  it("показывает облако тегов, открывает фото тега и уже из него переходит к записи", async () => {
    const { user, router } = renderApp("/diary/photos");

    const cloud = await screen.findByRole("list", { name: "Теги" });
    expect(
      within(cloud)
        .getAllByRole("link")
        .map((link) => link.textContent),
    ).toEqual(["#кот1", "#море1", "#отпуск1"]);
    await user.click(within(cloud).getByRole("link", { name: /море/ }));
    expect(await screen.findByRole("heading", { name: "#море" })).toBeInTheDocument();
    expect(within(cloud).getByRole("link", { name: /море/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.click(await screen.findByRole("link", { name: "15 декабря 2024: Закат" }));
    // Сначала открывается само фото, день — только по кнопке
    expect(router.state.location.pathname).toBe(`/diary/photos/${encodeURIComponent("море")}`);
    const viewer = await screen.findByRole("dialog");
    expect(within(viewer).getByRole("img", { name: "Закат" })).toBeInTheDocument();
    await user.click(within(viewer).getByRole("link", { name: /Перейти к записи/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/day/2024-12-15"));
  });

  it("прячет редкие теги под «Ещё» и снимает отбор повторным нажатием", async () => {
    const names = Array.from({ length: 22 }, (_, index) => `т${String(index + 10)}`);
    resetDiary([mockEntry({ entry_date: TODAY, photos: [mockPhoto({ tags: names })] })]);
    const { user, router } = renderApp("/diary/photos");

    const cloud = await screen.findByRole("list", { name: "Теги" });
    expect(within(cloud).getAllByRole("link")).toHaveLength(20);
    await user.click(within(cloud).getByRole("button", { name: "Ещё 2" }));
    await user.click(screen.getByRole("link", { name: /#т31/ }));
    expect(await screen.findByRole("heading", { name: "#т31" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Все теги" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ещё 2: #т31" })).toBeInTheDocument();

    await user.click(within(cloud).getByRole("link", { name: /#т10/ }));
    await user.click(await within(cloud).findByRole("link", { name: /#т10/, current: "page" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/photos"));
  });

  it("прокручивает день к записи с фото и открывает карусель на нём", async () => {
    const scrolled: Element[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView() {
      scrolled.push(this);
    };
    const first = mockPhoto({ caption: "Берег" });
    const wanted = mockPhoto({ caption: "Маяк", tags: ["маяк"], position: 1 });
    const evening = mockEntry({ entry_date: TODAY, title: "Вечер", photos: [first, wanted] });
    resetDiary([mockEntry({ entry_date: TODAY, title: "Утро", photos: [cat] }), evening]);
    const { user } = renderApp("/diary/photos/маяк");

    await user.click(await screen.findByRole("link", { name: "15 декабря 2026: Маяк" }));
    await user.click(await screen.findByRole("link", { name: /Перейти к записи/ }));

    const article = await screen.findByRole("article", { name: "Вечер" });
    expect(within(article).getByText("2 / 2")).toBeInTheDocument();
    expect(within(article).getByRole("img", { name: "Маяк" })).toBeInTheDocument();
    expect(scrolled.length).toBeGreaterThan(0);
    expect(scrolled.every((element) => element.contains(article))).toBe(true);
    expect(article.parentElement).toHaveAttribute("aria-current", "true");
  });

  it("подсказывает, как завести теги, и сообщает о теге без фото", async () => {
    resetDiary([]);
    renderApp("/diary/photos/горы");

    expect(await screen.findByText(/Тегов пока нет/)).toBeInTheDocument();
    expect(await screen.findByText("С тегом #горы фото нет.")).toBeInTheDocument();
  });

  it("показывает ошибки загрузки тегов и фото", async () => {
    const failure = () => HttpResponse.json({ detail: "Сбой" }, { status: 400 });
    server.use(
      http.get(apiUrl("/diary/tags"), failure),
      http.get(apiUrl("/diary/photos"), failure),
    );
    renderApp("/diary/photos/море");

    expect(await screen.findByText("Не удалось загрузить теги: Сбой")).toBeInTheDocument();
    expect(await screen.findByText("Не удалось найти фото: Сбой")).toBeInTheDocument();
  });
});

describe("типы записей", () => {
  const { BODY, DANCE, QUOTE, SPORT, SORENESS } = DEFAULT_TEMPLATES;
  const templates = [QUOTE, DANCE, BODY, SPORT, SORENESS];

  it("показывает особую запись со значениями, списком и каруселью", async () => {
    const front = mockPhoto({ caption: "Спереди", tags: ["фигура"] });
    const side = mockPhoto({ position: 1, caption: "Сбоку" });
    resetDiary(
      [
        mockEntry({
          entry_date: TODAY,
          title: "Замеры",
          template_id: BODY.id_,
          values: { weight: 61.5, waist: 68 },
          photos: [front, side],
        }),
        mockEntry({
          entry_date: TODAY,
          title: "Тренировка",
          template_id: SPORT.id_,
          values: { exercises: [{ name: "Присед", sets: 4, reps: 8, weight: 50 }] },
        }),
      ],
      templates,
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);

    const body = await screen.findByRole("article", { name: "Замеры" });
    expect(await within(body).findByRole("link", { name: "Состояние тела" })).toHaveAttribute(
      "href",
      `/diary/progress/${BODY.id_}`,
    );
    const values = within(body).getByLabelText("Значения");
    expect(values).toHaveTextContent("Вес61,5 кг");
    expect(values).toHaveTextContent("Талия68 см");

    const carousel = within(body).getByRole("region", { name: "Фото и видео записи" });
    expect(within(carousel).getByText("1 / 2")).toBeInTheDocument();
    expect(within(carousel).getByText("Спереди")).toBeInTheDocument();
    expect(within(carousel).getByRole("link", { name: "#фигура" })).toBeInTheDocument();
    await user.click(within(carousel).getByRole("button", { name: "Следующее фото" }));
    expect(within(carousel).getByText("Сбоку")).toBeInTheDocument();
    await user.click(within(carousel).getByRole("button", { name: "Слайд 1" }));
    expect(within(carousel).getByText("Спереди")).toBeInTheDocument();

    // Листание в просмотрщике двигает и карусель: после закрытия видно то же фото
    await user.click(within(carousel).getByRole("link", { name: "Спереди" }));
    const viewer = screen.getByRole("dialog", { name: "1 / 2" });
    await user.keyboard("{ArrowRight}");
    expect(within(viewer).getByRole("img", { name: "Сбоку" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(carousel).getByText("2 / 2")).toBeInTheDocument();

    const sport = screen.getByRole("article", { name: "Тренировка" });
    const table = within(sport).getByRole("table", { name: "Упражнения" });
    expect(table).toHaveTextContent("Присед");
    expect(table).toHaveTextContent("50 кг");
  });

  it("показывает цитату крупно с автором и случайную цитату в календаре", async () => {
    resetDiary(
      [
        mockEntry({
          entry_date: "2026-12-10",
          text: "Делай, что должно",
          template_id: QUOTE.id_,
          values: { author: "Марк Аврелий", source: "Размышления" },
        }),
      ],
      templates,
    );
    const { unmount } = renderApp("/diary/day/2026-12-10");

    // Пока шаблоны грузятся, запись показывается обычным текстом
    expect(await screen.findByText("— Марк Аврелий, Размышления")).toBeInTheDocument();
    expect(screen.getByText("Делай, что должно").tagName).toBe("BLOCKQUOTE");
    expect(screen.queryByLabelText("Значения")).not.toBeInTheDocument();
    unmount();

    renderApp("/diary");
    const card = await screen.findByRole("region", { name: "Цитата" });
    expect(await within(card).findByText("Делай, что должно")).toBeInTheDocument();
  });

  it("показывает в воспоминаниях только обычные записи", async () => {
    resetDiary(
      [
        mockEntry({ entry_date: "2025-12-15", title: "Ёлка" }),
        mockEntry({
          entry_date: "2024-12-15",
          title: "Замеры",
          template_id: BODY.id_,
          values: { weight: 60 },
        }),
        mockEntry({ entry_date: "2023-12-15", title: "Вальс", template_id: DANCE.id_ }),
      ],
      templates,
    );
    renderApp("/diary");

    const section = await screen.findByRole("region", { name: "В этот день" });
    expect(await within(section).findByRole("link", { name: /Ёлка/ })).toBeInTheDocument();
    expect(within(section).queryByRole("link", { name: /Вальс/ })).not.toBeInTheDocument();
    expect(within(section).queryByRole("link", { name: /Замеры/ })).not.toBeInTheDocument();
  });

  it("не берёт обложкой дня фото скрытого из воспоминаний типа", async () => {
    resetDiary(
      [
        mockEntry({
          entry_date: "2026-12-10",
          template_id: BODY.id_,
          photos: [mockPhoto({ caption: "Фигура" })],
        }),
        mockEntry({
          entry_date: "2026-12-11",
          template_id: BODY.id_,
          photos: [mockPhoto({ caption: "Фигура" })],
        }),
        mockEntry({ entry_date: "2026-12-11", photos: [mockPhoto({ caption: "Прогулка" })] }),
      ],
      templates,
    );
    renderApp("/diary");

    const hidden = await screen.findByRole("link", { name: "2026-12-10: записей 1, фото 1" });
    expect(hidden.querySelector("img")).toBeNull();
    const mixed = screen.getByRole("link", { name: "2026-12-11: записей 2, фото 2" });
    expect(mixed.querySelector("img")).toHaveAttribute(
      "src",
      expect.stringContaining(String(diaryEntries()[2]?.photos[0]?.id_)),
    );
  });

  it("сохраняет запись с обязательным фото только вместе с фото", async () => {
    resetDiary([], templates);
    const { user } = renderApp("/diary/day/2026-12-05");

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.selectOptions(await screen.findByLabelText("Тип записи"), "Состояние тела");
    await user.type(screen.getByLabelText("Вес, кг"), "61,4");
    await user.type(screen.getByLabelText("Талия, см"), "68");
    expect(screen.getByRole("note")).toHaveTextContent("Для записи «Состояние тела» нужно фото");
    expect(screen.getByRole("button", { name: "Сохранить" })).toBeDisabled();

    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["body"], "body.png", { type: "image/png" }),
    );

    await waitFor(() => expect(diaryEntries()[0]?.photos).toHaveLength(1));
    const [saved] = diaryEntries();
    expect(saved).toMatchObject({ template_id: BODY.id_, values: { weight: 61.4, waist: 68 } });
    expect(saved?.photos).toHaveLength(1);
  });

  it("не сохраняет танец без видео", async () => {
    resetDiary([], templates);
    const { user } = renderApp("/diary/day/2026-12-06");

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.selectOptions(await screen.findByLabelText("Тип записи"), "Танцы");
    await user.type(screen.getByLabelText("Подо что танцую"), "Вальс");
    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["png"], "dance.png", { type: "image/png" }),
    );

    expect(await screen.findByText("Для записи «Танцы» нужно видео")).toBeInTheDocument();
    expect(diaryEntries()).toHaveLength(0);

    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["mp4"], "dance.mp4", { type: "video/mp4" }),
    );
    await waitFor(() => expect(diaryEntries()).toHaveLength(1));
    expect(diaryEntries()[0]).toMatchObject({ values: { music: "Вальс" } });
  });

  it("записывает упражнения по группам мышц и проверяет числа", async () => {
    resetDiary([], templates);
    resetPlanner([]);
    const { user, router } = renderApp(`/diary/day/2026-12-07?template=${SPORT.id_}`);

    expect(await screen.findByLabelText("Тип записи")).toHaveValue(SPORT.id_);
    const legs = screen.getByRole("region", { name: "Ноги" });
    await user.click(within(legs).getByRole("button", { name: "Добавить строку: Ноги" }));
    await user.type(screen.getByLabelText("Упражнение, Ноги, строка 1"), "Присед");
    await user.type(screen.getByLabelText("Подходы, Ноги, строка 1"), "4");
    await user.type(screen.getByLabelText("Рабочий вес, Ноги, строка 1"), "много");
    await user.selectOptions(screen.getByLabelText("Вес указан, Ноги, строка 1"), "общий");
    // Строки нумеруются внутри группы — так, как видны на экране
    await user.click(within(legs).getByRole("button", { name: "Добавить строку: Ноги" }));
    expect(screen.getByLabelText("Упражнение, Ноги, строка 2")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Убрать: Ноги, строка 2" }));
    expect(screen.queryByLabelText("Упражнение, Ноги, строка 2")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    expect(
      await screen.findByText("Проверь значения: Упражнения: Рабочий вес"),
    ).toBeInTheDocument();
    // Ошибка видна у самой ячейки, а не только во всплывающем сообщении
    const weight = screen.getByLabelText("Рабочий вес, Ноги, строка 1");
    expect(weight).toHaveAttribute("aria-invalid", "true");
    expect(weight).toHaveAccessibleDescription("Нужно число");
    expect(weight).toHaveAttribute("inputmode", "decimal");
    expect(diaryEntries()).toHaveLength(0);

    await user.clear(screen.getByLabelText("Рабочий вес, Ноги, строка 1"));
    await user.type(screen.getByLabelText("Рабочий вес, Ноги, строка 1"), "52,5");
    await user.click(screen.getByRole("button", { name: "Добавить строку: Пресс" }));
    await user.type(screen.getByLabelText("Упражнение, Пресс, строка 1"), "Мёртвый жук");
    await user.type(screen.getByLabelText("Рабочий вес, Пресс, строка 1"), "3");
    await user.selectOptions(
      screen.getByLabelText("Вес указан, Пресс, строка 1"),
      "на каждую руку",
    );
    // Нажатое и не заполненное «Добавить» в группе не попадает в запись
    await user.click(screen.getByRole("button", { name: "Добавить строку: Спина" }));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(diaryEntries()).toHaveLength(1));
    // После сохранения параметр уходит из адреса, и обновление не откроет черновик снова
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(diaryEntries()[0]?.values).toEqual({
      exercises: [
        { name: "Присед", group: "Ноги", sets: 4, weight: 52.5, weight_mode: "общий" },
        { name: "Мёртвый жук", group: "Пресс", weight: 3, weight_mode: "на каждую руку" },
      ],
    });
    expect(await screen.findByRole("table", { name: "Упражнения" })).toHaveTextContent(
      /Мёртвый жук.*3 кг.*на каждую руку/,
    );
    // На следующий день в плане — напоминание заполнить крепатуру со ссылкой на черновик
    await waitFor(() =>
      expect(plannerItems()).toEqual([
        expect.objectContaining({
          day: "2026-12-08",
          title: "Заполнить «Крепатура»",
          source: "diary",
          source_ref: SORENESS.id_,
        }),
      ]),
    );
  });

  it("не сохраняет отрицательные подходы и неправдоподобный вес", async () => {
    resetDiary([], templates);
    resetPlanner([]);
    const { user } = renderApp(`/diary/day/2026-12-07?template=${SPORT.id_}`);

    const legs = await screen.findByRole("region", { name: "Ноги" });
    await user.click(within(legs).getByRole("button", { name: "Добавить строку: Ноги" }));
    await user.type(screen.getByLabelText("Упражнение, Ноги, строка 1"), "Присед");
    await user.type(screen.getByLabelText("Подходы, Ноги, строка 1"), "-3");
    await user.type(screen.getByLabelText("Рабочий вес, Ноги, строка 1"), "99 999 999");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    expect(
      await screen.findByText("Проверь значения: Упражнения: Подходы, Упражнения: Рабочий вес"),
    ).toBeInTheDocument();
    const sets = screen.getByLabelText("Подходы, Ноги, строка 1");
    const weight = screen.getByLabelText("Рабочий вес, Ноги, строка 1");
    expect(sets).toHaveAttribute("aria-invalid", "true");
    expect(sets).toHaveAccessibleDescription(/^Число от 0 до 1\s000\s000$/);
    expect(weight).toHaveAccessibleDescription(/^Число от 0 до 1\s000$/);
    expect(diaryEntries()).toHaveLength(0);

    // Исправленное поле перестаёт краснеть сразу
    await user.clear(sets);
    await user.type(sets, "3");
    expect(sets).toHaveAttribute("aria-invalid", "false");
    expect(weight).toHaveAttribute("aria-invalid", "true");
  });

  it("не сообщает о напоминании снова, если оно уже стоит на следующий день", async () => {
    resetDiary([], templates);
    resetPlanner([
      mockPlanItem({
        day: "2026-12-11",
        title: "Заполнить «Крепатура»",
        source: "diary",
        source_ref: SORENESS.id_,
      }),
    ]);
    const success = vi.spyOn(toast, "success");
    const reminded = vi.fn();
    const onResponse = ({ request }: { request: Request }) => {
      if (request.method === "POST" && request.url.endsWith("/planner/items")) {
        reminded();
      }
    };
    server.events.on("response:mocked", onResponse);
    const { user } = renderApp(`/diary/day/2026-12-10?template=${SPORT.id_}`);

    const legs = await screen.findByRole("region", { name: "Ноги" });
    await user.click(within(legs).getByRole("button", { name: "Добавить строку: Ноги" }));
    await user.type(screen.getByLabelText("Упражнение, Ноги, строка 1"), "Присед");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(diaryEntries()).toHaveLength(1));
    // Планировщик ответил, что напоминание уже было: второго дела и второго тоста нет
    await waitFor(() => expect(reminded).toHaveBeenCalled());
    await waitFor(() => expect(success).toHaveBeenCalledWith("Запись сохранена"));
    expect(plannerItems()).toHaveLength(1);
    expect(success).not.toHaveBeenCalledWith(expect.stringContaining("Напоминание"));
    server.events.removeListener("response:mocked", onResponse);
    success.mockRestore();
  });

  it("убирает напоминание о крепатуре из плана вместе с удалённой тренировкой", async () => {
    const workout = mockEntry({ entry_date: "2026-12-10", template_id: SPORT.id_ });
    resetDiary([workout], templates);
    resetPlanner([
      mockPlanItem({
        day: "2026-12-11",
        title: "Заполнить «Крепатура»",
        source: "diary",
        source_ref: SORENESS.id_,
      }),
      mockPlanItem({ day: "2026-12-11", title: "Своё дело" }),
    ]);
    const { user } = renderApp("/diary/day/2026-12-10");

    await openEditor(user);
    await user.click(screen.getByRole("button", { name: "Удалить запись" }));
    const confirm = await screen.findByRole("alertdialog");
    expect(within(confirm).getByText("«Спорт»")).toBeVisible();
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));

    await waitFor(() => expect(diaryEntries()).toHaveLength(0));
    await waitFor(() => expect(plannerItems().map(({ title }) => title)).toEqual(["Своё дело"]));
  });

  it("оставляет напоминание, пока в дне есть другая тренировка", async () => {
    const morning = mockEntry({ entry_date: "2026-12-10", template_id: SPORT.id_, title: "Утро" });
    const evening = mockEntry({ entry_date: "2026-12-10", template_id: SPORT.id_, title: "Вечер" });
    resetDiary([morning, evening], templates);
    const reminder = mockPlanItem({
      day: "2026-12-11",
      title: "Заполнить «Крепатура»",
      source: "diary",
      source_ref: SORENESS.id_,
    });
    resetPlanner([reminder]);
    const { user } = renderApp("/diary/day/2026-12-10");

    await openEditor(user, await screen.findByRole("article", { name: "Утро" }));
    await user.click(screen.getByRole("button", { name: "Удалить запись" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );

    await waitFor(() => expect(diaryEntries()).toHaveLength(1));
    expect(await screen.findByText("Запись удалена")).toBeInTheDocument();
    expect(plannerItems()).toEqual([reminder]);
  });

  it("подставляет план тренировки с весами прошлой записи", async () => {
    const planned = structuredClone(SPORT);
    const [exercisesField] = planned.fields;
    if (exercisesField) {
      exercisesField.preset = [
        { name: "Присед", group: "Ноги", sets: 4, reps: 8, weight_mode: "общий" },
        { name: "Планка", group: "Пресс", sets: 3 },
      ];
    }
    resetDiary(
      [
        mockEntry({
          entry_date: "2026-12-03",
          template_id: SPORT.id_,
          values: { exercises: [{ name: "Присед", group: "Ноги", reps: 6, weight: 50 }] },
        }),
      ],
      [planned, SORENESS],
    );
    resetPlanner([]);
    const { user } = renderApp(`/diary/day/2026-12-07?template=${SPORT.id_}`);

    // Повторы — из плана, вес — с прошлой тренировки
    expect(await screen.findByLabelText("Упражнение, Ноги, строка 1")).toHaveValue("Присед");
    expect(screen.getByLabelText("Повторы, Ноги, строка 1")).toHaveValue("8");
    expect(screen.getByLabelText("Рабочий вес, Ноги, строка 1")).toHaveValue("50");
    expect(within(screen.getByRole("region", { name: "Пресс" })).getByDisplayValue("Планка"));
    await user.clear(screen.getByLabelText("Рабочий вес, Ноги, строка 1"));
    await user.type(screen.getByLabelText("Рабочий вес, Ноги, строка 1"), "52,5");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(diaryEntries()).toHaveLength(2));
    expect(diaryEntries()[1]?.values).toEqual({
      exercises: [
        { name: "Присед", group: "Ноги", sets: 4, reps: 8, weight: 52.5, weight_mode: "общий" },
        { name: "Планка", group: "Пресс", sets: 3 },
      ],
    });
  });

  it("подсказывает упражнения своей группы из плана и прошлых тренировок", async () => {
    const planned = structuredClone(SPORT);
    const [exercisesField] = planned.fields;
    if (exercisesField) {
      exercisesField.preset = [{ name: "Присед", group: "Ноги", sets: 4, reps: 8 }];
    }
    resetDiary(
      [
        mockEntry({
          entry_date: "2026-12-01",
          template_id: SPORT.id_,
          values: { exercises: [{ name: "Выпады", group: "Ноги", reps: 10 }] },
        }),
        mockEntry({
          entry_date: "2026-12-03",
          template_id: SPORT.id_,
          values: {
            exercises: [
              { name: "присед ", group: "Ноги", reps: 6 },
              { name: "Скручивания", group: "Пресс", reps: 12 },
              // Так записывает новое упражнение Telegram: без группы
              { name: "Берпи", reps: 5 },
            ],
          },
        }),
      ],
      [planned, SORENESS],
    );
    resetPlanner([]);
    const { user } = renderApp(`/diary/day/2026-12-07?template=${SPORT.id_}`);
    const suggestions = (label: string) => {
      const list = screen.getByLabelText(label).getAttribute("list") ?? "";
      const options = document.getElementById(list)?.querySelectorAll("option") ?? [];
      return [...options].map(({ value }) => value);
    };

    await screen.findByLabelText("Упражнение, Ноги, строка 1");
    await waitFor(() =>
      expect(suggestions("Упражнение, Ноги, строка 1")).toEqual(["Присед", "Выпады", "Берпи"]),
    );
    await user.click(screen.getByRole("button", { name: "Добавить строку: Пресс" }));
    expect(suggestions("Упражнение, Пресс, строка 1")).toEqual(["Скручивания", "Берпи"]);
    // В группе без знакомых упражнений чужие не предлагаются
    await user.click(screen.getByRole("button", { name: "Добавить строку: Спина" }));
    expect(suggestions("Упражнение, Спина, строка 1")).toEqual(["Берпи"]);
    // Числа подсказок не получают: подсказываются только названия
    expect(screen.getByLabelText("Повторы, Ноги, строка 1")).not.toHaveAttribute("list");
  });

  it("отмечает крепатуру кнопками по группам мышц", async () => {
    resetDiary([], templates);
    const { user } = renderApp(`/diary/day/2026-12-08?template=${SORENESS.id_}`);

    const legs = await screen.findByRole("radiogroup", { name: "Ноги" });
    await user.click(within(legs).getByRole("radio", { name: "лёгкая" }));
    const back = screen.getByRole("radiogroup", { name: "Спина" });
    await user.click(within(back).getByRole("radio", { name: "сильная" }));
    // Повторное нажатие снимает ответ
    await user.click(within(back).getByRole("radio", { name: "сильная" }));
    expect(within(back).getByRole("radio", { name: "сильная" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(diaryEntries()).toHaveLength(1));
    expect(diaryEntries()[0]?.values).toEqual({ sore_1: "лёгкая" });
  });

  it("не даёт удалить последнее обязательное видео", async () => {
    const clip = () => mockPhoto({ content_type: "video/mp4", caption: "Связка" });
    resetDiary(
      [mockEntry({ entry_date: TODAY, title: "Вальс", template_id: DANCE.id_, photos: [clip()] })],
      templates,
    );
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    const locked = await screen.findByRole("button", { name: "Удалить видео" });
    expect(locked).toBeDisabled();
    expect(locked).toHaveAttribute("title", expect.stringContaining("сначала добавь другое видео"));

    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["second"], "second.mp4", { type: "video/mp4" }),
    );
    await waitFor(() =>
      screen.getAllByRole("button", { name: "Удалить видео" }).forEach((button) => {
        expect(button).toBeEnabled();
      }),
    );
  });

  it("меняет тип записи и выходит из редактора без сохранения", async () => {
    resetDiary([mockEntry({ entry_date: TODAY, title: "Утро" })], templates);
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await openEditor(user);
    await user.type(await screen.findByLabelText("Заголовок"), " у моря");
    await user.click(screen.getByRole("button", { name: "Закончить редактирование" }));
    expect(await screen.findByRole("heading", { name: "Утро" })).toBeInTheDocument();

    await openEditor(user);
    await user.selectOptions(screen.getByLabelText("Тип записи"), "Цитата");
    // У цитаты вместо заголовка сразу её текст
    expect(screen.queryByLabelText("Заголовок")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Заметка")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Текст цитаты"), "Я помню чудное мгновенье");
    await user.type(screen.getByLabelText("Автор"), "Пушкин");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(diaryEntries()[0]).toMatchObject({
        title: null,
        text: "Я помню чудное мгновенье",
        template_id: QUOTE.id_,
        values: { author: "Пушкин" },
      }),
    );
  });

  it("собирает заголовок по типу записи вместо поля «Заголовок»", async () => {
    resetDiary([], templates);
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.selectOptions(screen.getByLabelText("Тип записи"), "Состояние тела");
    expect(screen.queryByLabelText("Заголовок")).not.toBeInTheDocument();
    expect(screen.getByText(/^Заголовок:/)).toHaveTextContent(
      "Заголовок: Замер от 15 декабря 2026",
    );
    await user.type(screen.getByLabelText("Бёдра, см"), "96");

    await user.selectOptions(screen.getByLabelText("Тип записи"), "Танцы");
    expect(screen.getByText(/^Заголовок:/)).toHaveTextContent("появится, когда заполнишь поля");
    await user.type(screen.getByLabelText("Подо что танцую"), "Paparazzi");
    expect(screen.getByText(/^Заголовок:/)).toHaveTextContent("Заголовок: Paparazzi");
    await user.upload(
      screen.getByLabelText("Файлы фото и видео"),
      new File(["clip"], "clip.mp4", { type: "video/mp4" }),
    );

    await waitFor(() => expect(diaryEntries()).toHaveLength(1));
    expect(diaryEntries()[0]).toMatchObject({
      title: "Paparazzi",
      template_id: DANCE.id_,
      values: { music: "Paparazzi" },
    });
    // Запись с первым файлом остаётся в редакторе: заголовок видно после выхода к просмотру
    await user.click(await screen.findByRole("button", { name: "Закончить редактирование" }));
    const card = await screen.findByRole("article", { name: "Paparazzi" });
    expect(within(card).getByRole("heading", { name: "Paparazzi" })).toBeInTheDocument();
    // Песня уже в заголовке и не повторяется в значениях
    expect(within(card).queryByLabelText("Значения")).not.toBeInTheDocument();
  });
});

describe("прогресс", () => {
  const { BODY, SPORT, SORENESS } = DEFAULT_TEMPLATES;

  function progressEntries() {
    return [
      mockEntry({
        entry_date: "2026-11-01",
        template_id: BODY.id_,
        values: { weight: 63 },
        photos: [mockPhoto({ caption: "Было" })],
      }),
      mockEntry({ entry_date: "2026-12-01", template_id: BODY.id_, values: { weight: 61.5 } }),
      mockEntry({
        entry_date: "2026-11-02",
        template_id: SPORT.id_,
        values: {
          exercises: [
            { name: "Присед", group: "Ноги", weight: 40 },
            { name: "Скручивания", group: "Пресс", sets: 3, reps: 12 },
          ],
        },
      }),
      mockEntry({
        entry_date: "2026-12-02",
        template_id: SPORT.id_,
        values: {
          exercises: [
            { name: "Присед", group: "Ноги", weight: 45 },
            { name: "Присед", group: "Ноги", weight: 50 },
            { name: "Скручивания", group: "Пресс", sets: 3, reps: 15 },
          ],
        },
      }),
      mockEntry({ entry_date: "2026-12-03", template_id: SORENESS.id_, values: { sore_1: "нет" } }),
    ];
  }

  it("показывает динамику полей и историю записей шаблона", async () => {
    resetDiary(progressEntries(), [BODY, SPORT, SORENESS]);
    const { user } = renderApp(`/diary/progress/${BODY.id_}`);

    const weight = await screen.findByRole("figure", { name: "Динамика: Вес" });
    expect(weight).toHaveTextContent("61,5 кг");
    expect(weight).toHaveTextContent("−1,5 кг");
    const history = screen.getByRole("table", { name: "История записей «Состояние тела»" });
    const rows = within(history).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("1 декабря 2026");
    expect(within(rows[2] as HTMLElement).getByRole("img", { name: "Было" })).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "Спорт" }));
    const legs = await screen.findByRole("region", { name: "Ноги" });
    // Крепатуры после тренировки не было — можно прибавлять
    await waitFor(() => expect(legs).toHaveTextContent("Крепатура после 2 декабря 2026: нет"));
    expect(legs).toHaveTextContent("можно прибавить вес или повторы");
    const squat = within(legs).getByRole("figure", { name: "Динамика: Присед: Рабочий вес" });
    // За день берётся лучший подход
    expect(squat).toHaveTextContent("50 кг");
    expect(squat).toHaveTextContent("+10 кг");
    // Упражнение без веса сравнивается по объёму и по повторам
    const crunches = within(screen.getByRole("region", { name: "Пресс" })).getByRole("article", {
      name: "Скручивания",
    });
    expect(
      within(crunches).getByRole("figure", { name: /Динамика: Скручивания: Объём/ }),
    ).toHaveTextContent("+9");
    await user.click(within(crunches).getByRole("button", { name: "Повторы" }));
    expect(
      within(crunches).getByRole("figure", { name: "Динамика: Скручивания: Повторы" }),
    ).toHaveTextContent("+3");
    expect(screen.getByRole("link", { name: "Запись за сегодня" })).toHaveAttribute(
      "href",
      `/diary/day/${TODAY}?template=${SPORT.id_}`,
    );
  });

  it("не приписывает упражнения без известной группы к предыдущей", async () => {
    const exercises: Record<string, string | number>[] = [
      { name: "Планка", group: "Пресс", sets: 3 },
      { name: "Бег", group: "Кардио", sets: 1 },
      { name: "Растяжка", sets: 1 },
    ];
    resetDiary(
      [mockEntry({ entry_date: "2026-12-02", template_id: SPORT.id_, values: { exercises } })],
      [SPORT],
    );
    renderApp(`/diary/progress/${SPORT.id_}`);

    const day = await screen.findByRole("article", { name: "2 декабря 2026" });
    const headings = within(day).getAllByRole("rowheader");
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "Пресс",
      "Кардио",
      "Без группы",
    ]);
    expect(day).toHaveTextContent("Упражнения: 3 · Пресс, Кардио");
  });

  it("показывает тренировки таблицами по дням и сворачивает сводки", async () => {
    resetDiary(progressEntries(), [BODY, SPORT, SORENESS]);
    const { user } = renderApp(`/diary/progress/${SPORT.id_}`);

    // Последняя тренировка открыта, прошлые свёрнуты до итога
    const latest = await screen.findByRole("article", { name: "2 декабря 2026" });
    const rows = within(within(latest).getByRole("table")).getAllByRole("row");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Упражнение"),
      "Ноги",
      expect.stringContaining("45 кг"),
      expect.stringContaining("50 кг"),
      "Пресс",
      expect.stringContaining("Скручивания"),
    ]);
    const older = screen.getByRole("article", { name: "2 ноября 2026" });
    expect(older).toHaveTextContent("Упражнения: 2 · Ноги, Пресс");
    expect(within(older).queryByRole("table")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Развернуть все дни" }));
    expect(within(older).getByRole("table")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Свернуть все дни" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();

    // Свёрнутое упражнение показывает последнее значение, группа — итог
    await user.click(screen.getByRole("button", { name: "Присед" }));
    const squat = screen.getByRole("article", { name: "Присед" });
    expect(squat).toHaveTextContent("50 кг");
    expect(within(squat).queryByRole("figure")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Пресс" }));
    expect(screen.queryByRole("article", { name: "Скручивания" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Развернуть всё" }));
    expect(within(squat).getByRole("figure")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Свернуть всё" }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Упражнения" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    // Свёрнутое переживает уход со страницы
    await user.click(screen.getByRole("link", { name: "Состояние тела" }));
    await screen.findByRole("figure", { name: "Динамика: Вес" });
    await user.click(screen.getByRole("link", { name: "Спорт" }));
    expect(await screen.findByRole("button", { name: "История записей" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("не показывает цитаты в прогрессе", async () => {
    resetDiary();
    renderApp("/diary/progress");
    const nav = await screen.findByRole("navigation", { name: "Шаблоны" });
    expect(within(nav).getByRole("link", { name: "Танцы" })).toBeVisible();
    expect(within(nav).queryByRole("link", { name: "Цитата" })).toBeNull();
  });

  it("не показывает служебные типы в прогрессе", async () => {
    const award = mockTemplate({
      name: "Ачивка",
      counts_as_activity: false,
      fields: [{ id: "section", label: "Раздел", kind: "text", unit: null, columns: null }],
    });
    const { BODY } = DEFAULT_TEMPLATES;
    resetDiary([], [award, BODY]);
    renderApp("/diary/progress");
    const nav = await screen.findByRole("navigation", { name: "Шаблоны" });
    expect(within(nav).getByRole("link", { name: BODY.name })).toBeVisible();
    expect(within(nav).queryByRole("link", { name: "Ачивка" })).toBeNull();
  });

  it("создаёт шаблон со списком и правилами", async () => {
    resetDiary([], []);
    const { user, router } = renderApp("/diary/progress");

    await user.click(await screen.findByRole("button", { name: "Создать шаблон" }));
    const dialog = await screen.findByRole("dialog", { name: "Новый шаблон" });
    await user.type(within(dialog).getByLabelText("Название"), "Растяжка");
    await user.type(within(dialog).getByLabelText("Поле 1: подпись"), "Шпагат");
    await user.type(within(dialog).getByLabelText("Поле 1: единица"), "см");
    await user.click(within(dialog).getByRole("button", { name: "Добавить поле" }));
    await user.type(within(dialog).getByLabelText("Поле 2: подпись"), "Упражнения");
    await user.selectOptions(within(dialog).getByLabelText("Поле 2: вид"), "Список");
    await user.type(within(dialog).getByLabelText("Колонка 1: подпись"), "Название");
    await user.click(within(dialog).getByRole("button", { name: "Добавить колонку" }));
    await user.type(within(dialog).getByLabelText("Колонка 2: подпись"), "Секунды");
    await user.selectOptions(within(dialog).getByLabelText("Фото или видео"), "Нужно видео");
    await user.click(
      within(dialog).getByLabelText("Фото записей могут быть обложкой дня в календаре"),
    );
    // «{{» в user-event набирает одну фигурную скобку
    await user.type(within(dialog).getByLabelText("Заголовок записи"), "Шпагат {{шпагат} см");
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(diaryTemplates()).toHaveLength(1));
    const [saved] = diaryTemplates();
    expect(saved).toMatchObject({
      name: "Растяжка",
      title_pattern: "Шпагат {шпагат} см",
      required_media: "video",
      show_in_memories: true,
      display: "default",
      fields: [
        { label: "Шпагат", kind: "number", unit: "см", columns: null },
        {
          label: "Упражнения",
          kind: "list",
          columns: [
            { label: "Название", kind: "text" },
            { label: "Секунды", kind: "number", unit: null },
          ],
        },
      ],
    });
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/diary/progress/${saved?.id_}`),
    );
    expect(await screen.findByRole("heading", { name: "Растяжка" })).toBeInTheDocument();
  });

  it("задаёт план тренировки по группам мышц и напоминание на следующий день", async () => {
    resetDiary([], [SORENESS]);
    const { user } = renderApp("/diary/progress");

    await user.click(await screen.findByRole("button", { name: "Новый шаблон" }));
    const dialog = await screen.findByRole("dialog", { name: "Новый шаблон" });
    await user.type(within(dialog).getByLabelText("Название"), "Зал");
    await user.type(within(dialog).getByLabelText("Поле 1: подпись"), "Упражнения");
    await user.selectOptions(within(dialog).getByLabelText("Поле 1: вид"), "Список");
    await user.type(within(dialog).getByLabelText("Колонка 1: подпись"), "Упражнение");
    await user.click(within(dialog).getByRole("button", { name: "Добавить колонку" }));
    await user.type(within(dialog).getByLabelText("Колонка 2: подпись"), "Группа");
    await user.selectOptions(within(dialog).getByLabelText("Колонка 2: вид"), "Выбор");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("У выбора «Группа» нет вариантов");
    await user.type(within(dialog).getByLabelText("Колонка 2: варианты"), "Ноги, Пресс, ноги");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("повторяются варианты: ноги");
    await user.clear(within(dialog).getByLabelText("Колонка 2: варианты"));
    await user.type(within(dialog).getByLabelText("Колонка 2: варианты"), "Ноги, Пресс");
    await user.selectOptions(
      within(dialog).getByLabelText("Делить строки на группы по колонке"),
      "Группа",
    );
    await user.click(within(dialog).getByRole("button", { name: "Добавить строку: Ноги" }));
    await user.type(within(dialog).getByLabelText("Упражнение, Ноги, строка 1"), "Присед");
    await user.selectOptions(
      within(dialog).getByLabelText("На следующий день напомнить заполнить"),
      "Крепатура",
    );
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    await waitFor(() => expect(diaryTemplates()).toHaveLength(2));
    const saved = diaryTemplates().find(({ name }) => name === "Зал");
    const [list] = saved?.fields ?? [];
    const [name, group] = list?.columns ?? [];
    expect(saved?.follow_up_template_id).toBe(SORENESS.id_);
    expect(group).toMatchObject({ label: "Группа", kind: "choice", options: ["Ноги", "Пресс"] });
    expect(list).toMatchObject({
      group_by: group?.id,
      preset: [{ [name?.id ?? ""]: "Присед", [group?.id ?? ""]: "Ноги" }],
    });
  });

  it("показывает ошибку ячейки плана прямо под ячейкой", async () => {
    resetDiary([], []);
    const { user } = renderApp("/diary/progress");

    await user.click(await screen.findByRole("button", { name: "Создать шаблон" }));
    const dialog = await screen.findByRole("dialog", { name: "Новый шаблон" });
    await user.type(within(dialog).getByLabelText("Название"), "Зал");
    await user.type(within(dialog).getByLabelText("Поле 1: подпись"), "Упражнения");
    await user.selectOptions(within(dialog).getByLabelText("Поле 1: вид"), "Список");
    await user.type(within(dialog).getByLabelText("Колонка 1: подпись"), "Повторы");
    await user.selectOptions(within(dialog).getByLabelText("Колонка 1: вид"), "Число");
    const cell = within(dialog).getByLabelText(/^Повторы, /);
    await user.type(cell, "много");

    expect(cell).toHaveAttribute("aria-invalid", "true");
    expect(cell).toHaveAccessibleDescription("Нужно число");
    expect(within(dialog).getByRole("button", { name: "Сохранить" })).toBeDisabled();
  });

  it("не даёт сохранить шаблон с повторами и объясняет, почему не удаляется", async () => {
    resetDiary(progressEntries(), [BODY]);
    const { user } = renderApp(`/diary/progress/${BODY.id_}`);

    await user.click(await screen.findByRole("button", { name: "Изменить шаблон" }));
    const dialog = await screen.findByRole("dialog", { name: "Шаблон записи" });
    await user.clear(within(dialog).getByLabelText("Поле 2: подпись"));
    await user.type(within(dialog).getByLabelText("Поле 2: подпись"), "вес");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Подписи полей повторяются: вес");
    expect(within(dialog).getByRole("button", { name: "Сохранить" })).toBeDisabled();
    const title = within(dialog).getByLabelText("Заголовок записи");
    expect(title).toHaveValue("Замер от {дата}");
    expect(title).toHaveAccessibleDescription(/Пусто — заголовок вводится вручную/);
    await user.clear(title);
    await user.type(title, "{{Талия} и {{Пульс}");
    expect(within(dialog).getAllByRole("alert").at(-1)).toHaveTextContent(
      "В заголовке нет таких полей: Талия, Пульс",
    );
    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));

    await user.click(screen.getByRole("button", { name: "Удалить шаблон" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText(/По шаблону есть записи \(2\)/)).toBeInTheDocument();
    expect(diaryTemplates()).toHaveLength(1);
  });

  it("переименовывает шаблон и удаляет шаблон без записей", async () => {
    resetDiary([], [BODY, SPORT]);
    const { user, router } = renderApp(`/diary/progress/${BODY.id_}`);

    expect(await screen.findByText(/По этому шаблону записей пока нет/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Изменить шаблон" }));
    const dialog = await screen.findByRole("dialog", { name: "Шаблон записи" });
    await user.clear(within(dialog).getByLabelText("Название"));
    await user.type(within(dialog).getByLabelText("Название"), "Тело");
    await user.selectOptions(within(dialog).getByLabelText("Вид записи"), "quote");
    await user.click(within(dialog).getByRole("button", { name: "Убрать поле 2" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByRole("heading", { name: "Тело" })).toBeInTheDocument();
    expect(diaryTemplates().find(({ id_ }) => id_ === BODY.id_)).toMatchObject({
      display: "quote",
      fields: [{ id: "weight" }, { id: "hips" }],
    });

    await user.click(screen.getByRole("button", { name: "Удалить шаблон" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/progress"));
    expect(diaryTemplates().map(({ name }) => name)).toEqual(["Спорт"]);
  });

  it("показывает другую цитату по кнопке", async () => {
    const { QUOTE } = DEFAULT_TEMPLATES;
    resetDiary(
      ["Первая мысль", "Вторая мысль"].map((text, index) =>
        mockEntry({ entry_date: `2026-12-0${index + 1}`, text, template_id: QUOTE.id_ }),
      ),
      [QUOTE],
    );
    const { user } = renderApp("/diary");

    const card = await screen.findByRole("region", { name: "Цитата" });
    const shown = await within(card).findByText(/мысль/);
    const first = shown.textContent;
    await user.click(within(card).getByRole("button", { name: "Другая цитата" }));
    expect(within(card).getByText(/мысль/).textContent).not.toBe(first);
  });
});
