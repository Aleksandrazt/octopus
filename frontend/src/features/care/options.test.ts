import { describe, expect, it } from "vitest";

import type { Product } from "./api";
import { productTitles } from "./options";

function product(title: string, inUse: boolean): Product {
  return { id: title, title, purpose: null, notes: null, inUse } as Product;
}

describe("подсказки средств ухода", () => {
  it("сначала средства в ходу, без повторов названий", () => {
    expect(
      productTitles([
        product("Nivea", false),
        product("Bioderma", true),
        product("Nivea", true),
        product("тоник", true),
      ]),
    ).toEqual(["Bioderma", "Nivea", "тоник"]);
  });
});
