import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  mockProject,
  mockRepo,
  repos,
  resetDevelopment,
  workerCalls,
  workerHandlers,
} from "@/mocks/development";
import { renderApp } from "@/test/renderApp";

import { defaultBase } from "./gitApi";

const project = mockProject({ name: "api", local_path: "F:\\Code\\api" });

function setup(repo = mockRepo()) {
  resetDevelopment({ projects: [project] });
  repos.set(project.id_, repo);
  return { repo, ...renderApp(`/development/git/${project.id_}`) };
}

const region = async (name: string) => within(await screen.findByRole("region", { name }));
const writes = (action: string) =>
  workerCalls.filter((call) => call.type === "git_write" && call.input.action === action);

describe("Git репозитория", () => {
  it("предлагает выбрать репозиторий и ведёт в настройки, если их нет", async () => {
    resetDevelopment({ projects: [] });
    renderApp("/development/git");
    expect(await screen.findByText("Репозиториев пока нет")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Добавить репозиторий" })).toHaveAttribute(
      "href",
      "/development/repos",
    );
  });

  it("сообщает о ненайденном репозитории и не обращается к Worker", async () => {
    resetDevelopment({ projects: [project] });
    renderApp(`/development/git/${crypto.randomUUID()}`);
    expect(await screen.findByText(/Репозиторий не найден/u)).toBeInTheDocument();
    expect(workerCalls).toHaveLength(0);
  });

  it("удаляет открытый репозиторий прямо из списка и возвращает к выбору", async () => {
    const other = mockProject({ name: "web", local_path: "F:\\Code\\web" });
    resetDevelopment({ projects: [project, other] });
    const { user, router } = renderApp(`/development/git/${project.id_}`);

    const list = within(await screen.findByRole("navigation", { name: "Репозитории" }));
    await user.click(await list.findByRole("button", { name: "Удалить api" }));
    const confirm = within(await screen.findByRole("alertdialog"));
    expect(confirm.getByText("«api»")).toBeInTheDocument();
    await user.click(confirm.getByRole("button", { name: "Удалить" }));

    expect(await screen.findByText("Репозиторий удалён из приложения")).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.pathname).toBe("/development/git"));
    expect(list.queryByRole("link", { name: /api/u })).not.toBeInTheDocument();
    expect(list.getByRole("link", { name: /web/u })).toBeInTheDocument();
  });

  it("показывает ветку, upstream и расхождение, отправляет ветку после подтверждения", async () => {
    const { repo, user } = setup();
    const sync = await region("Синхронизация");
    expect(sync.getByText("feature/report")).toBeInTheDocument();
    expect(sync.getByText("origin/feature/report")).toBeInTheDocument();
    expect(sync.getByTitle("Коммитов для отправки")).toHaveTextContent("2");

    await user.click(sync.getByRole("button", { name: "Push" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/Коммитов к отправке: 2/u)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Отправить" }));

    expect(await screen.findByText("Ветка отправлена")).toBeInTheDocument();
    expect(writes("push")[0]?.input).toMatchObject({ branch: "feature/report", confirmed: true });
    expect(repo.ahead).toBe(0);
    await waitFor(() => expect(sync.getByRole("button", { name: "Push" })).toBeDisabled());
  });

  it("подтягивает изменения только fast-forward и получает обновления", async () => {
    const { user } = setup();
    const sync = await region("Синхронизация");
    await user.click(sync.getByRole("button", { name: "Pull" }));
    expect(await screen.findByText("Ветка обновлена")).toBeInTheDocument();
    expect(writes("pull")[0]?.input).toMatchObject({ expected_branch: "feature/report" });
    await user.click(sync.getByRole("button", { name: "Fetch" }));
    expect(await screen.findByText("Обновления получены")).toBeInTheDocument();
  });

  it("даёт подтянуть изменения, пока отставание не проверено через Fetch", async () => {
    const { user } = setup(mockRepo({ behind: 0 }));
    const sync = await region("Синхронизация");
    const pull = sync.getByRole("button", { name: "Pull" });
    expect(pull).toBeEnabled();
    await user.click(pull);
    expect(await screen.findByText("Ветка обновлена")).toBeInTheDocument();
  });

  it("при изменениях не даёт переключать ветку и убирает всё в stash", async () => {
    const { user } = setup(
      mockRepo({ files: [{ status: ".M", path: "src/app.ts", conflict: false }] }),
    );
    const changes = await region("Изменения: 1");
    expect(changes.getByText("src/app.ts")).toBeInTheDocument();
    const branches = await region("Ветки");
    expect((await branches.findAllByRole("button", { name: "Переключиться" }))[0]).toBeDisabled();
    expect(
      (await screen.findByRole("region", { name: "Синхронизация" })).querySelector("button[title]"),
    ).toBeDisabled();

    await user.click(changes.getByRole("button", { name: "Убрать всё в stash" }));
    expect(await screen.findByText("Изменения убраны в stash")).toBeInTheDocument();
    expect(writes("stash_create")[0]?.input).toMatchObject({ include_untracked: true });
    expect(await screen.findByText("Рабочее дерево чистое")).toBeInTheDocument();
  });

  it("переключает и создаёт ветки, показывает удалённые", async () => {
    const { user } = setup();
    const branches = await region("Ветки");
    const list = within(await branches.findByRole("list", { name: "Локальные ветки" }));
    const row = (await list.findByText("fix/old")).closest("li") as HTMLElement;
    await user.click(within(row).getByRole("button", { name: "Переключиться" }));
    expect(await screen.findByText("Ветка переключена")).toBeInTheDocument();
    expect(writes("switch")[0]?.input).toMatchObject({ branch: "fix/old" });

    const create = branches.getByRole("button", { name: "Создать ветку" });
    const newBranch = branches.getByRole("textbox", { name: "Новая ветка" });
    await user.type(newBranch, "bad..name ~^:");
    expect(create).toBeDisabled();
    expect(newBranch).toHaveAttribute("aria-invalid", "true");
    expect(newBranch).toHaveAccessibleDescription(/нельзя «\.\.»/u);
    await user.clear(newBranch);
    expect(newBranch).not.toHaveAttribute("aria-invalid");
    await user.type(newBranch, "feature/новая-ветка");
    expect(newBranch).not.toHaveAccessibleDescription();
    expect(create).toBeEnabled();
    await user.clear(newBranch);
    await user.type(newBranch, "feature/new");
    await user.click(create);
    expect(await screen.findByText("Ветка создана")).toBeInTheDocument();

    await user.click(branches.getByRole("button", { name: "Удалённые ветки: 2" }));
    expect(branches.getByRole("list", { name: "Удалённые ветки" })).toHaveTextContent(
      "origin/main",
    );
  });

  it("удаляет выбранные слитые ветки по одной и сообщает об отказах", async () => {
    const repo = mockRepo();
    const { user } = setup(repo);
    const cleanup = await region("Очистка слитых веток");
    expect(await cleanup.findByText("fix/old")).toBeInTheDocument();
    expect(cleanup.getByRole("combobox", { name: "Слиты в" })).toHaveValue("main");

    await user.click(cleanup.getByRole("checkbox", { name: "Выбрать все (2)" }));
    // Ветка изменилась после показа: Worker откажет, вторая всё равно удалится
    repo.local = repo.local.map((item) =>
      item.name === "fix/old" ? { ...item, hash: "9".repeat(40) } : item,
    );
    await user.click(cleanup.getByRole("button", { name: "Удалить выбранные (2)" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );

    expect(await screen.findByText("Удалено веток: 1")).toBeInTheDocument();
    expect(await cleanup.findByText(/Ветка изменилась/u)).toBeInTheDocument();
    expect(within(cleanup.getByRole("alert")).getByText("Не удалено веток: 1")).toBeVisible();
    expect(within(cleanup.getByRole("alert")).getByText("fix/old")).toBeVisible();
    expect(writes("branch_delete").map((call) => call.input.branch)).toEqual([
      "fix/old",
      "feature/done",
    ]);
    expect(repo.local.map((item) => item.name)).not.toContain("feature/done");
  });

  it("сообщает, что слитых веток нет", async () => {
    setup(mockRepo({ merged: {} }));
    expect(
      await (await region("Очистка слитых веток")).findByText(/Лишних веток нет/u),
    ).toBeInTheDocument();
  });

  it("применяет, применяет с удалением и удаляет записи stash", async () => {
    const repo = mockRepo({
      stashes: [
        { hash: "1".repeat(40), subject: "первый" },
        { hash: "2".repeat(40), subject: "второй" },
      ],
    });
    const { user } = setup(repo);
    const stash = await region("Stash");
    const entry = async (subject: string) =>
      within((await stash.findByText(subject)).closest("li") as HTMLElement);

    await user.click((await entry("первый")).getByRole("button", { name: "Применить" }));
    expect(await screen.findByText("Stash применён")).toBeInTheDocument();
    expect(writes("stash_apply")[0]?.input).toMatchObject({
      index: 0,
      expected_hash: "1".repeat(40),
    });

    await user.click((await entry("второй")).getByRole("button", { name: "Применить и удалить" }));
    expect(await screen.findByText("Stash применён и удалён")).toBeInTheDocument();

    await user.click((await entry("первый")).getByRole("button", { name: "Удалить" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );
    expect(await screen.findByText("Stash пуст.")).toBeInTheDocument();
  });

  it("удаляет выбранные записи stash разом, от старших номеров к младшим", async () => {
    const repo = mockRepo({
      stashes: [
        { hash: "1".repeat(40), subject: "первый" },
        { hash: "2".repeat(40), subject: "второй" },
        { hash: "3".repeat(40), subject: "третий" },
      ],
    });
    const { user } = setup(repo);
    const stash = await region("Stash");
    const drop = await stash.findByRole("button", { name: "Удалить выбранные (0)" });
    expect(drop).toBeDisabled();

    await user.click(stash.getByRole("checkbox", { name: "Выбрать «первый»" }));
    await user.click(stash.getByRole("checkbox", { name: "Выбрать «третий»" }));
    await user.click(stash.getByRole("button", { name: "Удалить выбранные (2)" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );

    expect(await screen.findByText("Удалено записей stash: 2")).toBeInTheDocument();
    expect(writes("stash_drop").map((write) => write.input.index)).toEqual([2, 0]);
    expect(repo.stashes.map((entry) => entry.subject)).toEqual(["второй"]);
  });

  it("выбирает все записи stash и показывает отказы по причине", async () => {
    const repo = mockRepo({
      stashes: [
        { hash: "1".repeat(40), subject: "первый" },
        { hash: "2".repeat(40), subject: "второй" },
      ],
    });
    const { user } = setup(repo);
    const stash = await region("Stash");
    await user.click(await stash.findByRole("checkbox", { name: "Выбрать все (2)" }));
    // Пока список на экране, кто-то уже поменял stash: запись по номеру 1 другая
    repo.stashes[1] = { hash: "9".repeat(40), subject: "чужой" };
    await user.click(stash.getByRole("button", { name: "Удалить выбранные (2)" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Удалить" }),
    );

    expect(await stash.findByText("Не удалено записей stash: 1")).toBeInTheDocument();
    expect(stash.getByText("Запись stash изменилась, обнови список")).toBeInTheDocument();
    expect(repo.stashes.map((entry) => entry.subject)).toEqual(["чужой"]);
  });

  it("сохраняет изменения в stash с подписью", async () => {
    const { user } = setup(
      mockRepo({ files: [{ status: "??", path: "new.txt", conflict: false }] }),
    );
    const stash = await region("Stash");
    await user.type(stash.getByRole("textbox", { name: "Подпись stash" }), "эксперимент");
    await user.click(stash.getByRole("checkbox", { name: "с новыми файлами" }));
    await user.click(stash.getByRole("button", { name: "Сохранить в stash" }));
    await waitFor(() =>
      expect(writes("stash_create")[0]?.input).toMatchObject({
        message: "эксперимент",
        include_untracked: false,
      }),
    );
  });

  it("показывает ошибку Worker и конфликтующие файлы", async () => {
    workerHandlers.set("git_status", () => ({ error: "Репозиторий недоступен" }));
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Репозиторий недоступен");
  });

  it("предупреждает о конфликте и об исходе операции", async () => {
    const { user } = setup(
      mockRepo({ files: [{ status: "UU", path: "src/a.ts", conflict: true }] }),
    );
    expect(await screen.findByText(/Есть конфликтующие файлы/u)).toBeInTheDocument();
    workerHandlers.set("git_write", (input) => ({
      result: {
        action: input.action,
        outcome: "conflict",
        state: {
          branch: "x",
          head: null,
          upstream: null,
          ahead: 0,
          behind: 0,
          dirty: true,
          files: [],
          truncated: false,
        },
      },
    }));
    await user.click((await region("Синхронизация")).getByRole("button", { name: "Fetch" }));
    expect(await screen.findByText(/остановился на конфликте/u)).toBeInTheDocument();
  });

  it("сообщает, что коммит за пользователем, и показывает отказ Worker", async () => {
    const { user } = setup();
    workerHandlers.set("git_write", (input) => ({
      result: {
        action: input.action,
        outcome: "awaiting_manual_commit",
        state: {
          branch: "x",
          head: null,
          upstream: null,
          ahead: 0,
          behind: 0,
          dirty: false,
          files: [],
          truncated: false,
        },
      },
    }));
    const sync = await region("Синхронизация");
    await user.click(sync.getByRole("button", { name: "Fetch" }));
    expect(await screen.findByText("Изменения подготовлены, коммит за тобой")).toBeInTheDocument();

    workerHandlers.set("git_write", () => ({ error: "remote недоступен" }));
    await user.click(sync.getByRole("button", { name: "Fetch" }));
    expect(await screen.findByText("remote недоступен")).toBeInTheDocument();

    workerHandlers.set("git_branches", () => ({ error: "Ветки не прочитаны" }));
    workerHandlers.set("git_stashes", () => ({ error: "Stash не прочитан" }));
    await user.click(screen.getByRole("button", { name: "Обновить" }));
    expect(await screen.findByText("Stash не прочитан")).toBeInTheDocument();
    expect((await screen.findAllByText("Ветки не прочитаны")).length).toBeGreaterThan(0);
  });

  it("без upstream предлагает первую отправку, а при обрезанном списке не удаляет ветки", async () => {
    const { user } = setup(mockRepo({ upstream: null, ahead: 0, behind: 0 }));
    workerHandlers.set("git_branches", (input) =>
      typeof input.base === "string"
        ? {
            result: {
              branches: [{ name: "old", hash: "1".repeat(40), current: false, remote: false }],
              truncated: true,
            },
          }
        : {
            result: {
              branches: [
                { name: "feature/report", hash: "b".repeat(40), current: true, remote: false },
                { name: "main", hash: "a".repeat(40), current: false, remote: false },
              ],
              truncated: false,
            },
          },
    );
    const sync = await region("Синхронизация");
    expect(sync.getByText("нет upstream")).toBeInTheDocument();
    await user.click(sync.getByRole("button", { name: "Push" }));
    expect(await screen.findByText(/будет отправлена в origin/u)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Отмена" }));

    const cleanup = await region("Очистка слитых веток");
    expect(await cleanup.findByText(/Список обрезан/u)).toBeInTheDocument();
    await user.click(cleanup.getByRole("checkbox", { name: /^old/u }));
    expect(cleanup.getByRole("button", { name: "Удалить выбранные (1)" })).toBeDisabled();
    await user.selectOptions(cleanup.getByRole("combobox", { name: "Слиты в" }), "feature/report");
    expect(cleanup.getByRole("combobox", { name: "Слиты в" })).toHaveValue("feature/report");
  });
});

describe("defaultBase", () => {
  const branch = (name: string, remote = false) => ({ name, hash: "a", current: false, remote });

  it("берёт основную ветку, иначе текущую", () => {
    expect(defaultBase([branch("dev"), branch("main")], "x")).toBe("main");
    expect(defaultBase([branch("main", true), branch("topic")], "topic")).toBe("topic");
    expect(defaultBase([], null)).toBe("");
  });
});
