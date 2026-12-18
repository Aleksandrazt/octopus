import { describe, expect, it } from "vitest";

import { safeHref } from "./safeHref";

describe("safeHref", () => {
  it.each([
    ["https://example.com/a?b=1", "https://example.com/a?b=1"],
    ["  HTTP://Example.com ", "HTTP://Example.com"],
    ["mailto:me@example.com", "mailto:me@example.com"],
  ])("пропускает %s", (value, expected) => {
    expect(safeHref(value)).toBe(expected);
  });

  it.each([
    "javascript:alert(1)",
    " JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox",
    "//evil.example",
    "example.com",
    "",
    null,
    undefined,
  ])("отбрасывает %s", (value) => {
    expect(safeHref(value)).toBeNull();
  });
});
