import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockSecret, resetSecrets } from "@/mocks/credentials";
import { renderApp } from "@/test/renderApp";

describe("адрес записи", () => {
  it("показывает адрес с опасной схемой текстом, а не ссылкой", async () => {
    const unsafe = mockSecret({ name: "Ловушка", kind: "link", url: "javascript:alert(1)" });
    resetSecrets([unsafe]);
    renderApp(`/credentials/${unsafe.id_}`);

    expect(await screen.findByText("javascript:alert(1)")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "javascript:alert(1)" })).toBeNull();
  });

  it("открывает http-адрес в новой вкладке", async () => {
    const wiki = mockSecret({ name: "Вики", kind: "link", url: "https://wiki.example.com" });
    resetSecrets([wiki]);
    renderApp(`/credentials/${wiki.id_}`);

    const link = await screen.findByRole("link", { name: "https://wiki.example.com" });
    expect(link).toHaveAttribute("href", "https://wiki.example.com");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
