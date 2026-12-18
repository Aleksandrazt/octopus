import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { optional } from "@/lib/promises";
import { apiUrl } from "@/mocks/url";
import { server } from "@/test/server";

import type { CursorPage } from "./common";
import { CrudClient } from "./crud";
import { gateway } from "./gateway";
import { several, useSectionMutation } from "./mutations";
import { createQueryClient } from "./queryClient";
import { ServiceGate } from "./ServiceGate";
import { useCursorList } from "./useCursorList";

function wrapper() {
  const queryClient = createQueryClient();
  const Wrapper = ({ children }: { readonly children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, Wrapper };
}

afterEach(() => vi.restoreAllMocks());

describe("useSectionMutation", () => {
  it("после успеха сообщает итог и перечитывает данные раздела", async () => {
    const success = vi.spyOn(toast, "success");
    const { queryClient, Wrapper } = wrapper();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(
      () =>
        useSectionMutation((name: string) => Promise.resolve(name.length), {
          invalidate: (name, length) => ["section", name, length],
          success: (name) => `Добавлено: ${name}`,
        }),
      { wrapper: Wrapper },
    );

    await act(() => result.current.mutateAsync("кот"));

    expect(success).toHaveBeenCalledWith("Добавлено: кот");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["section", "кот", 3] });
  });

  it("без сообщения правка проходит молча, ошибка уходит в уведомление", async () => {
    const success = vi.spyOn(toast, "success");
    const failure = vi.spyOn(toast, "error");
    const { Wrapper } = wrapper();
    const { result } = renderHook(
      () =>
        useSectionMutation(
          (fail: boolean) => (fail ? Promise.reject(new Error("Сбой")) : Promise.resolve()),
          {
            invalidate: ["section"],
          },
        ),
      { wrapper: Wrapper },
    );

    await act(() => result.current.mutateAsync(false));
    expect(success).not.toHaveBeenCalled();

    await act(async () => {
      await optional(result.current.mutateAsync(true));
    });
    expect(failure).toHaveBeenCalledWith("Сбой");
  });
});

describe("useSectionMutation: опции", () => {
  const failing = (fail: boolean) =>
    fail ? Promise.reject(new Error("Сбой")) : Promise.resolve(1);

  it("перечитывает несколько ключей и фильтр с predicate", async () => {
    const { queryClient, Wrapper } = wrapper();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const predicate = () => true;
    const { result } = renderHook(
      () =>
        useSectionMutation((id: string) => Promise.resolve(id), {
          invalidate: (id) => several(["one", id], { queryKey: ["two"], predicate }),
        }),
      { wrapper: Wrapper },
    );

    await act(() => result.current.mutateAsync("кот"));

    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["one", "кот"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["two"], predicate });
  });

  it("без refreshOnError после ошибки не перечитывает, с ним — перечитывает", async () => {
    const { queryClient, Wrapper } = wrapper();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(
      () => ({
        plain: useSectionMutation(failing, { invalidate: ["plain"] }),
        settled: useSectionMutation(failing, { invalidate: ["settled"], refreshOnError: true }),
      }),
      { wrapper: Wrapper },
    );

    await act(async () => {
      await optional(result.current.plain.mutateAsync(true));
      await optional(result.current.settled.mutateAsync(true));
    });

    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ["plain"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["settled"] });
  });

  it("silent не показывает ошибку, onError заменяет уведомление", async () => {
    const failure = vi.spyOn(toast, "error");
    const onError = vi.fn();
    const { Wrapper } = wrapper();
    const { result } = renderHook(
      () => ({
        silent: useSectionMutation(failing, { silent: true }),
        custom: useSectionMutation(failing, { onError }),
      }),
      { wrapper: Wrapper },
    );

    await act(async () => {
      await optional(result.current.silent.mutateAsync(true));
    });
    expect(failure).not.toHaveBeenCalled();

    await act(async () => {
      await optional(result.current.custom.mutateAsync(true));
    });
    expect(failure).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(new Error("Сбой"), true);
  });

  it("onSuccess получает ответ до перечитывания, сообщение может не показываться", async () => {
    const success = vi.spyOn(toast, "success");
    const calls: string[] = [];
    const { queryClient, Wrapper } = wrapper();
    vi.spyOn(queryClient, "invalidateQueries").mockImplementation(() => {
      calls.push("invalidate");
      return Promise.resolve();
    });
    const { result } = renderHook(
      () =>
        useSectionMutation(failing, {
          invalidate: ["section"],
          success: () => null,
          onSuccess: (count) => calls.push(`success ${count}`),
        }),
      { wrapper: Wrapper },
    );

    await act(() => result.current.mutateAsync(false));

    expect(calls).toEqual(["success 1", "invalidate"]);
    expect(success).not.toHaveBeenCalled();
  });

  it("мгновенно правит кэш и возвращает его при ошибке", async () => {
    const { queryClient, Wrapper } = wrapper();
    queryClient.setQueryData(["names"], ["кот"]);
    let reject: (error: Error) => void = () => undefined;
    const { result } = renderHook(
      () =>
        useSectionMutation(
          () =>
            new Promise<void>((_resolve, rejectWith) => {
              reject = rejectWith;
            }),
          {
            invalidate: ["names"],
            optimistic: {
              queryKey: ["names"],
              update: (names: string[] | undefined) => [...(names ?? []), "пёс"],
            },
          },
        ),
      { wrapper: Wrapper },
    );

    act(() => result.current.mutate());
    await waitFor(() => expect(queryClient.getQueryData(["names"])).toEqual(["кот", "пёс"]));

    act(() => reject(new Error("Сбой")));
    await waitFor(() => expect(queryClient.getQueryData(["names"])).toEqual(["кот"]));
  });

  it("передаёт настройки useMutation как есть", async () => {
    const { queryClient, Wrapper } = wrapper();
    const { result } = renderHook(
      () => useSectionMutation(failing, { gcTime: 0, mutationKey: ["secret"] }),
      { wrapper: Wrapper },
    );

    await act(() => result.current.mutateAsync(false));

    const [mutation] = queryClient.getMutationCache().findAll({ mutationKey: ["secret"] });
    expect(mutation?.options.gcTime).toBe(0);
  });
});

