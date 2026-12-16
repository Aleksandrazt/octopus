import { describe, expect, it } from "vitest";

import { albumHint } from "./album";

describe("albumHint", () => {
  it("говорит о вместимости альбома, пока картинки помещаются в один", () => {
    expect(albumHint(10)).toBe("Картинок: 10 · в один альбом Telegram помещается 10 фото");
  });

  it("считает, на сколько альбомов Telegram делится пост", () => {
    expect(albumHint(23)).toBe("Картинок: 23 · в Telegram получится альбомов: 3 по 10 фото");
  });
});
