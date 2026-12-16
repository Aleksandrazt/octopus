import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { bbCodeToMarkdown, parseBbCode } from "./bbcode";
import { BbText } from "./BbText";

describe("разбор BBCode", () => {
  it("строит дерево, закрывает пункты списка и оставляет неизвестные теги текстом", () => {
    expect(parseBbCode("[B]жир[/b] [todo] [list][*]раз[*]два[/list]")).toEqual([
      { tag: "b", arg: null, children: ["жир"] },
      " [todo] ",
      {
        tag: "list",
        arg: null,
        children: [
          { tag: "*", arg: null, children: ["раз"] },
          { tag: "*", arg: null, children: ["два"] },
        ],
      },
    ]);
  });

  it("не разбирает теги внутри кода и сохраняет лишний закрывающий тег", () => {
    expect(parseBbCode("[code][b]x[/b][/code][/i]")).toEqual([
      { tag: "code", arg: null, children: ["[b]x[/b]"] },
      "[/i]",
    ]);
  });

  it("закрывает незакрытые теги в конце и понимает одиночные теги", () => {
    expect(parseBbCode("[i]a [DISK FILE ID=n12] b")).toEqual([
      { tag: "i", arg: null, children: ["a ", { tag: "disk", arg: null, children: [] }, " b"] },
    ]);
  });
});

describe("BBCode в Markdown", () => {
  it("переписывает оформление, ссылки, списки, цитаты, код и упоминания", () => {
    expect(
      bbCodeToMarkdown(
        "[b]Важно[/b] [i]к[/i][u]у[/u][s]с[/s][b][/b] [url=https://example.com]макет[/url] " +
          "[url]https://a.test[/url] [img]https://a.test/1.png[/img] [USER=3]Иван[/USER]" +
          "[list][*]раз[*]два[/list][quote]первая\nвторая[/quote][code][b]npm test[/b][/code]" +
          "[color=red]цвет[/color][br][disk file id=1]\n\n\n\nконец",
      ),
    ).toBe(
      [
        "**Важно** *к*у~~с~~ [макет](https://example.com) https://a.test ![](https://a.test/1.png) @Иван",
        "- раз",
        "- два",
        "",
        "> первая",
        "> вторая",
        "",
        "```",
        "[b]npm test[/b]",
        "```",
        "цвет",
        "[вложение]",
        "",
        "конец",
      ].join("\n"),
    );
  });
});

describe("текст с BBCode", () => {
  it("показывает оформление, ссылки, цитаты, таблицы и упоминания", () => {
    render(
      <BbText
        text={
          "[b]Важно[/b] [i]к[/i][u]у[/u][s]с[/s] [url=https://example.com]макет[/url] " +
          "[url]https://a.test[/url] [url=javascript:alert(1)]плохая[/url] " +
          "[USER=3]Иван[/USER] [quote]цитата[/quote] [code]npm test[/code] " +
          "[list=1][*]первый[/list] [table][tr][th]Кол[/th][td]Знач[/td][/tr][/table] " +
          "[color=red]цвет[/color][br][disk file id=1]"
        }
      />,
    );

    expect(screen.getByText("Важно").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: "макет" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
    expect(screen.getByRole("link", { name: "https://a.test" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "плохая" })).not.toBeInTheDocument();
    expect(screen.getByText("плохая")).toBeInTheDocument();
    expect(screen.getByText(/@\s*Иван/)).toBeInTheDocument();
    expect(screen.getByText("цитата").tagName).toBe("BLOCKQUOTE");
    expect(screen.getByText("npm test").tagName).toBe("PRE");
    expect(screen.getByRole("listitem")).toHaveTextContent("первый");
    expect(screen.getByRole("cell", { name: "Знач" })).toBeInTheDocument();
    expect(screen.getByText("цвет")).toBeInTheDocument();
    expect(screen.getByText("[вложение]")).toBeInTheDocument();
  });
});
