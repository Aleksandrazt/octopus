import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FolderGit2, Inbox, ListTodo, Settings } from "lucide-react";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

import {
  Badge,
  Button,
  buttonClassName,
  CardSection,
  ChoiceSelect,
  Chip,
  Dialog,
  EmptyState,
  HeaderTabs,
  ImageLink,
  PageTitle,
  SearchInput,
  SectionHeader,
  SidebarSection,
  type SectionLook,
} from ".";

const SECTION: SectionLook = {
  title: "Разработка",
  icon: FolderGit2,
  tone: "from-sky-400 to-blue-600",
  glow: "shadow-sky-500/30",
};

function ControlledSearch({ clearable }: { readonly clearable?: boolean }) {
  const [value, setValue] = useState("");
  return (
    <SearchInput value={value} onValueChange={setValue} aria-label="Поиск" clearable={clearable} />
  );
}

/** Окно с раскрывашкой, как кнопка «Обзор…» в окне проекта */
function DialogWithDisclosure() {
  const [open, setOpen] = useState(true);
  const [expanded, setExpanded] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Проект">
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        Обзор…
      </button>
    </Dialog>
  );
}

describe("Dialog", () => {
  it("закрывается по Esc, даже когда фокус на раскрытой кнопке", async () => {
    const user = userEvent.setup();
    render(<DialogWithDisclosure />);
    await user.click(screen.getByRole("button", { name: "Обзор…" }));
    expect(screen.getByRole("button", { name: "Обзор…" })).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Проект" })).not.toBeInTheDocument();
  });
});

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

describe("ChoiceSelect", () => {
  it("отдаёт выбранное значение из списка и показывает дополнительные варианты", async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    render(
      <ChoiceSelect
        aria-label="Размер"
        choices={["s", "m"] as const}
        label={(size) => size.toUpperCase()}
        value="s"
        onChoose={onChoose}
      >
        <option value="xl" disabled>
          XL
        </option>
      </ChoiceSelect>,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Размер" }), "M");

    expect(onChoose).toHaveBeenCalledWith("m");
    expect(screen.getByRole("option", { name: "XL" })).toBeDisabled();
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
          section={SECTION}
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
    expect(within(header).getByText(SECTION.title)).toBeInTheDocument();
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

  it("не прячет название раздела на узком экране", () => {
    render(
      <MemoryRouter>
        <SectionHeader section={SECTION} />
      </MemoryRouter>,
    );
    const title = within(screen.getByRole("banner")).getByText(SECTION.title);
    expect(title).not.toHaveClass("hidden");
    expect(title).toHaveClass("truncate");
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

describe("PageTitle и SidebarSection", () => {
  it("заголовок страницы — h1 выбранного вида с дополнительными классами", () => {
    render(
      <PageTitle variant="gallery" className="mt-1">
        Зал
      </PageTitle>,
    );
    const title = screen.getByRole("heading", { level: 1, name: "Зал" });
    expect(title).toHaveClass("font-serif", "mt-1");
  });

  it("блок боковой колонки подписан заголовком и показывает действие", () => {
    render(
      <SidebarSection icon={<Inbox />} title="Работа дня" action={<Button>Другая</Button>}>
        <p>Картина</p>
      </SidebarSection>,
    );
    const block = screen.getByRole("region", { name: "Работа дня" });
    expect(within(block).getByRole("button", { name: "Другая" })).toBeVisible();
    expect(within(block).getByText("Картина")).toBeVisible();
  });
});

describe("ImageLink", () => {
  it("открывает оригинал картинки в новой вкладке и подписан её alt", () => {
    render(
      <ImageLink href="/api/images/1/content">
        <img src="/api/images/1/content" alt="Кадр" />
      </ImageLink>,
    );

    const link = screen.getByRole("link", { name: "Кадр" });
    expect(link).toHaveAttribute("href", "/api/images/1/content");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(link).toHaveAttribute("title", "Открыть во весь размер");
  });
});
