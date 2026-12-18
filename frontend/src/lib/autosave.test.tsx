import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useAutosave } from "./autosave";

describe("useAutosave", () => {
  it("после ухода досохраняет правку и передаёт сбой в onLeaveError", async () => {
    const failure = new Error("Сбой");
    const save = vi.fn(() => Promise.reject(failure));
    const onLeaveError = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ value }) => useAutosave(value, "", save, onLeaveError),
      { initialProps: { value: "" } },
    );

    rerender({ value: "черновик" });
    unmount();

    expect(save).toHaveBeenCalledWith("черновик");
    await waitFor(() => expect(onLeaveError).toHaveBeenCalledWith(failure));
  });

  it("без onLeaveError оставляет сбой мутации, которая сама его показала", async () => {
    const save = vi.fn(() => Promise.reject(new Error("Сбой")));
    const { rerender, unmount } = renderHook(({ value }) => useAutosave(value, "", save), {
      initialProps: { value: "" },
    });

    rerender({ value: "черновик" });
    unmount();

    await waitFor(() => expect(save).toHaveBeenCalledWith("черновик"));
  });
});
