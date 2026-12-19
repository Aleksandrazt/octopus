import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  COALESCE_MS,
  createHistory,
  HISTORY_LIMIT,
  pushHistory,
  redoHistory,
  undoHistory,
  useHistory,
} from "./history";

describe("история правок", () => {
  it("отменяет и повторяет шаги", () => {
    const history = pushHistory(pushHistory(createHistory(1), 2), 3);
    const undone = undoHistory(history);
    expect(undone.present).toBe(2);
    expect(redoHistory(undone).present).toBe(3);
  });

  it("не меняется, когда отменять или повторять нечего", () => {
    const history = createHistory("a");
    expect(undoHistory(history)).toBe(history);
    expect(redoHistory(history)).toBe(history);
  });

  it("не добавляет шаг для того же значения", () => {
    const history = createHistory(1);
    expect(pushHistory(history, 1)).toBe(history);
  });

  it("склеивает быстрые правки одного ключа", () => {
    const first = pushHistory(createHistory(0), 1, "slider", 1000);
    const second = pushHistory(first, 2, "slider", 1000 + COALESCE_MS - 1);
    expect(second.past).toEqual([0]);
    const later = pushHistory(second, 3, "slider", 1000 + COALESCE_MS * 3);
    expect(later.past).toEqual([0, 2]);
  });

  it("склеивает медленное перетаскивание в один шаг, а новое — отдельно", () => {
    const first = pushHistory(createHistory(0), 1, "drag-1", 1000, "gesture");
    const slow = pushHistory(first, 2, "drag-1", 1000 + COALESCE_MS * 5, "gesture");
    expect(slow.past).toEqual([0]);
    expect(undoHistory(slow).present).toBe(0);
    const next = pushHistory(slow, 3, "drag-2", 1000 + COALESCE_MS * 5 + 1, "gesture");
    expect(next.past).toEqual([0, 2]);
  });

  it("новая правка стирает отменённые шаги", () => {
    const history = undoHistory(pushHistory(createHistory(1), 2));
    expect(pushHistory(history, 5).future).toEqual([]);
  });

  it("хранит не больше предела шагов", () => {
    let history = createHistory(0);
    for (let value = 1; value <= HISTORY_LIMIT + 5; value += 1) {
      history = pushHistory(history, value);
    }
    expect(history.past).toHaveLength(HISTORY_LIMIT);
  });

  it("работает как хук с функцией обновления и сбросом", () => {
    const { result } = renderHook(() => useHistory(1));
    act(() => result.current.push((value) => value + 1));
    expect(result.current.value).toBe(2);
    expect(result.current.canUndo).toBe(true);
    act(() => result.current.undo());
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.redo());
    expect(result.current.value).toBe(2);
    act(() => result.current.reset(10));
    expect(result.current).toMatchObject({ value: 10, canUndo: false, canRedo: false });
  });
});
