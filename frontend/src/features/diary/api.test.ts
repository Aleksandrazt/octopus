import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { mockEntry, resetDiary } from "@/mocks/diary";
import { apiUrl } from "@/mocks/url";
import { server } from "@/test/server";

import { diaryApi, photoSrc } from "./api";
import { addTags, MAX_TAGS } from "./tags";

describe("клиент Diary API", () => {
  it("строит адрес фото от корня Gateway", () => {
    expect(photoSrc("/diary/photos/1/content")).toBe("/api/diary/photos/1/content");
  });

  it("читает записи одного дня по возрастанию", async () => {
    let query = "";
    server.use(
      http.get(apiUrl("/diary/entries"), ({ request }) => {
        query = new URL(request.url).search;
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );

    await diaryApi.day("2026-12-15");

    expect(query).toBe("?date_from=2026-12-15&date_to=2026-12-15&direction=asc&limit=100");
  });

  it("отправляет фото с подписью и каждым тегом отдельным полем", async () => {
    const entry = mockEntry({ entry_date: "2026-12-15" });
    resetDiary([entry]);
    let received: FormData | undefined;
    server.use(
      http.post(apiUrl("/diary/entries/:id/photos"), async ({ request }) => {
        received = await request.formData();
        return HttpResponse.json({ id: crypto.randomUUID() }, { status: 201 });
      }),
    );

    await diaryApi.addPhoto(entry.id_, {
      file: new File(["png"], "a.png", { type: "image/png" }),
      caption: "Сад",
      tags: ["море", "кот"],
    });

    expect(received?.get("caption")).toBe("Сад");
    expect(received?.getAll("tags")).toEqual(["море", "кот"]);
    // Имя файла теряется по дороге через MSW в Node, поэтому сверяем содержимое
    expect(await (received?.get("file") as Blob).text()).toBe("png");
  });

  it("не отправляет пустую подпись", async () => {
    const entry = mockEntry({ entry_date: "2026-12-15" });
    resetDiary([entry]);

    await diaryApi.addPhoto(entry.id_, { file: new File(["png"], "a.png") });

    const [saved] = await diaryApi.day("2026-12-15");
    const photo = saved?.photos[0];
    expect(photo?.caption).toBeNull();
    expect(photo?.tags).toEqual([]);
  });
});

describe("теги", () => {
  it("приводят теги к нижнему регистру без повторов и сверх лимита", () => {
    expect(addTags(["море"], " Кот, МОРЕ,, семья ")).toEqual(["море", "кот", "семья"]);
    const many = Array.from({ length: MAX_TAGS }, (_, index) => `t${index}`);
    expect(addTags(many, "лишний")).toHaveLength(MAX_TAGS);
  });
});
