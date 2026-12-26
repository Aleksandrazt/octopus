import { screen, waitFor, within } from "@testing-library/react";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { EXPORTER_PASSPHRASE, exporterRequests } from "@/mocks/exporter";
import { apiUrl } from "@/mocks/url";
import { renderApp } from "@/test/renderApp";
import { server } from "@/test/server";

const ARCHIVE = "octopus-export-20261201-080000.cexp";

describe("раздел «Перенос данных»", () => {
  it("создаёт архив выбранных блоков и показывает его в списке", async () => {
    const { user } = renderApp("/center/transfer");

    const card = await screen.findByRole("region", { name: "Новый архив" });
    await user.click(await within(card).findByLabelText("Трекер"));
    expect(within(card).queryByLabelText("Покупки")).not.toBeInTheDocument();
    await user.type(within(card).getByLabelText("Пароль архива"), EXPORTER_PASSPHRASE);
    await user.type(within(card).getByLabelText("Пароль ещё раз"), "другой пароль");
    const create = within(card).getByRole("button", { name: "Создать архив" });
    expect(create).toBeDisabled();

    await user.clear(within(card).getByLabelText("Пароль ещё раз"));
    await user.type(within(card).getByLabelText("Пароль ещё раз"), EXPORTER_PASSPHRASE);
    await user.click(create);

    const jobs = await screen.findByRole("region", { name: "Задания" });
    expect(await within(jobs).findByText("Готово")).toBeVisible();
    expect(within(jobs).getByRole("table", { name: "Опись архива" })).toBeVisible();
    expect(exporterRequests).toEqual([
      { kind: "export", blocks: ["credentials", "diary", "museum", "roadmap"] },
    ]);
    const files = screen.getByRole("list", { name: "Файлы" });
    expect(await within(files).findByText("octopus-export-20261217-120001.cexp")).toBeVisible();
    expect(within(card).getByLabelText("Пароль архива")).toHaveValue("");
  });

  it("называет блоки по-русски и крутит индикатор, пока смотрит репозиторий", async () => {
    server.use(
      http.get(apiUrl("/exporter/installer"), async () => {
        await delay("infinite");
        return HttpResponse.json({});
      }),
    );
    renderApp("/center/transfer");

    const card = await screen.findByRole("region", { name: "Новый архив" });
    expect(await within(card).findByLabelText("Личный музей")).toBeInTheDocument();
    expect(within(card).getByLabelText("Командный центр")).toBeInTheDocument();
    expect(within(card).queryByLabelText("museum")).toBeNull();
    const installer = screen.getByRole("region", { name: "Установщик" });
    expect(within(installer).getByRole("status", { name: "Загрузка" })).toBeInTheDocument();
    expect(installer).toHaveTextContent("Смотрю, что в репозитории…");
  });

  it("открывает архив паролем, считает, что добавится, и импортирует после подтверждения", async () => {
    const { user } = renderApp("/center/transfer");

    const files = await screen.findByRole("list", { name: "Файлы" });
    await user.click(await within(files).findByRole("button", { name: "Импорт…" }));
    const dialog = await screen.findByRole("dialog", { name: "Импорт архива" });
    expect(within(dialog).getByLabelText("Пароль архива")).toHaveFocus();

    await user.type(within(dialog).getByLabelText("Пароль архива"), "неверный пароль");
    await user.click(within(dialog).getByRole("button", { name: "Открыть архив" }));
    expect(await within(dialog).findByText("Пароль не подходит к этому архиву")).toBeVisible();

    await user.clear(within(dialog).getByLabelText("Пароль архива"));
    await user.type(within(dialog).getByLabelText("Пароль архива"), EXPORTER_PASSPHRASE);
    await user.click(within(dialog).getByRole("button", { name: "Открыть архив" }));
    const wishlist = await within(dialog).findByRole("checkbox", { name: /Покупки/ });
    expect(wishlist).toBeDisabled();
    expect(within(dialog).getByText("не установлен на стенде")).toBeVisible();
    await user.click(within(dialog).getByRole("checkbox", { name: /Трекер/ }));
    await user.click(within(dialog).getByRole("button", { name: "Что добавится" }));

    const report = await within(dialog).findByRole("region", { name: "Отчёт импорта" });
    expect(within(report).getByText(/Проверка без изменений/)).toBeVisible();
    expect(within(report).getByText(/добавится 20 из/)).toBeVisible();
    expect(within(report).getByText(/импорт добавит записей 20, файлов 5/)).toBeVisible();
    expect(within(report).getByText(/обновит записей 7/)).toBeVisible();
    expect(within(report).getByText(/отличаются и не перенесены 2/)).toBeVisible();
    expect(within(report).getByText(/останутся как на стенде: записей 2, файлов 1/)).toBeVisible();
    expect(within(report).getByText("можно перенести")).toBeVisible();
    expect(within(report).queryByText("перенесён")).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("checkbox", { name: /Трекер/ }));
    expect(within(dialog).queryByRole("region", { name: "Отчёт импорта" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("radio", { name: "Взять из архива" }));
    await user.click(within(dialog).getByRole("button", { name: "Импортировать" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Импортировать архив?" });
    await user.click(within(confirm).getByRole("button", { name: "Импортировать" }));

    const jobsCard = await screen.findByRole("region", { name: "Задания" });
    expect(
      await within(jobsCard).findByText(/Импорт закончен: добавлено записей 40, файлов 10/),
    ).toBeVisible();
    expect(within(jobsCard).getByText(/остались как на стенде: записей/)).toBeVisible();
    expect(within(jobsCard).getAllByText("Подробно по блокам")[0]).toBeVisible();
    for (const status of within(jobsCard).getAllByText("перенесён")) {
      expect(status).not.toBeVisible();
    }
    expect(exporterRequests.map(({ kind }) => kind)).toEqual([
      "inspect",
      "inspect",
      "import",
      "import",
    ]);
    expect(exporterRequests[2]).toMatchObject({
      archive: ARCHIVE,
      blocks: ["diary"],
      dry_run: true,
      allow_partial: false,
      on_conflict: "newer",
    });
    expect(exporterRequests[3]).toMatchObject({
      blocks: ["diary", "tracker"],
      dry_run: false,
      on_conflict: "archive",
    });
  });

  it("собирает установщик с архивом данных и предупреждает о незакоммиченном", async () => {
    const { user } = renderApp("/center/transfer");

    const card = await screen.findByRole("region", { name: "Установщик" });
    expect(await within(card).findByText("Не попадёт в установщик: 1")).toBeVisible();
    expect(within(card).getByText("новый")).toBeInTheDocument();
    expect(within(card).getByText("notes.md")).toBeInTheDocument();
    await user.selectOptions(within(card).getByLabelText("Данные внутри"), ARCHIVE);
    await user.click(within(card).getByRole("button", { name: "Собрать установщик" }));

    const jobs = await screen.findByRole("region", { name: "Задания" });
    expect(await within(jobs).findByText(/данные octopus-export-20261201/)).toBeVisible();
    expect(exporterRequests).toEqual([{ kind: "installer", archive: ARCHIVE }]);
    const files = screen.getByRole("list", { name: "Файлы" });
    expect(
      await within(files).findByRole("link", {
        name: "Скачать octopus-installer-20261217-120001-a8c9a0d.zip",
      }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(/\/exporter\/files\/octopus-installer-20261217-120001-a8c9a0d\.zip$/),
    );
  });

  it("загружает архив с другого стенда и удаляет файл после подтверждения", async () => {
    const { user } = renderApp("/center/transfer");

    const files = await screen.findByRole("list", { name: "Файлы" });
    await within(files).findByText(ARCHIVE);
    const archive = new File([new Uint8Array([67, 78, 68])], "с флешки.cexp");
    await user.upload(screen.getByLabelText("Файл архива"), archive);
    expect(await within(files).findByText("octopus-export-20261217-110000.cexp")).toBeVisible();

    await user.click(within(files).getByRole("button", { name: `Удалить ${ARCHIVE}` }));
    const confirm = await screen.findByRole("alertdialog", { name: "Удалить файл?" });
    await user.click(within(confirm).getByRole("button", { name: "Удалить" }));

    await waitFor(() => expect(within(files).queryByText(ARCHIVE)).not.toBeInTheDocument());
  });

  it("не даёт удалять файлы, пока идёт задание", async () => {
    server.use(
      http.get(apiUrl("/exporter/jobs"), () =>
        HttpResponse.json([
          {
            id: "00000000-0000-4000-8000-000000000099",
            kind: "installer",
            title: "Сборка установщика",
            status: "running",
            created_at: "2026-12-17T12:00:00Z",
            started_at: "2026-12-17T12:00:00Z",
            finished_at: null,
            error: null,
          },
        ]),
      ),
    );
    renderApp("/center/transfer");

    const files = await screen.findByRole("list", { name: "Файлы" });
    await within(files).findByText(ARCHIVE);

    await waitFor(() =>
      expect(
        within(files).getByRole("button", { name: "Удалить можно после текущего задания" }),
      ).toBeDisabled(),
    );
  });
});
