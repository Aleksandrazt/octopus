import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { apiUrl } from "@/mocks/url";
import { server } from "@/test/server";

import { toPayload, wishlistApi } from "./api";

describe("клиент Wishlist API", () => {
  it("передаёт списки статусов и приоритетов повторяющимися параметрами", async () => {
    let query = "";
    server.use(
      http.get(apiUrl("/wishlist/items"), ({ request }) => {
        query = decodeURIComponent(new URL(request.url).search);
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );

    await wishlistApi.list(
      {
        search: "кофе",
        category: "Дом",
        statuses: ["planned", "in_progress"],
        priorities: ["high"],
      },
      { field: "price", direction: "desc" },
      "next",
    );

    expect(query).toBe(
      "?search=кофе&category=Дом&status=planned&status=in_progress&priority=high" +
        "&sort_by=price&direction=desc&limit=50&cursor=next",
    );
  });

  it("запрашивает итог без параметров, когда фильтров нет", async () => {
    let path = "";
    server.use(
      http.get(apiUrl("/wishlist/totals"), ({ request }) => {
        path = new URL(request.url).search;
        return HttpResponse.json([{ currency: "RUB", total: "10.00", count: 1 }]);
      }),
    );

    await expect(wishlistApi.totals({})).resolves.toEqual([
      { currency: "RUB", total: "10.00", count: 1 },
    ]);
    expect(path).toBe("");
  });

  it("читает покупку и не отправляет пропущенную дату", async () => {
    const [created] = (await wishlistApi.list({}, { field: "title", direction: "asc" })).items;
    expect(created).toBeDefined();
    const wish = await wishlistApi.read(created?.id ?? "");
    expect(wish.title).toBe(created?.title);

    expect(toPayload({ status: "purchased" })).toEqual({ status: "purchased" });
    expect(toPayload({ targetDate: null })).toEqual({ target_date: null });
  });
});
