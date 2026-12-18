import { describe, expect, it } from "vitest";

import { isOneOf, keysOf } from "./choices";
import { ignoreHandled, optional } from "./promises";

describe("isOneOf и keysOf", () => {
  it("пропускают только значения из списка", () => {
    const sizes = ["s", "m"] as const;
    expect(isOneOf(sizes, "m")).toBe(true);
    expect(isOneOf(sizes, "xl")).toBe(false);
    expect(keysOf({ s: "Маленький", m: "Средний" })).toEqual(["s", "m"]);
  });
});

describe("ignoreHandled и optional", () => {
  it("гасят отказ уже показанной или необязательной операции", async () => {
    const failed = Promise.reject(new Error("Сбой"));
    ignoreHandled(failed);
    await expect(optional(Promise.reject(new Error("Сбой")))).resolves.toBeUndefined();
    await expect(optional(Promise.resolve(1))).resolves.toBe(1);
  });
});
