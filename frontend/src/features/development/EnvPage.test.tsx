import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  envFiles,
  mockEnvSet,
  mockProject,
  resetDevelopment,
  resetDevelopmentWorkspace,
  workerCalls,
  workerHandlers,
} from "@/mocks/development";
import { renderApp } from "@/test/renderApp";

const api = mockProject({ name: "api" });
const web = mockProject({ name: "web" });

function setup(sets: ReturnType<typeof mockEnvSet>[] = []) {
  resetDevelopment({ projects: [api, web] });
  resetDevelopmentWorkspace({ envSets: sets });
  return renderApp(`/development/env/${api.id_}`);
}

const card = async (name: string) => within(await screen.findByRole("article", { name }));
const dialog = async () => within(await screen.findByRole("dialog"));

describe("наборы env", () => {
  it("показывает наборы проекта с именами переменных без значений", async () => {
    setup([
      mockEnvSet({ name: "Локальный", project_id: api.id_ }),
      mockEnvSet({
        name: "Большой",
        project_id: api.id_,
        content: Array.from({ length: 14 }, (_, index) => `KEY_${index}=v`).join("\n"),
      }),
      mockEnvSet({ name: "Чужой", project_id: web.id_ }),
    ]);
    const local = await card("Локальный");
    expect(local.getByText("DB_URL")).toBeInTheDocument();
    expect(local.queryByText(/postgres:\/\/local/u)).not.toBeInTheDocument();
    expect((await card("Большой")).getByText("и ещё 2")).toBeInTheDocument();
    expect(screen.queryByText("Чужой")).not.toBeInTheDocument();
  });

  it("объясняет, как начать, когда наборов нет", async () => {
    setup();
    expect(await screen.findByText(/Наборов пока нет/u)).toBeInTheDocument();
  });

  it("запоминает текущий .env через Worker без значений в задаче", async () => {
    const { user } = setup();
    envFiles.set(`${api.id_}:.env`, "TOKEN=secret\nDEBUG=1\n");
    await user.click(await screen.findByRole("button", { name: "Запомнить текущий" }));
    const form = await dialog();
    await user.type(form.getByRole("textbox", { name: /Название/u }), "Стенд");
    await user.click(form.getByRole("button", { name: "Запомнить" }));

    expect(await screen.findByText(".env сохранён в набор: переменных 2")).toBeInTheDocument();
    expect(await card("Стенд")).toBeTruthy();
    const call = workerCalls.find((item) => item.type === "project_env_capture");
    expect(call?.input).toEqual({
      project_id: api.id_,
      name: "Стенд",
      target: ".env",
      confirmed: true,
    });
    expect(JSON.stringify(workerCalls)).not.toContain("secret");
  });

  it("проверяет название и путь файла", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Запомнить текущий" }));
    const form = await dialog();
    const target = form.getByRole("textbox", { name: /Файл/u });
    await user.clear(target);
    await user.type(target, "../secret.env");
    await user.click(form.getByRole("button", { name: "Запомнить" }));
    expect(form.getByRole("textbox", { name: /Название/u })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(form.getByText(/Путь внутри репозитория/u)).toBeInTheDocument();
    expect(workerCalls).toHaveLength(0);
    await user.click(form.getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("показывает ошибку Worker, если файла нет", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Запомнить текущий" }));
    const form = await dialog();
    await user.type(form.getByRole("textbox", { name: /Название/u }), "Стенд");
    await user.click(form.getByRole("button", { name: "Запомнить" }));
    expect(await screen.findByText("Файл .env не найден")).toBeInTheDocument();
  });

  it("создаёт набор из вставленного текста и сообщает о дубле", async () => {
    const { user } = setup([mockEnvSet({ name: "Есть", project_id: api.id_ })]);
    await user.click(await screen.findByRole("button", { name: "Новый набор" }));
    const form = await dialog();
    await user.type(form.getByRole("textbox", { name: /Название/u }), "Прод-копия");
    await user.type(form.getByRole("textbox", { name: /Содержимое/u }), "A=1{enter}B=2");
    await user.click(form.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Набор сохранён")).toBeInTheDocument();
    expect((await card("Прод-копия")).getByText("B")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Новый набор" }));
    const again = await dialog();
    await user.type(again.getByRole("textbox", { name: /Название/u }), "Есть");
    await user.click(again.getByRole("button", { name: "Сохранить" }));
    expect(await screen.findByText("Набор с таким названием уже есть")).toBeInTheDocument();
  });

  it("подставляет набор в проект после подтверждения", async () => {
    const set = mockEnvSet({ name: "Локальный", project_id: api.id_ });
    const { user } = setup([set]);
    envFiles.set(`${api.id_}:.env`, "OLD=1\n");
    await user.click((await card("Локальный")).getByRole("button", { name: "Подставить" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    expect(confirm.getByText(/будет перезаписан/u)).toBeInTheDocument();
    await user.click(confirm.getByRole("button", { name: "Перезаписать" }));

    expect(await screen.findByText(".env записан: переменных 2, было 1")).toBeInTheDocument();
    expect(envFiles.get(`${api.id_}:.env`)).toBe(set.content);
  });

  it("открывает значения только по кнопке и сохраняет правку", async () => {
    const set = mockEnvSet({ name: "Локальный", project_id: api.id_ });
    const { user } = setup([set]);
    await user.click((await card("Локальный")).getByRole("button", { name: "Изменить Локальный" }));
    const form = await dialog();
    expect(form.queryByRole("textbox", { name: /Содержимое/u })).not.toBeInTheDocument();
    await user.click(form.getByRole("button", { name: "Показать и изменить значения" }));
    const content = await form.findByRole("textbox", { name: /Содержимое/u });
    expect(content).toHaveValue(set.content);
    await user.clear(content);
    await user.type(content, "ONLY=1");
    await user.click(form.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Набор обновлён")).toBeInTheDocument();
    expect(set.content).toBe("ONLY=1");
    expect((await card("Локальный")).getByText("ONLY")).toBeInTheDocument();
  });

  it("переименовывает набор без открытия значений", async () => {
    const set = mockEnvSet({ name: "Старое", project_id: api.id_ });
    const { user } = setup([set]);
    await user.click((await card("Старое")).getByRole("button", { name: "Изменить Старое" }));
    const form = await dialog();
    const name = form.getByRole("textbox", { name: /Название/u });
    await user.clear(name);
    await user.type(name, "Новое");
    await user.click(form.getByRole("button", { name: "Сохранить" }));
    expect(await card("Новое")).toBeTruthy();
    expect(set.content).toContain("DB_URL");
  });

  it("копирует набор в другой проект", async () => {
    const set = mockEnvSet({ name: "Общий", project_id: api.id_ });
    const { user, router } = setup([set]);
    await user.click(
      (await card("Общий")).getByRole("button", { name: "Копировать Общий в другой проект" }),
    );
    const form = await dialog();
    expect(form.getByRole("combobox", { name: "В репозиторий" })).toHaveValue(web.id_);
    await user.click(form.getByRole("button", { name: "Копировать" }));
    expect(await screen.findByText("Набор скопирован")).toBeInTheDocument();

    await router.navigate(`/development/env/${web.id_}`);
    // У api тоже есть «Общий»: без ожидания заголовка web поиск может вернуть карточку
    // старой страницы, которую React убирает следующим обновлением
    expect(await screen.findByRole("heading", { level: 1, name: "web" })).toBeInTheDocument();
    expect((await card("Общий")).getByText("DB_URL")).toBeInTheDocument();
  });

  it("удаляет набор после подтверждения", async () => {
    const { user } = setup([mockEnvSet({ name: "Лишний", project_id: api.id_ })]);
    await user.click((await card("Лишний")).getByRole("button", { name: "Удалить Лишний" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Набор удалён")).toBeInTheDocument();
    expect(await screen.findByText(/Наборов пока нет/u)).toBeInTheDocument();
  });

  it("сверяет .env с шаблонами", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Сверить с шаблонами" }));
    const report = within(await screen.findByRole("region", { name: "Сверка с шаблонами" }));
    expect(report.getByText("не хватает 1")).toBeInTheDocument();
    expect(report.getByText("пустых 1")).toBeInTheDocument();
    expect(report.getByText("лишних 1")).toBeInTheDocument();
    // Имена переменных — метками в раскрытой строке
    await user.click(report.getByText("не хватает 1"));
    expect(
      within(report.getByRole("list", { name: "Не хватает" })).getByText("SECRET_KEY"),
    ).toBeVisible();
    expect(
      within(report.getByRole("list", { name: "Пустые" })).getByText("SENTRY_DSN"),
    ).toBeVisible();
    expect(
      within(report.getByRole("list", { name: "Нет в шаблоне" })).getByText("LOCAL_ONLY"),
    ).toBeVisible();
    await user.click(report.getByRole("button", { name: "Скрыть сверку" }));
    expect(screen.queryByRole("region", { name: "Сверка с шаблонами" })).not.toBeInTheDocument();
  });

  it("сообщает, что шаблонов нет, и показывает сбои файлов", async () => {
    const { user } = setup();
    workerHandlers.set("project_env", () => ({ result: { ok: true, files: [] } }));
    await user.click(await screen.findByRole("button", { name: "Сверить с шаблонами" }));
    expect(await screen.findByText(/нет шаблонов/u)).toBeInTheDocument();

    workerHandlers.set("project_env", () => ({
      result: {
        ok: false,
        files: [
          {
            template: "a/.env.example",
            env_file: "a/.env",
            env_exists: false,
            ok: false,
            error: "Файл слишком большой",
          },
          { template: ".env.example", env_file: ".env", env_exists: true, ok: true },
        ],
      },
    }));
    await user.click(screen.getByRole("button", { name: "Сверить с шаблонами" }));
    expect(await screen.findByText("Файл слишком большой")).toBeInTheDocument();
    // Готовые файлы скрыты, пока не попросить показать все
    expect(screen.queryByText("Все переменные шаблона заданы")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Показать все (2)" }));
    expect(screen.getByText("Все переменные шаблона заданы")).toBeInTheDocument();

    workerHandlers.set("project_env", () => ({
      result: {
        ok: false,
        files: [
          { template: "a/.env.example", env_file: "a/.env", env_exists: false, ok: false },
          { template: ".env.example", env_file: ".env", env_exists: true, ok: true },
        ],
      },
    }));
    await user.click(screen.getByRole("button", { name: "Сверить с шаблонами" }));
    expect(await screen.findByText("нет файла .env")).toBeInTheDocument();
    expect(screen.getByText("без .env 1")).toBeInTheDocument();
  });
  it("считает каждый файл в одном состоянии, и счётчики совпадают со списком", async () => {
    const { user } = setup();
    const missing = (key: string) => ({ key, example: "", comment: "" });
    const file = (template: string, envExists: boolean, extra: Record<string, unknown> = {}) => ({
      template,
      env_file: template.replace(/\.example$/u, ""),
      env_exists: envExists,
      ok: false,
      missing: [],
      empty: [],
      extra: [],
      ...extra,
    });
    workerHandlers.set("project_env", () => ({
      result: {
        ok: false,
        files: [
          // Шаблон без переменных: .env ему не нужен, файл готов
          file("care/.env.example", false, { ok: true }),
          file("api/.env.example", false, { missing: [missing("PORT")] }),
          file("bot/.env.example", true, { missing: [missing("TOKEN"), missing("CHAT")] }),
          file("web/.env.example", true, { empty: ["SENTRY_DSN"] }),
          file(".env.example", true, { ok: true }),
        ],
      },
    }));
    await user.click(await screen.findByRole("button", { name: "Сверить с шаблонами" }));
    const report = within(await screen.findByRole("region", { name: "Сверка с шаблонами" }));

    expect(await report.findByText("готово 2")).toBeInTheDocument();
    expect(report.getByText("с пропусками 2")).toBeInTheDocument();
    expect(report.getByText("без .env 1")).toBeInTheDocument();
    expect(report.getAllByText(/^не хватает \d+$/u)).toHaveLength(1);
    expect(report.getAllByText(/^пустых \d+$/u)).toHaveLength(1);
    expect(report.getAllByText("нет файла .env")).toHaveLength(1);

    await user.click(report.getByRole("button", { name: "Показать все (5)" }));
    expect(report.getAllByText("нет файла .env")).toHaveLength(1);
    expect(report.getByText("В шаблоне нет переменных")).toBeInTheDocument();
    expect(report.getAllByText("Все переменные шаблона заданы")).toHaveLength(1);
  });
});
