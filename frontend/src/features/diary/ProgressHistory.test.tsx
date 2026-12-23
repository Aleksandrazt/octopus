import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

import type { Entry } from "./api";
import { ProgressHistory } from "./ProgressHistory";
import { column, entry, field, template } from "./testFixtures";

const workout = template([
  field({
    id: "ex",
    label: "Упражнения",
    kind: "list",
    columns: [column({ id: "name", label: "Упражнение", kind: "text" })],
  }),
]);
const day = (date: string) => entry(date, { ex: [{ name: "Присед" }] });

function history(entries: ReadonlyArray<Entry>) {
  return (
    <MemoryRouter>
      <ProgressHistory template={workout} entries={entries} open onToggle={() => undefined} />
    </MemoryRouter>
  );
}

const dayButton = (name: string) => screen.getByRole("button", { name });

describe("история тренировок", () => {
  it("открывает новую тренировку, пришедшую после показа списка из кэша", async () => {
    const [older, previous, latest] = [day("2026-01-01"), day("2026-01-02"), day("2026-01-10")];
    const { rerender } = render(history([older, previous]));
    expect(dayButton("2 января 2026")).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(dayButton("1 января 2026"));

    rerender(history([older, previous, latest]));

    expect(dayButton("10 января 2026")).toHaveAttribute("aria-expanded", "true");
    expect(dayButton("2 января 2026")).toHaveAttribute("aria-expanded", "false");
    // День, открытый вручную, остаётся открытым
    expect(dayButton("1 января 2026")).toHaveAttribute("aria-expanded", "true");
  });
});
