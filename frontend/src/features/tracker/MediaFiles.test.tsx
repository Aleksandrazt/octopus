import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockItem, mockMedia, resetTracker, trackerItems } from "@/mocks/tracker";
import { renderApp } from "@/test/renderApp";

import { formatDuration, languageName } from "./media";

function show(fields: Parameters<typeof mockItem>[0]) {
  resetTracker([mockItem(fields)]);
  return renderApp("/tracker/shows?status=all");
}

function frieren() {
  return trackerItems().find((item) => item.title === "Фрирен");
}

describe("трекер: файлы позиции", () => {
  it("называет языки дорожек по-русски", () => {
    expect(languageName("rus")).toBe("русский");
    expect(languageName("ger")).toBe("немецкий");
    expect(languageName("und")).toBeNull();
  });

  it("показывает длительность короткого ролика в секундах, а не «0 мин»", () => {
    expect(formatDuration(20.4)).toBe("20 с");
    expect(formatDuration(59.6)).toBe("1 мин");
    expect(formatDuration(5400.5)).toBe("1 ч 30 мин");
  });

  it("загружает серию, предлагает выбрать озвучку и субтитры и даёт поправить номер", async () => {
    const user = userEvent.setup();
    show({ kind: "anime", title: "Фрирен", status: "in_progress" });
    await user.click(await screen.findByRole("button", { name: "Изменить: Фрирен" }));
    const dialog = await screen.findByRole("dialog", { name: "Фрирен" });
    await user.upload(
      within(dialog).getByLabelText("Прикрепить фильм, серии, аудиокнигу или книгу"),
      new File(["mkv"], "Frieren.S01E06.mkv", { type: "video/x-matroska" }),
    );

    const tracks = await screen.findByRole("dialog", { name: "Дорожки и субтитры" });
    expect(within(tracks).getByLabelText(/русский · Дубляж · AC3 · 5\.1/)).toBeChecked();
    await user.click(within(tracks).getByLabelText(/английский · AAC · стерео/));
    await user.click(within(tracks).getByLabelText("русский"));
    expect(within(tracks).getByText(/перепакуется с выбранной озвучкой/)).toBeInTheDocument();
    await user.click(within(tracks).getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(frieren()?.media[0]).toMatchObject({ main_audio: 2, default_subtitle: 3 }),
    );

    const episode = await within(dialog).findByLabelText("Серия: Frieren.S01E06.mkv");
    expect(episode).toHaveValue("6");
    await user.clear(episode);
    await user.type(episode, "9{Enter}");
    await waitFor(() => expect(frieren()?.media[0]).toMatchObject({ season: 1, episode: 9 }));
  });

  it("не прикрепляет тот же файл второй раз", async () => {
    const user = userEvent.setup();
    show({ kind: "series", title: "Фрирен", media: [mockMedia("Frieren.S01E01.mp4", 3)] });
    await user.click(await screen.findByRole("button", { name: "Изменить: Фрирен" }));
    const dialog = await screen.findByRole("dialog", { name: "Фрирен" });
    await user.upload(
      within(dialog).getByLabelText("Прикрепить фильм, серии, аудиокнигу или книгу"),
      new File(["mp4"], "Frieren.S01E01.mp4", { type: "video/mp4" }),
    );
    expect(await screen.findByText(/уже прикреплён к этой позиции/)).toBeInTheDocument();
    expect(frieren()?.media).toHaveLength(1);
  });

  it("смотрит со следующей серии после отмеченной и переключает серии", async () => {
    const user = userEvent.setup();
    const first = { ...mockMedia("Frieren.S01E01.mkv"), season: 1, episode: 1 };
    const second = { ...mockMedia("Frieren.S01E02.mkv"), season: 1, episode: 2 };
    show({
      kind: "anime",
      title: "Фрирен",
      status: "in_progress",
      progress: 1,
      media: [first, { ...second, default_subtitle: 3 }],
    });
    await user.click(await screen.findByRole("button", { name: "Смотреть: Фрирен" }));
    const player = await screen.findByRole("dialog", { name: "Фрирен" });
    expect(within(player).getByLabelText("Серия")).toHaveDisplayValue(
      "S1 · E2 · Frieren.S01E02.mkv",
    );
    const video = player.querySelector("video");
    expect(video?.getAttribute("src")).toContain(`/tracker/media/${second.id_}/stream`);
    const track = player.querySelector("track");
    expect(track).toHaveAttribute("default");
    expect(track?.getAttribute("src")).toContain(`/tracker/media/${second.id_}/subtitles/3`);

    await user.click(within(player).getByRole("button", { name: "Предыдущая серия" }));
    expect(player.querySelector("video")?.getAttribute("src")).toContain(first.id_);
    expect(player.querySelector("track")).not.toHaveAttribute("default");
  });

  it("открывает книгу PDF во встроенной читалке", async () => {
    const user = userEvent.setup();
    const book = mockMedia("Пикник на обочине.pdf");
    resetTracker([mockItem({ kind: "book", title: "Пикник", media: [book] })]);
    renderApp("/tracker/books?status=all");
    await user.click(await screen.findByRole("button", { name: "Читать: Пикник" }));
    const reader = await screen.findByRole("dialog", { name: "Пикник" });
    const frame = within(reader).getByTitle("Пикник на обочине.pdf");
    expect(frame.getAttribute("src")).toContain(`/tracker/media/${book.id_}/content`);
    expect(within(reader).queryByLabelText("Серия")).not.toBeInTheDocument();
  });
});

