import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Inbox, ListTodo, Settings } from "lucide-react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

import { SECTIONS } from "@/app/sections";

import {
  Badge,
  Button,
  buttonClassName,
  CardSection,
  Chip,
  EmptyState,
  HeaderTabs,
  SearchInput,
  SectionHeader,
} from ".";

function ControlledSearch({ clearable }: { readonly clearable?: boolean }) {
  const [value, setValue] = useState("");
  return (
    <SearchInput value={value} onValueChange={setValue} aria-label="Поиск" clearable={clearable} />
  );
}

describe("SearchInput", () => {
  it("передаёт введённый текст и очищает его крестиком", async () => {
    const user = userEvent.setup();
    render(<ControlledSearch clearable />);
    const input = screen.getByRole("textbox", { name: "Поиск" });
    expect(screen.queryByRole("button", { name: "Очистить поиск" })).toBeNull();

    await user.type(input, "кино");
    expect(input).toHaveValue("кино");

    await user.click(screen.getByRole("button", { name: "Очистить поиск" }));
    expect(input).toHaveValue("");
  });

  it("не показывает крестик без clearable", async () => {
    const user = userEvent.setup();
    render(<ControlledSearch />);
    await user.type(screen.getByRole("textbox", { name: "Поиск" }), "x");
    expect(screen.queryByRole("button", { name: "Очистить поиск" })).toBeNull();
  });
});

describe("Chip", () => {
  it("сообщает состояние через aria-pressed и вызывает onClick", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    const { rerender } = render(
      <Chip pressed={false} onClick={onClick}>
        Хочу
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: "Хочу" });
    expect(chip).toHaveAttribute("aria-pressed", "false");

    await user.click(chip);
    expect(onClick).toHaveBeenCalledOnce();

    rerender(
      <Chip pressed onClick={onClick}>
        Хочу
      </Chip>,
    );
    expect(chip).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Chip в ожидании ответа", () => {
  it("недоступна, сообщает aria-busy и показывает курсор ожидания", () => {
    render(
      <Chip pressed={false} busy>
        Дальше
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: "Дальше" });
    expect(chip).toBeDisabled();
    expect(chip).toHaveAttribute("aria-busy", "true");
    expect(chip).toHaveClass("cursor-wait");
  });

  it("без busy недоступная таблетка не показывает курсор ожидания", () => {
    render(
      <Chip pressed={false} disabled>
        Дальше
      </Chip>,
    );
    const chip = screen.getByRole("button", { name: "Дальше" });
    expect(chip).toBeDisabled();
    expect(chip).not.toHaveAttribute("aria-busy");
    expect(chip).not.toHaveClass("cursor-wait");
  });
});

describe("Button", () => {
  it("по умолчанию не отправляет форму", () => {
    render(<Button>Готово</Button>);
    expect(screen.getByRole("button", { name: "Готово" })).toHaveAttribute("type", "button");
  });

  it("даёт ссылке те же классы, что и кнопке", () => {
    render(
      <>
        <Button variant="primary" size="sm">
          Кнопка
        </Button>
        <a href="/" className={buttonClassName({ variant: "primary", size: "sm" })}>
          Ссылка
        </a>
      </>,
    );
    expect(screen.getByRole("link", { name: "Ссылка" }).className).toBe(
      screen.getByRole("button", { name: "Кнопка" }).className,
    );
  });
});

describe("SectionHeader", () => {
  it("показывает название раздела, вкладки и кнопки", () => {
    render(
      <MemoryRouter initialEntries={["/development/tasks"]}>
        <SectionHeader
          section={SECTIONS.development}
          tabs={
            <HeaderTabs
              label="Вкладки"
              tabs={[
                { to: "/development/tasks", label: "Задачи", icon: ListTodo },
                { to: "/development/settings", label: "Настройки", icon: Settings },
              ]}
            />
          }
          actions={<Button>Обновить</Button>}
        />
      </MemoryRouter>,
    );
    const header = screen.getByRole("banner");
    expect(within(header).getByText(SECTIONS.development.title)).toBeInTheDocument();
    expect(within(header).getByRole("button", { name: "Обновить" })).toBeInTheDocument();

    const tabs = within(header).getByRole("navigation", { name: "Вкладки" });
    expect(within(tabs).getByRole("link", { name: "Задачи" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(tabs).getByRole("link", { name: "Настройки" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("подсвечивает вкладку по своему правилу active", () => {
    render(
      <MemoryRouter initialEntries={["/media"]}>
        <HeaderTabs
          label="Инструменты"
          tabs={[
            { to: "/media/screenshot", label: "Скриншот", icon: ListTodo, active: true },
            { to: "/media/recorder", label: "Запись", icon: ListTodo, active: false },
          ]}
        />
      </MemoryRouter>,
    );
    const current = screen.getByRole("link", { name: "Скриншот" });
    expect(current).toHaveClass("bg-raised");
    expect(current).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Запись" })).not.toHaveAttribute("aria-current");
  });
});

describe("CardSection и EmptyState", () => {
  it("называет область по заголовку и показывает кнопки", () => {
    render(
      <CardSection title="Синхронизация" description="Пояснение" actions={<Badge>3</Badge>}>
        Содержимое
      </CardSection>,
    );
    const region = screen.getByRole("region", { name: "Синхронизация" });
    expect(within(region).getByRole("heading", { name: "Синхронизация" })).toBeInTheDocument();
    expect(within(region).getByText("3")).toBeInTheDocument();
  });

  it("показывает пояснение и первое действие пустого списка", () => {
    render(
      <EmptyState icon={Inbox} action={<Button>Добавить</Button>}>
        Здесь пусто
      </EmptyState>,
    );
    expect(screen.getByText("Здесь пусто")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Добавить" })).toBeInTheDocument();
  });
});
