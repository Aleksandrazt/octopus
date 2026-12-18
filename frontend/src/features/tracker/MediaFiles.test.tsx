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
      within(dialog).getByLabelText("Прикрепить фильм, серии или книгу"),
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
      within(dialog).getByLabelText("Прикрепить фильм, серии или книгу"),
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
