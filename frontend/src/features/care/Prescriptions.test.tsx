import { createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { carePrescriptions, DEMO_PRESCRIPTION_ID, mockPrescription, resetCare } from "@/mocks/care";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const photo = (name: string) => new File(["photo"], name, { type: "image/jpeg" });

describe("назначения врача", () => {
  it("сохраняет новое назначение вместе с фото и открывает его", async () => {
    const { user } = renderApp("/care/prescriptions");

    await user.click(await screen.findByRole("button", { name: "Новое назначение" }));
    const dialog = await screen.findByRole("dialog", { name: "Новое назначение" });
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() =>
      expect(within(dialog).getByLabelText(/Что лечим/)).toHaveAttribute("aria-invalid", "true"),
    );

    await user.type(within(dialog).getByLabelText(/Что лечим/), "Бронхит");
    await user.type(within(dialog).getByLabelText("Врач"), "Пульмонолог");
    await user.type(within(dialog).getByLabelText("Как лечиться"), "Ингаляции 5 дней");
    await user.upload(within(dialog).getByLabelText("Добавить фото"), [
      photo("front.jpg"),
      photo("extra.jpg"),
      photo("back.jpg"),
    ]);
    await user.click(within(dialog).getByRole("button", { name: "Убрать extra.jpg" }));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    const article = await screen.findByRole("article", { name: "Бронхит" });
    expect(within(article).getByText("Ингаляции 5 дней")).toBeVisible();
    expect(within(article).getByText("Пульмонолог")).toBeVisible();
    expect(within(article).getAllByRole("img", { name: /^Фото \d$/ })).toHaveLength(2);
  });

  it("оставляет назначение, если фото не загрузилось", async () => {
    server.use(
      http.post("/api/care/prescriptions/:id/images", () =>
        HttpResponse.json({ detail: "Файл больше 20 МБ" }, { status: 413 }),
      ),
    );
    const { user } = renderApp("/care/prescriptions");

    await user.click(await screen.findByRole("button", { name: "Новое назначение" }));
    const dialog = await screen.findByRole("dialog", { name: "Новое назначение" });
    await user.type(within(dialog).getByLabelText(/Что лечим/), "Бронхит");
    await user.upload(within(dialog).getByLabelText("Добавить фото"), photo("front.jpg"));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByRole("article", { name: "Бронхит" })).toBeVisible();
    expect(await screen.findByText("front.jpg: Файл больше 20 МБ")).toBeVisible();
  });

  it("не даёт закрыть форму и менять фото, пока назначение сохраняется", async () => {
    let finishUpload = () => {};
    const uploading = new Promise<void>((resolve) => {
      finishUpload = resolve;
    });
    server.use(
      http.post("/api/care/prescriptions/:id/images", async () => {
        await uploading;
        return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );
    const { user } = renderApp("/care/prescriptions");

    await user.click(await screen.findByRole("button", { name: "Новое назначение" }));
    const dialog = await screen.findByRole("dialog", { name: "Новое назначение" });
    await user.type(within(dialog).getByLabelText(/Что лечим/), "Бронхит");
    await user.upload(within(dialog).getByLabelText("Добавить фото"), photo("front.jpg"));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));

    expect(await within(dialog).findByRole("button", { name: "Сохраняю…" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Отмена" })).toBeDisabled();
    expect(within(dialog).getByLabelText("Добавить фото")).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Убрать front.jpg" })).toBeDisabled();
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog", { name: "Новое назначение" })).toBeVisible();

    finishUpload();
    expect(await screen.findByRole("article", { name: "Бронхит" })).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("не загружает вставленную картинку, пока открыта правка назначения", async () => {
    let uploads = 0;
    server.use(
      http.post("/api/care/prescriptions/:id/images", () => {
        uploads += 1;
        return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );
    const { user } = renderApp(`/care/prescriptions/${DEMO_PRESCRIPTION_ID}`);
    const pasteImage = () => {
      const file = photo("paste.jpg");
      const clipboardData = { types: ["Files"], files: [file], items: [], getData: () => "" };
      const event = createEvent.paste(document.body, { clipboardData });
      fireEvent(document.body, event);
      return event.defaultPrevented;
    };

    await user.click(await screen.findByRole("button", { name: "Изменить назначение" }));
    const dialog = await screen.findByRole("dialog");
    expect(pasteImage()).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Отмена" }));
    expect(pasteImage()).toBe(true);
    await waitFor(() => expect(uploads).toBe(1));
  });

  it("показывает свежие назначения первыми и ищет по тексту", async () => {
    resetCare({
      prescriptions: [
        mockPrescription({ title: "Гастрит", issued_on: "2025-03-01", instructions: "Диета" }),
        mockPrescription({ title: "Ангина", issued_on: "2026-11-20", instructions: "Полоскать" }),
      ],
    });
    const { user } = renderApp("/care/prescriptions");

    const list = await screen.findByRole("list", { name: "Назначения" });
    const titles = within(list)
      .getAllByRole("link")
      .map((link) => link.textContent);
    expect(titles[0]).toContain("Ангина");
    expect(titles[1]).toContain("Гастрит");

    const search = screen.getByLabelText("Найти назначение");
    await user.type(search, "диета");
    await waitFor(() => expect(screen.queryByText("Ангина")).toBeNull());
    expect(await screen.findByText("Гастрит")).toBeVisible();
    await user.clear(search);
    await user.type(search, "перелом");
    expect(await screen.findByText("Ничего не нашлось.")).toBeVisible();
  });

  it("меняет назначение, добавляет и удаляет фото, удаляет запись", async () => {
    const { user } = renderApp(`/care/prescriptions/${DEMO_PRESCRIPTION_ID}`);

    const article = await screen.findByRole("article", { name: "Ангина" });
    await user.click(within(article).getByRole("button", { name: "Изменить назначение" }));
    const dialog = await screen.findByRole("dialog", { name: "Ангина" });
    await user.clear(within(dialog).getByLabelText("Врач"));
    await user.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(carePrescriptions()[0]?.doctor).toBeNull());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.upload(screen.getByLabelText("Добавить фото"), photo("back.jpg"));
    expect(await screen.findByRole("img", { name: "Фото 2" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Удалить фото 1" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    await waitFor(() => expect(screen.queryByRole("img", { name: "Фото 2" })).toBeNull());
    expect(carePrescriptions()[0]?.images).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Удалить назначение" }));
    await user.click(await screen.findByRole("button", { name: "Удалить" }));
    expect(await screen.findByText(/Здесь будут назначения врачей/)).toBeVisible();
    expect(carePrescriptions()).toHaveLength(0);
  });
});
