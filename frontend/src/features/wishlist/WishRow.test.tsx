import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockWish, resetWishes } from "@/mocks/wishlist";
import { renderApp } from "@/test/renderApp";

describe("ссылка желания", () => {
  it("не превращает адрес с опасной схемой в ссылку", async () => {
    resetWishes([
      mockWish({ title: "Ловушка", url: "javascript:alert(1)" }),
      mockWish({ title: "Кроссовки", url: "https://www.shop.example/sneakers" }),
    ]);
    renderApp("/wishlist");

    await screen.findByText("Ловушка");
    const links = screen.getAllByRole("link").filter((link) => link.closest("li"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://www.shop.example/sneakers",
    ]);
  });
});

describe("название желания", () => {
  it("переносит длинное название, а не обрезает его многоточием", async () => {
    const title = "iPhone 18 Pro Max 1 ТБ, космический чёрный, с гравировкой";
    resetWishes([mockWish({ title })]);
    renderApp("/wishlist");

    const button = await screen.findByRole("button", { name: title });
    expect(button).toHaveTextContent(title);
    expect(button).not.toHaveClass("truncate");
    expect(button).toHaveClass("break-words");
  });
});
