import { describe, expect, it } from "vitest";

function requestWith(name: string): Request {
  const body = new FormData();
  body.append("file", new File(["содержимое"], name, { type: "image/png" }));
  body.append("caption", "подпись");
  return new Request("http://localhost/upload", { method: "POST", body });
}

describe("файлы в телах запросов", () => {
  it("доходят до обработчика с содержимым и типом", async () => {
    const form = await requestWith("a.png").clone().formData();

    const file = form.get("file") as File;
    expect(await file.text()).toBe("содержимое");
    expect(file.type).toBe("image/png");
    expect(form.get("caption")).toBe("подпись");
  });

  it("не меняют глобальный File после одновременных разборов", async () => {
    const original = File;

    await Promise.all([requestWith("a.png").formData(), requestWith("b.png").formData()]);

    expect(File).toBe(original);
  });
});
