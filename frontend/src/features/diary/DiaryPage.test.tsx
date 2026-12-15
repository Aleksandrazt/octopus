import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { diaryEntries, mockEntry, mockPhoto, resetDiary } from "@/mocks/diary";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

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

    await user.click(await screen.findByRole("button", { name: /15 декабря 2026/ }));
    const picker = await screen.findByRole("dialog", { name: "Выбрать другой день" });
    expect(within(picker).getByRole("button", { name: "15 декабря 2026 г." })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(picker).getByRole("button", { name: "Следующий месяц" }));
    await user.click(within(picker).getByRole("button", { name: "Предыдущий месяц" }));
    await user.click(within(picker).getByRole("button", { name: "3 декабря 2026 г." }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/day/2026-12-03"));

    await user.click(await screen.findByRole("button", { name: /3 декабря 2026/ }));
    await user.click(screen.getByRole("button", { name: "Сменить месяц и год: декабрь 2026" }));
    await user.click(screen.getByRole("button", { name: "Предыдущий год" }));
    await user.click(screen.getByRole("button", { name: "Следующий год" }));
    await user.click(screen.getByRole("button", { name: "Предыдущий год" }));
    await user.click(screen.getByRole("button", { name: "июль" }));
    await user.click(screen.getByRole("button", { name: "21 июля 2025 г." }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/diary/day/2025-07-21"));

    await user.click(await screen.findByRole("button", { name: /21 июля 2025/ }));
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

    expect(
      await screen.findByRole("heading", { name: "15 декабря 2026, вторник" }),
    ).toBeInTheDocument();
    expect(await screen.findByLabelText("Заголовок")).toHaveValue("Первый снег");
    expect(screen.getByLabelText("Заметка")).toHaveValue("Гуляли в парке");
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
    expect(await screen.findByLabelText("Заголовок")).toHaveValue("Ужин с семьёй");

    await user.click(screen.getByRole("link", { name: "Следующий день" }));
    expect(router.state.location.pathname).toBe("/diary/day/2025-12-16");
    await user.click(screen.getByRole("link", { name: "Предыдущий день" }));
    await user.click(screen.getByRole("link", { name: "Предыдущий день" }));
    expect(router.state.location.pathname).toBe("/diary/day/2025-12-14");
    await user.click(screen.getByRole("link", { name: "декабрь 2025" }));
    expect(router.state.location.search).toBe("?month=2025-12");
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

    await user.clear(await screen.findByLabelText("Заголовок"));
    await user.clear(screen.getByLabelText("Заметка"));
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(diaryEntries()[0]).toMatchObject({ title: null, text: null }));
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

  it("создаёт запись из одних фото, а уход со страницы черновик не сохраняет", async () => {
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
    expect(await screen.findByRole("button", { name: /Открыть фото/ })).toBeInTheDocument();
  });

  it("не сохраняет второй раз файл, который уже есть в этом дне", async () => {
    resetDiary([]);
    const { user } = renderApp("/diary/day/2026-12-03");
    const snow = () => new File(["same-bytes"], "snow.png", { type: "image/png" });

    await user.click(await screen.findByRole("button", { name: "Новая запись" }));
    await user.type(screen.getByLabelText("Заголовок"), "Утро");
    await user.click(screen.getByRole("button", { name: "Сохранить" }));
    const card = await screen.findByRole("article", { name: "Утро" });
    // Один и тот же файл выбран дважды за раз: сохраняется только первый.
    // Тосты sonner переживают тест, поэтому подписи здесь не совпадают с соседними тестами
    const rain = new File(["other-bytes"], "rain.png", { type: "image/png" });
    await user.upload(within(card).getByLabelText("Файлы фото и видео"), [snow(), snow(), rain]);

    expect(await screen.findByText("Уже есть в этом дне: 1 фото")).toBeInTheDocument();
    expect(screen.getByText("Добавлено: 2 фото")).toBeInTheDocument();
    await waitFor(() => expect(diaryEntries()[0]?.photos).toHaveLength(2));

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
    renderApp(`/diary/day/${TODAY}`);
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
    renderApp(`/diary/day/${TODAY}`);
    const big = new File(["x"], "trip.mp4", { type: "video/mp4" });
    Object.defineProperty(big, "size", { value: 501 * 1024 * 1024 });

    fireEvent.change(await screen.findByLabelText("Файлы фото и видео"), {
      target: { files: [big] },
    });

    expect(await screen.findByText("«trip.mp4» больше 500 МБ")).toBeInTheDocument();
    expect(uploads).toBe(0);
  });

  it("проигрывает видео, а если браузер не умеет — предлагает скачать", async () => {
    const video = mockPhoto({ content_type: "video/mp4", caption: "Салют", tags: ["праздник"] });
    resetDiary([mockEntry({ entry_date: TODAY, title: "Новый год", photos: [video] })]);
    const { user } = renderApp(`/diary/day/${TODAY}`);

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

    await user.click(await screen.findByRole("button", { name: "Изменить фото" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Сохранить" }),
    );

    expect(await screen.findByText("Слишком длинный тег")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("удаляет фото и запись после подтверждения", async () => {
    const { user } = renderApp(`/diary/day/${TODAY}`);

    await user.click(await screen.findByRole("button", { name: "Удалить фото" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Фото удалено")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("img", { name: "Барсик" })).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Удалить запись" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Запись удалена")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Новая запись" })).toBeInTheDocument();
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
  it("показывает облако тегов и фото выбранного тега со ссылкой на день", async () => {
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
    expect(router.state.location.pathname).toBe("/diary/day/2024-12-15");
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
