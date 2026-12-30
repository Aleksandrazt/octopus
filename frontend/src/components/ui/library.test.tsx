import { fireEvent, render, screen, within } from "@testing-library/react";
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
  FilterBar,
  FilterGroup,
  FilterMenu,
  HeaderTabs,
  ImageLink,
  Lightbox,
  PageTitle,
  SearchInput,
  SectionHeader,
  Segmented,
  SideFilters,
  SidebarSection,
  TagMenu,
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

  it("при открытии отдаёт фокус содержимому, чтобы его можно было прокрутить с клавиатуры", async () => {
    const user = userEvent.setup();
    render(<DialogWithDisclosure />);
    expect(screen.getByRole("button", { name: "Закрыть" })).not.toHaveFocus();
    expect(document.activeElement).toContainElement(screen.getByRole("button", { name: "Обзор…" }));
    await user.tab();
    expect(screen.getByRole("button", { name: "Обзор…" })).toHaveFocus();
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

describe("SideFilters", () => {
  it("после выбора сворачивается к списку и называет выбранное", async () => {
    const user = userEvent.setup();
    const filters = (choice: string, chosen?: string) => (
      <SideFilters label="Папки и теги" sideFrom="md" choice={choice} chosen={chosen}>
        <p>Входящие</p>
      </SideFilters>
    );
    const { rerender } = render(filters("all"));
    await user.click(screen.getByRole("button", { name: "Папки и теги" }));
    rerender(filters("inbox", "Входящие"));

    const toggle = screen.getByRole("button", { name: /Папки и теги\s*Входящие/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("на узком экране прячет отбор под кнопку и раскрывает его", async () => {
    const user = userEvent.setup();
    render(
      <SideFilters label="Папки и теги" sideFrom="md" choice="all">
        <p>Входящие</p>
      </SideFilters>,
    );
    const toggle = screen.getByRole("button", { name: "Папки и теги" });
    const content = screen.getByText("Входящие").parentElement;
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveClass("md:hidden");
    // В широком окне колонка видна и без нажатия
    expect(content).toHaveClass("hidden", "md:block");

    await user.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(content).not.toHaveClass("hidden");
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
  const slides = ["Первый", "Второй", "Третий"].map((alt, index) => ({
    id: String(index),
    src: `/api/images/${index}/content`,
    alt,
    caption: `Подпись: ${alt}`,
  }));

  function renderGallery(index: number) {
    return render(
      <ImageLink href={slides[index]?.src ?? ""} slides={slides} index={index}>
        <img src={slides[index]?.src} alt="Кадр" />
      </ImageLink>,
    );
  }

  it("остаётся ссылкой на оригинал: Ctrl+клик откроет его в новой вкладке", () => {
    renderGallery(0);

    const link = screen.getByRole("link", { name: "Кадр" });
    expect(link).toHaveAttribute("href", "/api/images/0/content");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noreferrer");
    expect(link).toHaveAttribute("title", "Открыть во весь размер");
  });

  it("открывает просмотрщик поверх страницы и листает картинки по кругу", async () => {
    const user = userEvent.setup();
    renderGallery(2);

    await user.click(screen.getByRole("link", { name: "Кадр" }));
    const viewer = screen.getByRole("dialog", { name: "3 / 3" });
    expect(within(viewer).getByRole("img", { name: "Третий" })).toBeInTheDocument();
    expect(within(viewer).getByText("Подпись: Третий")).toBeInTheDocument();
    expect(
      within(viewer).getByRole("link", { name: "Открыть оригинал в новой вкладке" }),
    ).toHaveAttribute("href", "/api/images/2/content");

    await user.click(within(viewer).getByRole("button", { name: "Следующая картинка" }));
    expect(within(viewer).getByRole("img", { name: "Первый" })).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(within(viewer).getByRole("img", { name: "Третий" })).toBeInTheDocument();
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("dialog", { name: "2 / 3" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("показывает одну картинку без стрелок, если галерея не передана", async () => {
    const user = userEvent.setup();
    render(
      <ImageLink href="/api/images/9/content">
        <img src="/api/images/9/content" alt="Кадр" />
      </ImageLink>,
    );

    await user.click(screen.getByRole("link", { name: "Кадр" }));
    const viewer = screen.getByRole("dialog", { name: "Картинка" });
    expect(within(viewer).getByRole("img", { name: "Картинка" })).toHaveAttribute(
      "src",
      "/api/images/9/content",
    );
    expect(within(viewer).queryByRole("button", { name: "Следующая картинка" })).toBeNull();
    await user.click(within(viewer).getByRole("button", { name: "Закрыть" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("TagMenu", () => {
  const tags = Array.from({ length: 15 }, (_, index) => ({ name: `тег${index + 1}` }));

  function Controlled({ known = tags }: { readonly known?: typeof tags }) {
    const [selected, setSelected] = useState<string>();
    return (
      <TagMenu
        tags={known}
        selected={selected}
        renderTag={({ name }, current) => (
          <button type="button" aria-pressed={current} onClick={() => setSelected(name)}>
            #{name}
          </button>
        )}
      />
    );
  }

  it("ищет тег в меню, а после выбора закрывается и показывает тег на кнопке", async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    expect(screen.queryByRole("list", { name: "Все теги" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Теги" }));
    const list = screen.getByRole("list", { name: "Все теги" });
    expect(within(list).getAllByRole("button")).toHaveLength(15);
    const search = screen.getByRole("textbox", { name: "Найти тег" });
    expect(search).toHaveFocus();
    await user.type(search, "нет такого");
    expect(screen.getByText("Такого тега нет")).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "ТЕГ15");
    expect(within(list).getAllByRole("button")).toHaveLength(1);

    await user.click(within(list).getByRole("button", { name: "#тег15" }));
    expect(screen.queryByRole("list", { name: "Все теги" })).toBeNull();
    expect(screen.getByRole("button", { name: "Теги: #тег15" })).toHaveFocus();
  });

  it("объясняет, что тегов ещё нет", async () => {
    const user = userEvent.setup();
    render(<Controlled known={[]} />);
    await user.click(screen.getByRole("button", { name: "Теги" }));
    expect(screen.getByText("Тегов пока нет")).toBeInTheDocument();
  });
});

describe("FilterBar", () => {
  function Controlled() {
    const [chosen, setChosen] = useState<ReadonlyArray<string>>([]);
    return (
      <FilterBar lead={<p>Поиск</p>} active={chosen.length > 0} onReset={() => setChosen([])}>
        <FilterMenu label="Приоритет" chosen={chosen.join(", ")}>
          <FilterGroup label="Приоритет">
            {["Высокий", "Низкий"].map((name) => (
              <button key={name} type="button" onClick={() => setChosen([...chosen, name])}>
                {name}
              </button>
            ))}
          </FilterGroup>
        </FilterMenu>
      </FilterBar>
    );
  }

  it("даёт выбрать несколько вариантов подряд и сбрасывает их, не теряя фокус", async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    const reset = screen.getByLabelText("Очистить отбор");
    // Место под кнопку занято и без отбора, поэтому она скрыта, а не убрана
    expect(reset).not.toBeVisible();

    await user.click(screen.getByRole("button", { name: "Приоритет" }));
    await user.click(screen.getByRole("button", { name: "Высокий" }));
    await user.click(screen.getByRole("button", { name: "Низкий" }));
    await user.keyboard("{Escape}");
    expect(screen.getByRole("button", { name: "Приоритет: Высокий, Низкий" })).toHaveFocus();
    expect(reset).toBeVisible();

    await user.click(reset);
    expect(screen.getByRole("button", { name: "Приоритет" })).toBeInTheDocument();
    expect(reset).not.toBeVisible();
    expect(document.body).not.toHaveFocus();
  });
});

describe("Segmented", () => {
  function Controlled() {
    const [value, setValue] = useState("b");
    return (
      <Segmented
        label="Вариант"
        value={value}
        options={[
          { value: "a", label: "Первый" },
          { value: "b", label: "Второй" },
          { value: "c", label: "Третий" },
        ]}
        onChange={setValue}
      />
    );
  }

  it("пускает Tab только на выбранный вариант, а стрелки выбирают соседний по кругу", async () => {
    const user = userEvent.setup();
    render(<Controlled />);

    await user.tab();
    expect(screen.getByRole("radio", { name: "Второй" })).toHaveFocus();

    await user.keyboard("{ArrowRight}");
    const third = screen.getByRole("radio", { name: "Третий" });
    expect(third).toHaveFocus();
    expect(third).toHaveAttribute("aria-checked", "true");

    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("radio", { name: "Первый" })).toHaveAttribute("aria-checked", "true");
    await user.keyboard("{ArrowLeft}");
    expect(third).toHaveAttribute("aria-checked", "true");

    await user.tab();
    expect(document.body).toHaveFocus();
  });
});

describe("Lightbox: видео", () => {
  it("не листает слайды, когда протяжка начинается на проигрывателе", () => {
    const onIndexChange = vi.fn();
    render(
      <Lightbox
        slides={[
          { id: "v", src: "/v.mp4", alt: "Видео", content: <video aria-label="Видео" /> },
          { id: "p", src: "/p.jpg", alt: "Фото" },
        ]}
        index={0}
        onIndexChange={onIndexChange}
        onClose={() => {}}
      />,
    );
    const player = screen.getByLabelText("Видео");
    fireEvent.pointerDown(player, { clientX: 300 });
    fireEvent.pointerUp(player, { clientX: 100 });
    expect(onIndexChange).not.toHaveBeenCalled();

    const stage = player.parentElement as HTMLElement;
    fireEvent.pointerDown(stage, { clientX: 300 });
    fireEvent.pointerUp(stage, { clientX: 100 });
    expect(onIndexChange).toHaveBeenCalledWith(1);
  });
});

describe("Lightbox: протяжка мышью", () => {
  it("листает и не закрывает окно кликом, который мышь шлёт после протяжки", () => {
    const onIndexChange = vi.fn();
    const onClose = vi.fn();
    render(
      <Lightbox
        slides={[
          { id: "a", src: "/a.jpg", alt: "Первое" },
          { id: "b", src: "/b.jpg", alt: "Второе" },
        ]}
        index={0}
        onIndexChange={onIndexChange}
        onClose={onClose}
      />,
    );
    const stage = screen.getByRole("img", { name: "Первое" }).parentElement as HTMLElement;

    fireEvent.pointerDown(stage, { clientX: 300 });
    fireEvent.pointerUp(stage, { clientX: 100 });
    fireEvent.click(stage);
    expect(onIndexChange).toHaveBeenCalledWith(1);
    expect(onClose).not.toHaveBeenCalled();

    // Обычный клик по фону после этого по-прежнему закрывает окно
    fireEvent.pointerDown(stage, { clientX: 300 });
    fireEvent.pointerUp(stage, { clientX: 302 });
    fireEvent.click(stage);
    expect(onClose).toHaveBeenCalledOnce();
  });
});
