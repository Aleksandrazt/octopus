import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, NavLink } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useCurrentInView } from "./useCurrentInView";

const TAB_WIDTH = 100;
const ROW_WIDTH = 200;
const TABS = ["/a", "/b", "/c", "/d", "/e"];

function Strip() {
  const strip = useCurrentInView<HTMLElement>();
  return (
    <nav ref={strip}>
      {TABS.map((to) => (
        <NavLink key={to} to={to}>
          {to}
        </NavLink>
      ))}
    </nav>
  );
}

/** jsdom не считает раскладку: вкладки по 100 px стоят в ряд и сдвигаются прокруткой */
function stubLayout() {
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(ROW_WIDTH);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const index = TABS.indexOf(this.textContent);
    const scrolled = this.parentElement?.scrollLeft ?? 0;
    return index < 0
      ? new DOMRect(0, 0, ROW_WIDTH, 0)
      : new DOMRect(index * TAB_WIDTH - scrolled, 0, TAB_WIDTH, 0);
  });
}

describe("useCurrentInView", () => {
  afterEach(() => vi.restoreAllMocks());

  it("ставит открытую вкладку на середину строки при открытии и после перехода", async () => {
    stubLayout();
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/e"]}>
        <Strip />
      </MemoryRouter>,
    );
    const strip = screen.getByRole("navigation");
    expect(strip.scrollLeft).toBe(350);

    await user.click(screen.getByRole("link", { name: "/c" }));

    expect(strip.scrollLeft).toBe(150);
  });
});
