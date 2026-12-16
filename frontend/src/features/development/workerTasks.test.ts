import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { gateway } from "@/api/gateway";
import { apiUrl } from "@/mocks/url";
import { server } from "@/test/server";

import { pause, WorkerTaskError, WorkerTasks } from "./workerTasks";

const tasks = new WorkerTasks(gateway, 0);
const resultSchema = z.object({ value: z.number() });

/** Задача, которая отвечает по очереди заданными состояниями */
function sequence(states: ReadonlyArray<Record<string, unknown>>) {
  let index = 0;
  server.use(
    http.put(apiUrl("/tasks/:id"), ({ params }) =>
      HttpResponse.json({ id: params.id }, { status: 202 }),
    ),
    http.get(apiUrl("/tasks/:id"), ({ params }) => {
      const state = states[Math.min(index, states.length - 1)];
      index += 1;
      return HttpResponse.json({ id: params.id, ...state });
    }),
  );
}

describe("WorkerTasks", () => {
  it("опрашивает состояние, пока задача не выполнится", async () => {
    sequence([
      { status: "queued" },
      { status: "running" },
      { status: "succeeded", result: { value: 3 } },
    ]);
    await expect(tasks.run("x", {}, resultSchema)).resolves.toEqual({ value: 3 });
  });

  it("передаёт текст ошибки Worker", async () => {
    sequence([{ status: "failed", error: "Репозиторий занят" }]);
    await expect(tasks.run("x", {}, resultSchema)).rejects.toThrow("Репозиторий занят");
    sequence([{ status: "failed", error: null }]);
    await expect(tasks.run("x", {}, resultSchema)).rejects.toThrow("Worker не выполнил задачу");
  });

  it("перестаёт ждать после предела", async () => {
    sequence([{ status: "running" }]);
    const now = vi.spyOn(Date, "now");
    // Каждое обращение к часам сдвигает время на 6 минут: предел в 5 минут уже пройден
    let clock = 0;
    now.mockImplementation(() => (clock += 6 * 60_000));
    const error = await tasks.run("x", {}, resultSchema).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(WorkerTaskError);
    expect((error as WorkerTaskError).message).toBe("Worker не ответил вовремя");
    now.mockRestore();
  });

  it("прерывает ожидание по сигналу", async () => {
    sequence([{ status: "running" }]);
    const controller = new AbortController();
    const slow = new WorkerTasks(gateway, 60_000);
    const pending = slow.run("x", {}, resultSchema, { signal: controller.signal });
    setTimeout(() => controller.abort(new Error("Отменено")), 20);
    await expect(pending).rejects.toThrow();
  });

  it("снимает слушатель отмены после паузы и сразу отклоняет отменённый сигнал", async () => {
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    await pause(0, controller.signal);
    expect(removed.mock.calls[0]?.[1]).toBe(added.mock.calls[0]?.[1]);

    controller.abort(new Error("Отменено"));
    await expect(pause(60_000, controller.signal)).rejects.toThrow("Отменено");
    expect(added).toHaveBeenCalledTimes(1);
  });
});
