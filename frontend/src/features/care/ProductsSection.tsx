import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import {
  Badge,
  Button,
  CardSection,
  Confirm,
  Dialog,
  Field,
  IconButton,
  Input,
  REQUIRED,
  Textarea,
} from "@/components/ui";

import type { Product } from "./api";
import { LoadState } from "./CareLayout";
import { useDeleteProduct, useProducts, useSaveProduct } from "./hooks";

/** Ограничения совпадают с CreateProduct в services/care/schema/skin.py */
const productSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(200, "Слишком длинное название"),
  purpose: z.string().trim().max(100, "Слишком длинно"),
  notes: z.string(),
  inUse: z.boolean(),
});

type ProductValues = z.infer<typeof productSchema>;

/** Средства ухода: что для чего и что сейчас в ходу */
export function ProductsSection() {
  const { data: products, isPending, error } = useProducts();
  const [editing, setEditing] = useState<Product | "new" | null>(null);

  return (
    <>
      <CardSection
        title="Средства"
        description="Чем ухаживаю за кожей: назначение и заметки"
        actions={
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" />
            Средство
          </Button>
        }
      >
        <LoadState isPending={isPending} error={error} what="средства" />
        {products?.length === 0 ? <p className="text-sm text-muted">Средств пока нет.</p> : null}
        {products?.length ? (
          <ul aria-label="Средства" className="grid gap-2 sm:grid-cols-2">
            {products.map((product) => (
              <ProductRow key={product.id} product={product} onEdit={setEditing} />
            ))}
          </ul>
        ) : null}
      </CardSection>
      {editing ? (
        <ProductDialog
          product={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function ProductRow({
  product,
  onEdit,
}: {
  readonly product: Product;
  readonly onEdit: (product: Product) => void;
}) {
  const remove = useDeleteProduct();
  return (
    <li
      aria-label={product.title}
      className="flex items-start gap-2 rounded-lg border border-line px-3 py-2"
    >
      <div className="flex-1">
        <p className="font-medium">
          {product.title} {product.inUse ? null : <Badge className="ml-1">не использую</Badge>}
        </p>
        {product.purpose ? <p className="text-sm text-muted">{product.purpose}</p> : null}
        {product.notes ? <p className="text-sm text-faint">{product.notes}</p> : null}
      </div>
      <IconButton size="sm" label={`Изменить «${product.title}»`} onClick={() => onEdit(product)}>
        <Pencil className="size-3.5" />
      </IconButton>
      <Confirm
        trigger={
          <IconButton size="sm" label={`Удалить «${product.title}»`}>
            <Trash2 className="size-3.5" />
          </IconButton>
        }
        title="Удалить средство?"
        subject={product.title}
        description="Пропадёт из списка средств. Расписание ухода не изменится."
        confirmLabel="Удалить"
        onConfirm={() => remove.mutate(product.id)}
      />
    </li>
  );
}

function ProductDialog({
  product,
  onClose,
}: {
  readonly product: Product | null;
  readonly onClose: () => void;
}) {
  const save = useSaveProduct();
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProductValues>({
    resolver: zodResolver(productSchema),
    defaultValues: {
      title: product?.title ?? "",
      purpose: product?.purpose ?? "",
      notes: product?.notes ?? "",
      inUse: product?.inUse ?? true,
    },
  });

  const submit = handleSubmit(async ({ title, purpose, notes, inUse }) => {
    const draft = { title, purpose: purpose || null, notes: notes.trim() || null, inUse };
    try {
      await save.mutateAsync({ id: product?.id, draft });
      onClose();
    } catch {
      // Уведомление об ошибке уже показала мутация
    }
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={product ? "Средство" : "Новое средство"}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Название" required error={errors.title?.message}>
          {(control) => (
            <Input {...control} {...register("title")} placeholder="Bioderma" autoFocus />
          )}
        </Field>
        <Field label="Для чего" error={errors.purpose?.message}>
          {(control) => <Input {...control} {...register("purpose")} placeholder="очищение" />}
        </Field>
        <Field label="Заметки">
          {(control) => <Textarea {...control} {...register("notes")} rows={3} />}
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" {...register("inUse")} />
          Сейчас пользуюсь
        </label>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="primary" disabled={isSubmitting}>
            Сохранить
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
