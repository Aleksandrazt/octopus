import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import type { SharedImage } from "@/app/slotRegistry";
import { server } from "@/test/server";

import {
  editableImages,
  filterImages,
  imageLabels,
  sharedImageFiles,
  sharedImageName,
} from "./appImages";

function shared(fields: Partial<SharedImage> = {}): SharedImage {
  return {
    id: "1",
    src: "/api/test/images/1",
    contentType: "image/jpeg",
    caption: "",
    sourceKey: "diary:1",
    ...fields,
  };
}

describe("картинки из приложения", () => {
  it("собирает имя файла из подписи без запрещённых знаков и с расширением по типу", () => {
    expect(sharedImageName(shared({ caption: "Мама и папа. Москва" }))).toBe(
      "Мама и папа. Москва.jpg",
    );
    expect(sharedImageName(shared({ caption: "Встреча 12:30\nв кафе / центр" }))).toBe(
      "Встреча 12 30 в кафе центр.jpg",
    );
    expect(sharedImageName(shared({ caption: "  ", contentType: "image/png" }))).toBe(
      "diary-1.png",
    );
    expect(sharedImageName(shared({ caption: "я".repeat(200) }))).toBe(`${"я".repeat(80)}.jpg`);
  });

  it("оставляет только форматы, которые открывают инструменты", () => {
    const images = [
      shared({ contentType: "image/webp" }),
      shared({ contentType: "image/svg+xml" }),
      shared({ contentType: "video/mp4" }),
    ];
    expect(editableImages(images).map(({ contentType }) => contentType)).toEqual(["image/webp"]);
  });

  it("отдаёт скачанные картинки, даже если одна не загрузилась", async () => {
    server.use(
      http.get("/api/test/images/ok", () => new HttpResponse("data")),
      http.get("/api/test/images/gone", () => new HttpResponse(null, { status: 404 })),
    );
    const ok = shared({ src: "/api/test/images/ok", caption: "Парк" });
    const gone = shared({ src: "/api/test/images/gone", caption: "Пруд" });

    const { files, failed } = await sharedImageFiles([ok, gone]);

    expect(files.map(({ name, type }) => [name, type])).toEqual([["Парк.jpg", "image/jpeg"]]);
    expect(failed).toEqual([gone]);
  });

  it("собирает метки картинок раздела, частые первыми", () => {
    const images = [
      shared({ labels: ["Из трекера", "#кино"] }),
      shared({ labels: ["Свои", "#кино", "#кино"] }),
      shared({ labels: ["#море"] }),
      shared(),
    ];
    expect(imageLabels(images)).toEqual(["#кино", "#море", "Из трекера", "Свои"]);
  });

  it("отбирает картинки по метке и ищет по подписи и записи без учёта регистра", () => {
    const frame = shared({ sourceKey: "a", caption: "Кадр", group: "Солярис", labels: ["#кино"] });
    const sketch = shared({ sourceKey: "b", caption: "Набросок", labels: ["Свои"] });
    const plain = shared({ sourceKey: "c", caption: "Без меток" });
    const images = [frame, sketch, plain];

    expect(filterImages(images, {})).toEqual(images);
    expect(filterImages(images, { label: "#кино" })).toEqual([frame]);
    expect(filterImages(images, { search: "  СОЛЯ " })).toEqual([frame]);
    expect(filterImages(images, { search: "набро" })).toEqual([sketch]);
    expect(filterImages(images, { label: "Свои", search: "кадр" })).toEqual([]);
  });
});
