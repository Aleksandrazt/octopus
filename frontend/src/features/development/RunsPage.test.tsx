import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import {
  mockProject,
  mockRun,
  resetDevelopment,
  resetDevelopmentWorkspace,
} from "@/mocks/development";
import { renderApp } from "@/test/renderApp";

import { stepState } from "./runStages";

const project = mockProject({ name: "api" });

function setup(runs: ReturnType<typeof mockRun>[]) {
  resetDevelopment({ projects: [project] });
  resetDevelopmentWorkspace({ runs });
}

const stage = (name: string) => screen.getByRole("listitem", { name });

describe("запуски разработки", () => {
  it("показывает журнал и фильтрует по состоянию и репозиторию", async () => {
    const other = mockProject({ name: "web" });
    resetDevelopment({ projects: [project, other] });
    resetDevelopmentWorkspace({
      runs: [
        mockRun({ project_id: project.id_, title: "Ждёт решения" }),
        mockRun({
          project_id: other.id_,
          title: "Уже готов",
          status: "succeeded",
          pause: undefined,
        }),
        mockRun({ project_id: project.id_, title: "", bitrix_task_id: 77, status: "failed" }),
      ],
    });
    const user = userEvent.setup();
    renderApp("/development/runs");

    const list = within(await screen.findByRole("list", { name: "Запуски" }));
    expect(await list.findByText("Ждёт решения")).toBeInTheDocument();
    expect(list.getByText("Задача #77")).toBeInTheDocument();
    expect(list.getAllByText("Ждёт тебя")).toHaveLength(1);

    await user.selectOptions(screen.getByRole("combobox", { name: "Состояние" }), "waiting");
    await waitFor(() => expect(list.queryByText("Уже готов")).not.toBeInTheDocument());
    expect(list.getByText("Ждёт решения")).toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Состояние" }), "all");
    await user.selectOptions(screen.getByRole("combobox", { name: "Репозиторий" }), other.id_);
    await waitFor(() => expect(list.queryByText("Ждёт решения")).not.toBeInTheDocument());
    expect(list.getByText("Уже готов")).toBeInTheDocument();
  });

  it("подсказывает, откуда запускать, когда журнал пуст", async () => {
    setup([]);
    renderApp("/development/runs");
    expect(await screen.findByText(/Запусков нет/u)).toBeInTheDocument();
    expect(screen.getByText(/Выбери запуск/u)).toBeInTheDocument();
  });

  it("на ручной проверке показывает итоги и одобряет запуск", async () => {
    const run = mockRun({ project_id: project.id_ });
    setup([run]);
    const user = userEvent.setup();
    renderApp(`/development/runs/${run.run_id}`);

    expect(
      await screen.findByRole("heading", { name: "Экспорт отчёта в Excel" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Задача #101" })).toHaveAttribute(
      "href",
      "/development/tasks/101",
    );
    expect(stage("Ветка и реализация")).toHaveAttribute("data-state", "done");
    expect(stage("Твоя проверка")).toHaveAttribute("data-state", "waiting");
    expect(screen.getByText("Добавлен экспорт отчёта")).toBeInTheDocument();
    expect(screen.getByText("Открой отчёт и нажми «Экспорт»")).toBeInTheDocument();
    expect(screen.getByText(/№1 — ок/u)).toBeInTheDocument();
    expect(screen.getByText("Попыток: 1")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Одобрить и подготовить PR" }));

    expect(await screen.findByText("Сообщение коммита")).toBeInTheDocument();
    expect(run.log).toEqual(["decision:approve"]);
    expect(stage("Черновики коммита и PR")).toHaveAttribute("data-state", "done");
    expect(screen.getByText(/## Зачем/u)).toBeInTheDocument();
  });

  it("возвращает на доработку с замечаниями и не пускает пустые", async () => {
    const run = mockRun({ project_id: project.id_ });
    setup([run]);
    const user = userEvent.setup();
    renderApp(`/development/runs/${run.run_id}`);

    const send = await screen.findByRole("button", { name: "Вернуть с замечаниями" });
    expect(send).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Замечания" }), "Поправь отступы");
    await user.click(send);

    await waitFor(() => expect(run.log).toHaveLength(1));
    expect(run.log[0]).toMatch(/^review:[0-9a-f-]{36}:Поправь отступы$/u);
    expect(await screen.findByText("Проверка запущена заново")).toBeInTheDocument();
  });

  it("отменяет запуск после подтверждения", async () => {
    const run = mockRun({ project_id: project.id_ });
    setup([run]);
    const user = userEvent.setup();
    renderApp(`/development/runs/${run.run_id}`);

    await user.click(await screen.findByRole("button", { name: "Отменить запуск" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    await user.click(dialog.getByRole("button", { name: "Отменить запуск" }));

    await waitFor(() => expect(run.log).toEqual(["decision:cancel"]));
    expect((await screen.findAllByText("Отменён")).length).toBeGreaterThan(0);
  });

  it.each(["succeeded", "recovered"] as const)(
    "собирает текст закрытия задачи по ссылке на PR (%s)",
    async (status) => {
      const run = mockRun({
        project_id: project.id_,
        status,
        step: "drafts",
        pause: undefined,
      });
      setup([run]);
      const user = userEvent.setup();
      renderApp(`/development/runs/${run.run_id}`);

      const button = await screen.findByRole("button", { name: "Текст для задачи" });
      expect(button).toBeDisabled();
      await user.type(screen.getByRole("textbox", { name: "Ссылка на PR" }), "https://git/pr/7");
      await user.click(button);

      expect(await screen.findByText("Готово, PR: https://git/pr/7")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Копировать" }));
      expect(await screen.findByText("Текст закрытия задачи: скопировано")).toBeInTheDocument();
    },
  );

  it("на паузе после ошибки повторяет проверку, а на конфликте продолжает", async () => {
    const failed = mockRun({
      project_id: project.id_,
      pause: "manual_action",
      error: "Проверки не прошли",
      completed: { implementation: { task_id: crypto.randomUUID(), result: { title: "Экспорт" } } },
    });
    const conflict = mockRun({
      project_id: project.id_,
      pause: "merge_conflict",
      completed: {},
      merge: { files: ["src/app.ts"] },
    });
    setup([failed, conflict]);
    const user = userEvent.setup();
    const { router } = renderApp(`/development/runs/${failed.run_id}`);

    expect(await screen.findByRole("alert")).toHaveTextContent("Проверки не прошли");
    const pause = within(screen.getByRole("region", { name: "Нужно твоё действие" }));
    await user.type(
      pause.getByRole("textbox", { name: "Замечания для исправления" }),
      "Почини тест",
    );
    await user.click(pause.getByRole("button", { name: "Повторить проверку" }));
    await waitFor(() => expect(failed.log[0]).toMatch(/:Почини тест$/u));

    await router.navigate(`/development/runs/${conflict.run_id}`);
    const merge = within(await screen.findByRole("region", { name: "Конфликт слияния" }));
    expect(merge.getByText("src/app.ts")).toBeInTheDocument();
    await user.click(merge.getByRole("button", { name: "Готово, продолжить" }));
    await waitFor(() => expect(conflict.log).toEqual(["decision:resolved"]));
  });

  it("сообщает, что запуск не найден", async () => {
    setup([]);
    renderApp(`/development/runs/${crypto.randomUUID()}`);
    expect(await screen.findByRole("alert")).toHaveTextContent("Запуск не найден");
  });

  it("показывает конфликт решения и перечитывает запуск", async () => {
    const run = mockRun({ project_id: project.id_ });
    setup([run]);
    const user = userEvent.setup();
    renderApp(`/development/runs/${run.run_id}`);
    const approve = await screen.findByRole("button", { name: "Одобрить и подготовить PR" });
    run.status = "running";
    await user.click(approve);
    expect(await screen.findByText("Запуск не ожидает решения")).toBeInTheDocument();
  });
});

describe("stepState", () => {
  const run = (fields: Partial<ReturnType<typeof mockRun>>) => {
    const raw = mockRun({ project_id: project.id_, completed: {}, ...fields });
    return {
      id: raw.run_id,
      projectId: null,
      taskId: null,
      title: null,
      status: raw.status as "running",
      step: raw.step,
      completed: raw.completed,
      error: null,
      pause: null,
      pauseData: null,
      stepIndex: 0,
    };
  };

  it("различает идущий, упавший и будущий шаг", () => {
    expect(stepState(run({ status: "running", step: "review" }), "review")).toBe("active");
    expect(stepState(run({ status: "failed", step: "review" }), "review")).toBe("failed");
    expect(stepState(run({ status: "cancelled", step: "review" }), "review")).toBe("pending");
    expect(stepState(run({ status: "running", step: "review" }), "drafts")).toBe("pending");
  });
});