describe("useCursorList", () => {
  const FIRST: CursorPage<number> = { items: [1, 2], nextCursor: "second" };
  const LAST: CursorPage<number> = { items: [3], nextCursor: null };

  it("склеивает загруженные страницы и подгружает следующую по курсору", async () => {
    const cursors: Array<string | undefined> = [];
    const { Wrapper } = wrapper();
    const { result } = renderHook(
      () =>
        useCursorList(["numbers"], (cursor) => {
          cursors.push(cursor);
          return Promise.resolve(cursor ? LAST : FIRST);
        }),
      { wrapper: Wrapper },
    );

    await waitFor(() => expect(result.current.items).toEqual([1, 2]));
    expect(result.current.hasNextPage).toBe(true);

    await act(() => result.current.fetchNextPage());

    await waitFor(() => expect(result.current.items).toEqual([1, 2, 3]));
    expect(result.current.hasNextPage).toBe(false);
    expect(cursors).toEqual([undefined, "second"]);
  });

  it("не запрашивает выключенный список и спрашивает, когда перечитать", async () => {
    const loadPage = vi.fn(() => Promise.resolve(LAST));
    const refetchEvery = vi.fn(() => false as const);
    const { Wrapper } = wrapper();
    const { result, rerender } = renderHook(
      ({ enabled }) => useCursorList(["lazy"], loadPage, { enabled, refetchEvery }),
      { wrapper: Wrapper, initialProps: { enabled: false } },
    );

    expect(result.current.items).toEqual([]);
    expect(loadPage).not.toHaveBeenCalled();

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.items).toEqual([3]));
    expect(refetchEvery).toHaveBeenCalledWith([LAST]);
  });
});

const recordSchema = z.object({ id: z.string(), name: z.string() });
type NamedRecord = z.output<typeof recordSchema>;

interface Draft {
  readonly name: string;
  readonly createdOn?: string;
}

/** Клиент с переименованием поля: проверяет переопределение toPayload */
class RecordsApi extends CrudClient<NamedRecord, Draft> {
  list(search: string) {
    return this.page({ search, limit: 2 });
  }

  protected override toPayload({ createdOn, ...rest }: Partial<Draft>) {
    return { ...rest, created_on: createdOn };
  }
}

describe("CrudClient", () => {
  const api = new RecordsApi(gateway, "/records", recordSchema);
  const ID = "4a7c1a0e-1c1b-4c55-9a3f-0e8a3a0b6f11";

  it("ходит по типовым маршрутам CRUD", async () => {
    const calls: string[] = [];
    const remember = async ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      const body = request.method === "GET" ? "" : ` ${await request.text()}`;
      calls.push(`${request.method} ${url.pathname}${url.search}${body}`);
    };
    server.use(
      http.get(apiUrl("/records"), async (info) => {
        await remember(info);
        return HttpResponse.json({ items: [{ id: "1", name: "кот" }], next_cursor: null });
      }),
      http.get(apiUrl("/records/:id"), async (info) => {
        await remember(info);
        return HttpResponse.json({ id: "1", name: "кот" });
      }),
      http.post(apiUrl("/records"), async (info) => {
        await remember(info);
        return HttpResponse.json({ id: ID });
      }),
      http.patch(apiUrl("/records/:id"), async (info) => {
        await remember(info);
        return HttpResponse.json({ status: "ok" });
      }),
      http.post(apiUrl("/records/bulk-delete"), async (info) => {
        await remember(info);
        return HttpResponse.json({ deleted: 1 });
      }),
    );

    expect(await api.list("к")).toEqual({ items: [{ id: "1", name: "кот" }], nextCursor: null });
    expect(await api.get("1")).toEqual({ id: "1", name: "кот" });
    expect(await api.create({ name: "кот", createdOn: "2026-12-18" })).toBe(ID);
    await api.update("1", { name: "пёс" });
    expect(await api.remove("1")).toBe(1);

    expect(calls).toEqual([
      "GET /api/records?search=%D0%BA&limit=2",
      "GET /api/records/1",
      'POST /api/records {"name":"кот","created_on":"2026-12-18"}',
      'PATCH /api/records/1 {"name":"пёс"}',
      'POST /api/records/bulk-delete ["1"]',
    ]);
  });
});

describe("ServiceGate", () => {
  function renderGate() {
    const { Wrapper } = wrapper();
    return render(
      <Wrapper>
        <ServiceGate service="planner">
          <button type="button">В план дня</button>
        </ServiceGate>
      </Wrapper>,
    );
  }

  it("показывает действие, пока сервис доступен", async () => {
    renderGate();
    expect(await screen.findByRole("button", { name: "В план дня" })).toBeVisible();
  });

  it("прячет действие, когда сервис не отвечает", async () => {
    server.use(
      http.get(apiUrl("/check_all_services"), () =>
        HttpResponse.json({ gateway: { status: "ok" }, planner: { status: "error" } }),
      ),
    );
    renderGate();
    await waitFor(() => expect(screen.queryByRole("button", { name: "В план дня" })).toBeNull());
  });
});
