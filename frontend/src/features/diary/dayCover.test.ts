import { describe, expect, it } from "vitest";

import type { Entry, Photo } from "./api";
import { dayCoverChoice } from "./dayCover";
import { entry, template } from "./testFixtures";

const DAY = "2026-12-15";

function photo(id: string, fields: Partial<Photo> = {}): Photo {
  return {
    id,
    contentType: "image/jpeg",
    size: 1,
    caption: null,
    position: 0,
    tags: [],
    dayCover: false,
    src: `/api/diary/photos/${id}/content`,
    createdAt: new Date(),
    kind: "photo",
    ...fields,
  };
}

/** Запись дня, созданная в указанный час; без шаблона, если его не задали */
function dayEntry(hour: number, photos: Photo[], templateId: string | null = null): Entry {
  const at = new Date(Date.UTC(2026, 11, 15, hour));
  return { ...entry(DAY, {}), id: `e${hour}`, templateId, photos, createdAt: at, updatedAt: at };
}

/** Тип «t» скрыт из воспоминаний: его фото сами обложкой не становятся */
const hidden = template([]);

describe("обложка дня", () => {
  it("без выбора берёт первое фото записи открытого типа, а скрытое предлагает выбрать", () => {
    const figure = photo("figure");
    const walk = photo("walk");
    const clip = photo("clip", { kind: "video", contentType: "video/mp4" });
    const entries = [dayEntry(20, [walk]), dayEntry(8, [figure, clip], hidden.id)];

    const choice = dayCoverChoice(entries, [hidden]);

    expect(choice.currentId).toBe("walk");
    // Порядок — по времени создания записей, видео в выбор не попадает
    expect(choice.pictures.map(({ id }) => id)).toEqual(["figure", "walk"]);
  });

  it("предпочитает выбранное фото, даже из записи скрытого типа", () => {
    const entries = [
      dayEntry(8, [photo("walk")]),
      dayEntry(9, [photo("figure", { dayCover: true })], hidden.id),
    ];
    expect(dayCoverChoice(entries, [hidden]).currentId).toBe("figure");
  });

  it("не находит обложку в дне без фото", () => {
    expect(dayCoverChoice([dayEntry(8, [])], []).currentId).toBeUndefined();
  });
});
