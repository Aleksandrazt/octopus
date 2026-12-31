import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { describe, expect, it, vi } from "vitest";

import { imagesOnly } from "@/lib/files";

import { FileDropZone } from "./FileDropZone";

const png = () => new File(["png"], "shot.png", { type: "image/png" });

/** Данные буфера или перетаскивания с файлами и необязательным текстом */
function transfer(files: File[], text?: string) {
  return {
    files,
    items: files.map((file) => ({ kind: "file", getAsFile: () => file })),
    types: [...(files.length ? ["Files"] : []), ...(text ? ["text/plain"] : [])],
    dropEffect: "none",
  };
}

function paste(target: Element | Document, data: ReturnType<typeof transfer>) {
  const event = createEvent.paste(target, { clipboardData: data });
  fireEvent(target, event);
  return event;
}

function renderZone(
  onFiles = vi.fn(),
  options: { pasteAnywhere?: boolean; disabled?: boolean } = {},
) {
  render(
    <>
      <input aria-label="Снаружи" />
      <FileDropZone onFiles={onFiles} {...options}>
        <textarea aria-label="Заметка" />
      </FileDropZone>
    </>,
  );
  return onFiles;
}

describe("FileDropZone", () => {
  it("принимает перетащенные файлы и подсвечивает зону", () => {
    const onFiles = renderZone();
    const zone = screen.getByTestId("file-drop-zone");
    const file = png();
    fireEvent.dragEnter(zone, { dataTransfer: transfer([file]) });
    expect(screen.getByText("Отпусти, чтобы добавить")).toBeInTheDocument();
    fireEvent.dragLeave(zone, { dataTransfer: transfer([file]) });
    expect(screen.queryByText("Отпусти, чтобы добавить")).not.toBeInTheDocument();
    fireEvent.dragEnter(zone, { dataTransfer: transfer([file]) });
    fireEvent.drop(zone, { dataTransfer: transfer([file]) });
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(screen.queryByText("Отпусти, чтобы добавить")).not.toBeInTheDocument();
  });

  it("не реагирует на перетаскивание текста", () => {
    const onFiles = renderZone();
    const zone = screen.getByTestId("file-drop-zone");
    fireEvent.dragEnter(zone, { dataTransfer: transfer([], "слово") });
    expect(screen.queryByText("Отпусти, чтобы добавить")).not.toBeInTheDocument();
    fireEvent.drop(zone, { dataTransfer: transfer([], "слово") });
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("забирает картинку из буфера, но оставляет вставку текста в поле", () => {
    const onFiles = renderZone();
    const note = screen.getByLabelText("Заметка");
    const file = png();
    expect(paste(note, transfer([file])).defaultPrevented).toBe(true);
    expect(onFiles).toHaveBeenCalledWith([file]);
    onFiles.mockClear();
    expect(paste(note, transfer([png()], "текст из Word")).defaultPrevented).toBe(false);
    expect(paste(note, transfer([], "просто текст")).defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("вне зоны принимает вставку только в режиме pasteAnywhere", () => {
    const local = renderZone();
    paste(document.body, transfer([png()]));
    expect(local).not.toHaveBeenCalled();
  });

  it("в режиме pasteAnywhere берёт файлы, вставленные где угодно на странице", () => {
    const onFiles = renderZone(vi.fn(), { pasteAnywhere: true });
    const file = png();
    paste(document.body, transfer([file]));
    paste(screen.getByLabelText("Снаружи"), transfer([png()], "текст"));
    paste(screen.getByLabelText("Заметка"), transfer([file]));
    expect(onFiles).toHaveBeenCalledTimes(2);
    expect(onFiles).toHaveBeenCalledWith([file]);
  });

  it("не берёт вставку из окна поверх зоны, даже если окно открыто из неё", () => {
    const onFiles = vi.fn();
    render(
      <FileDropZone pasteAnywhere onFiles={onFiles}>
        {createPortal(<div role="dialog" aria-label="Просмотр" />, document.body)}
      </FileDropZone>,
    );
    paste(screen.getByRole("dialog"), transfer([png()]));
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("берёт вставку один раз из портала, который не окно", () => {
    const onFiles = vi.fn();
    render(
      <FileDropZone pasteAnywhere onFiles={onFiles}>
        {createPortal(<div data-testid="portal" />, document.body)}
      </FileDropZone>,
    );
    paste(screen.getByTestId("portal"), transfer([png()]));
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it("берёт вставку в любом месте окна, внутри которого лежит", () => {
    const onFiles = vi.fn();
    render(
      <div role="dialog">
        <input aria-label="Название" />
        <FileDropZone pasteAnywhere onFiles={onFiles}>
          <span />
        </FileDropZone>
      </div>,
    );
    paste(screen.getByLabelText("Название"), transfer([png()]));
    expect(onFiles).toHaveBeenCalledTimes(1);
  });

  it("выключенная зона ничего не принимает", () => {
    const onFiles = renderZone(vi.fn(), { pasteAnywhere: true, disabled: true });
    const zone = screen.getByTestId("file-drop-zone");
    paste(document.body, transfer([png()]));
    paste(screen.getByLabelText("Заметка"), transfer([png()]));
    const over = createEvent.dragOver(zone, { dataTransfer: transfer([png()]) });
    fireEvent(zone, over);
    // Файл перехвачен, иначе браузер открыл бы его вместо страницы
    expect(over.defaultPrevented).toBe(true);
    const drop = createEvent.drop(zone, { dataTransfer: transfer([png()]) });
    fireEvent(zone, drop);
    expect(drop.defaultPrevented).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });
});

describe("imagesOnly", () => {
  it("отбирает картинки по списку типов или по общему image/*", () => {
    const pdf = new File(["x"], "doc.pdf", { type: "application/pdf" });
    const svg = new File(["x"], "logo.svg", { type: "image/svg+xml" });
    const shot = png();
    expect(imagesOnly([shot, pdf, svg])).toEqual([shot, svg]);
    expect(imagesOnly([shot, svg], ["image/png"])).toEqual([shot]);
  });
});