describe("трекер: правка и просмотр файлов", () => {
  it("переименовывает и удаляет файл, пустое название возвращает имя файла", async () => {
    const user = userEvent.setup();
    show({ kind: "series", title: "Фрирен", media: [mockMedia("Frieren.S01E01.mp4")] });
    await user.click(await screen.findByRole("button", { name: "Изменить: Фрирен" }));
    const dialog = await screen.findByRole("dialog", { name: "Фрирен" });

    const title = within(dialog).getByLabelText("Название: Frieren.S01E01.mp4");
    await user.type(title, "Пилот{Enter}");
    await waitFor(() => expect(frieren()?.media[0]?.title).toBe("Пилот"));
    await user.clear(title);
    await user.tab();
    await waitFor(() => expect(frieren()?.media[0]?.title).toBeNull());

    const season = within(dialog).getByLabelText(/^Сезон: /);
    await user.clear(season);
    await user.type(season, "x2{Enter}");
    await waitFor(() => expect(frieren()?.media[0]?.season).toBe(2));
    await user.clear(within(dialog).getByLabelText(/^Сезон: /));
    await user.tab();
    await waitFor(() => expect(frieren()?.media[0]?.season).toBeNull());

    await user.click(within(dialog).getByRole("button", { name: /^Удалить файл: / }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(frieren()?.media).toHaveLength(0));
  });

  it("переключает серии списком и после конца серии включает следующую", async () => {
    const user = userEvent.setup();
    const first = { ...mockMedia("Frieren.S01E01.mkv"), season: 1, episode: 1 };
    const second = { ...mockMedia("Frieren.S01E02.mkv"), season: 1, episode: 2 };
    show({ kind: "anime", title: "Фрирен", status: "in_progress", media: [first, second] });
    await user.click(await screen.findByRole("button", { name: "Смотреть: Фрирен" }));
    const player = await screen.findByRole("dialog", { name: "Фрирен" });
    const video = () => player.querySelector("video");
    const end = () => {
      const current = video();
      if (current) fireEvent.ended(current);
    };
    expect(video()?.getAttribute("src")).toContain(first.id_);

    end();
    expect(video()?.getAttribute("src")).toContain(second.id_);
    // После последней серии ничего не переключается
    end();
    expect(video()?.getAttribute("src")).toContain(second.id_);

    await user.selectOptions(within(player).getByLabelText("Серия"), first.id_);
    expect(video()?.getAttribute("src")).toContain(first.id_);
    await user.click(within(player).getByRole("button", { name: "Следующая серия" }));
    expect(video()?.getAttribute("src")).toContain(second.id_);

    await user.selectOptions(within(player).getByLabelText("Звуковая дорожка"), "2");
    await waitFor(() =>
      expect(trackerItems()[0]?.media.find((media) => media.id_ === second.id_)?.main_audio).toBe(
        2,
      ),
    );
  });

  it("показывает заглушку, пока видео готовится", async () => {
    const user = userEvent.setup();
    const preparing = { ...mockMedia("Frieren.S01E01.mkv"), playback: "preparing" as const };
    const ready = mockMedia("Frieren.S01E02.mp4");
    show({ kind: "anime", title: "Фрирен", media: [preparing, ready] });
    await user.click(await screen.findByRole("button", { name: "Смотреть: Фрирен" }));
    const player = await screen.findByRole("dialog", { name: "Фрирен" });
    await user.selectOptions(within(player).getByLabelText("Серия"), preparing.id_);
    expect(within(player).getByText(/Готовлю видео к просмотру/)).toBeVisible();
  });
});

describe("трекер: аудиокниги", () => {
  const audiobook = () => trackerItems()[0];

  function showBook(fields: Partial<Parameters<typeof mockItem>[0]> = {}) {
    resetTracker([mockItem({ kind: "audiobook", title: "Дюна", ...fields })]);
    return renderApp("/tracker/books?status=all");
  }

  it("загружает файлы по порядку имён и ставит закладку в списке", async () => {
    const user = userEvent.setup();
    showBook();
    await user.click(await screen.findByRole("button", { name: "Изменить: Дюна" }));
    const dialog = await screen.findByRole("dialog", { name: "Дюна" });
    const files = ["10.mp3", "2.mp3", "1_02.mp3", "1_01.mp3"];
    await user.upload(
      within(dialog).getByLabelText("Прикрепить фильм, серии, аудиокнигу или книгу"),
      files.map((name) => new File([name], name, { type: "audio/mpeg" })),
    );
    await waitFor(() => expect(audiobook()?.media).toHaveLength(4));
    expect(audiobook()?.media.map((media) => media.file_name)).toEqual([
      "1_01.mp3",
      "1_02.mp3",
      "2.mp3",
      "10.mp3",
    ]);
    expect(await within(dialog).findByLabelText("Фрагмент главы: 1_02.mp3")).toHaveValue("2");

    await user.click(within(dialog).getByRole("button", { name: "Дослушала досюда: 1_02.mp3" }));
    await waitFor(() => expect(within(dialog).getAllByLabelText("Прослушано")).toHaveLength(2));
    expect(audiobook()).toMatchObject({ status: "in_progress", progress: 1 });
  });

  it("слушает с закладки, а дослушанную главу отмечает и включает следующую", async () => {
    const user = userEvent.setup();
    const media = ["1.mp3", "2.mp3", "3.mp3"].map((name) => mockMedia(name));
    const [first, second, third] = media;
    showBook({
      media,
      status: "in_progress",
      progress: 1,
      last_listened_id: first?.id_ ?? null,
      next_listen_id: second?.id_ ?? null,
    });
    expect(await screen.findByText("глава 1")).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Слушать: Дюна" }));
    const player = await screen.findByRole("dialog", { name: "Дюна" });
    const audio = () => player.querySelector("audio");
    expect(audio()?.getAttribute("src")).toContain(`/tracker/media/${second?.id_}/content`);
    expect(within(player).getByLabelText("Глава")).toHaveDisplayValue("Глава 2 · 2.mp3");

    const playing = audio();
    if (playing) fireEvent.ended(playing);
    expect(audio()?.getAttribute("src")).toContain(third?.id_);
    await waitFor(() => expect(audiobook()?.last_listened_id).toBe(second?.id_));

    await user.click(within(player).getByRole("button", { name: "Дослушала досюда" }));
    expect(await within(player).findByRole("button", { name: "Закладка здесь" })).toBeDisabled();
    expect(audiobook()?.progress).toBe(3);
  });

  it("переслушанная ранняя глава не сбивает закладку", async () => {
    const user = userEvent.setup();
    const media = ["1.mp3", "2.mp3", "3.mp3"].map((name) => mockMedia(name));
    const [first, second, third] = media;
    showBook({
      media,
      status: "in_progress",
      progress: 2,
      last_listened_id: second?.id_ ?? null,
      next_listen_id: third?.id_ ?? null,
    });
    await user.click(await screen.findByRole("button", { name: "Слушать: Дюна" }));
    const player = await screen.findByRole("dialog", { name: "Дюна" });
    const end = () => {
      const audio = player.querySelector("audio");
      if (audio) fireEvent.ended(audio);
    };
    await user.selectOptions(within(player).getByLabelText("Глава"), first?.id_ ?? "");
    end();
    // Включилась следующая глава, а закладка осталась на месте; дальше неё — сдвинулась
    expect(within(player).getByLabelText("Глава")).toHaveValue(second?.id_);
    end();
    expect(within(player).getByLabelText("Глава")).toHaveValue(third?.id_);
    expect(audiobook()?.last_listened_id).toBe(second?.id_);
    end();
    await waitFor(() => expect(audiobook()?.last_listened_id).toBe(third?.id_));
  });

  it("закладка обновляет главу в «Сведениях» и не мешает правке других полей", async () => {
    const user = userEvent.setup();
    showBook({ media: ["1.mp3", "2.mp3"].map((name) => mockMedia(name)) });
    await user.click(await screen.findByRole("button", { name: "Изменить: Дюна" }));
    const dialog = await screen.findByRole("dialog", { name: "Дюна" });
    // Правка автора ещё не сохранена, когда ставится закладка
    await user.type(within(dialog).getByLabelText("Автор"), "Герберт");
    await user.click(within(dialog).getByRole("button", { name: "Дослушала досюда: 1.mp3" }));
    expect(await within(dialog).findByLabelText("Глава")).toHaveValue("1");
    expect(within(dialog).getByLabelText("Статус")).toHaveValue("in_progress");
    expect(within(dialog).getByLabelText("Автор")).toHaveValue("Герберт");

    await user.click(within(dialog).getByRole("button", { name: "Дослушала досюда: 2.mp3" }));
    await waitFor(() => expect(within(dialog).getByLabelText("Глава")).toHaveValue("2"));
    await waitFor(() => expect(audiobook()?.creator).toBe("Герберт"), { timeout: 3000 });
    expect(audiobook()).toMatchObject({ status: "in_progress", progress: 2 });

    // Глава, исправленная руками, сохраняется как обычно
    await user.clear(within(dialog).getByLabelText("Глава"));
    await user.type(within(dialog).getByLabelText("Глава"), "1");
    await waitFor(() => expect(audiobook()?.progress).toBe(1), { timeout: 3000 });
    expect(within(dialog).getByLabelText("Глава")).toHaveValue("1");
  });

  it("у сериала открывает серию, а не саундтрек", async () => {
    const sound = { ...mockMedia("Тема.mp3"), episode: null };
    const episode = mockMedia("Тьма.S01E01.mp4");
    resetTracker([mockItem({ kind: "series", title: "Тьма", media: [sound, episode] })]);
    renderApp("/tracker/shows?status=all");
    expect(await screen.findByRole("button", { name: "Смотреть: Тьма" })).toBeInTheDocument();
  });

  it("у бумажной книги с аудио подсказывает сменить вид вместо закладки", async () => {
    const user = userEvent.setup();
    showBook({ kind: "book", media: [mockMedia("1.mp3")] });
    await user.click(await screen.findByRole("button", { name: "Изменить: Дюна" }));
    const dialog = await screen.findByRole("dialog", { name: "Дюна" });
    expect(within(dialog).getByText(/смени вид позиции на «Аудиокнига»/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: /^Дослушала/ })).not.toBeInTheDocument();
  });
});
