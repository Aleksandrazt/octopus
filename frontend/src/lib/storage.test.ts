import { act, renderHook } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";

import { clipboardFiles, imagesOnly } from "./files";
import { useStoredSet } from "./useStoredSet";

afterEach(() => vi.restoreAllMocks());

describe("useStoredSet", () => {
  it("переключает и заменяет значения и хранит их между запусками", () => {
    const { result } = renderHook(() => useStoredSet("test.set"));
    act(() => result.current.toggle("a"));
    act(() => result.current.toggle("b"));
    act(() => result.current.toggle("a"));
    expect([...result.current.values]).toEqual(["b"]);

    act(() => result.current.replace(["x", "y"]));
    expect(JSON.parse(localStorage.getItem("test.set") ?? "[]")).toEqual(["x", "y"]);

    const { result: again } = renderHook(() => useStoredSet("test.set"));
    expect([...again.current.values]).toEqual(["x", "y"]);
  });

  it("испорченное значение читается как пустой набор, сбой записи не роняет набор", () => {
    localStorage.setItem("broken.set", "{");
    localStorage.setItem("odd.set", JSON.stringify({ a: 1 }));
    localStorage.setItem("mixed.set", JSON.stringify(["a", 1]));
    expect(renderHook(() => useStoredSet("broken.set")).result.current.values.size).toBe(0);
    expect(renderHook(() => useStoredSet("odd.set")).result.current.values.size).toBe(0);
    expect([...renderHook(() => useStoredSet("mixed.set")).result.current.values]).toEqual(["a"]);

    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("квота");
    });
    const { result } = renderHook(() => useStoredSet("full.set"));
    act(() => result.current.toggle("a"));
    expect([...result.current.values]).toEqual(["a"]);
  });
});

describe("файлы из буфера обмена", () => {
  const png = new File(["png"], "a.png", { type: "image/png" });

  it("берёт files, а без них — файловые items", () => {
    expect(clipboardFiles(null)).toEqual([]);
    expect(clipboardFiles({ files: [png], items: [] } as unknown as DataTransfer)).toEqual([png]);
    const items = [
      { kind: "string", getAsFile: () => null },
      { kind: "file", getAsFile: () => png },
      { kind: "file", getAsFile: () => null },
    ];
    expect(clipboardFiles({ files: [], items } as unknown as DataTransfer)).toEqual([png]);
  });

  it("оставляет картинки нужных видов и сообщает о пропущенных", () => {
    const error = vi.spyOn(toast, "error");
    const text = new File(["t"], "a.txt", { type: "text/plain" });
    expect(imagesOnly([png, text])).toEqual([png]);
    expect(error).toHaveBeenCalledWith("Не картинки, пропущено файлов: 1");
    expect(imagesOnly([png], ["image/jpeg"])).toEqual([]);
  });
});
