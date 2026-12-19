import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button, Confirm, Dialog, Field, Input, REQUIRED } from ".";

function NameField({ error, hint }: { readonly error?: string; readonly hint?: string }) {
  return (
    <Field label="Название" required error={error} hint={hint}>
      {(control) => <Input {...control} placeholder="Звёздная ночь" />}
    </Field>
  );
}

describe("Field", () => {
  it("называет поле по подписи, а не по плейсхолдеру", () => {
    render(<NameField />);
    const input = screen.getByRole("textbox", { name: "Название" });
    expect(input).toHaveAttribute("aria-required", "true");
    expect(input).not.toHaveAttribute("aria-invalid", "true");
  });

  it("показывает текст «Обязательное поле» под полем без наведения", () => {
    render(<NameField error={REQUIRED} hint="Как в каталоге музея" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(REQUIRED);
    // Текст ошибки не прячется до наведения: у него нет прозрачности всплывающей подсказки
    expect(alert).not.toHaveClass("opacity-0");
    const input = screen.getByRole("textbox", { name: "Название" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(`${REQUIRED} Как в каталоге музея`);
  });

  it("показывает свою ошибку постоянно, а подсказку оставляет всплывающей", () => {
    render(<NameField error="Слишком длинное название" hint="Как в каталоге музея" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Слишком длинное название");
    expect(screen.getByText("Как в каталоге музея")).toHaveClass("opacity-0");
  });

  it("без ошибки не объявляет тревогу", () => {
    render(<NameField hint="Как в каталоге музея" />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Название" })).toHaveAccessibleDescription(
      "Как в каталоге музея",
    );
  });
});

describe("Dialog", () => {
  it("называет окно по заголовку и без описания не ссылается на пустоту", () => {
    render(
      <Dialog open onOpenChange={() => undefined} title="Новая покупка">
        <p>Форма</p>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "Новая покупка" });
    expect(dialog).not.toHaveAttribute("aria-describedby");
  });

  it("связывает описание с окном", () => {
    render(
      <Dialog open onOpenChange={() => undefined} title="Новая покупка" description="Цена и ссылка">
        <p>Форма</p>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Новая покупка" })).toHaveAccessibleDescription(
      "Цена и ссылка",
    );
  });
});

describe("Confirm", () => {
  it("называет окно вопросом и показывает название записи", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    render(
      <Confirm
        trigger={<Button>Удалить</Button>}
        title="Удалить покупку?"
        subject="Витамин D"
        description="Удалится без возможности восстановления."
        confirmLabel="Удалить навсегда"
        onConfirm={onConfirm}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Удалить" }));

    const dialog = screen.getByRole("alertdialog", { name: "Удалить покупку?" });
    expect(dialog).toHaveAccessibleDescription(
      "«Витамин D» Удалится без возможности восстановления.",
    );
    await user.click(screen.getByRole("button", { name: "Удалить навсегда" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});
