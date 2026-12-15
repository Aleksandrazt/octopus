import { zodResolver } from "@hookform/resolvers/zod";
import { useId } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Field, Input, REQUIRED, Select, Textarea } from "@/components/ui/Field";
import { cn } from "@/lib/cn";
import { errorText } from "@/lib/errors";

import { changedFields, WISH_PRIORITIES, WISH_STATUSES, type Wish, type WishDraft } from "./api";
import { useCategories, useCreateWish, useUpdateWish } from "./hooks";
import {
  CURRENCIES,
  DEFAULT_CURRENCY,
  PRIORITY_ORDER,
  PRIORITY_VIEWS,
  STATUS_LABELS,
} from "./options";

/** Ограничения совпадают с CreateWish в services/wishlist/schema/item.py */
const TITLE_MAX = 200;
const CATEGORY_MAX = 100;
const PRICE_PATTERN = /^\d{1,10}([.,]\d{1,2})?$/;
const URL_PROTOCOL = /^https?$/;

const formSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(TITLE_MAX, "Слишком длинное название"),
  url: z
    .string()
    .trim()
    .pipe(
      z.union([
        z.literal(""),
        z.url({ protocol: URL_PROTOCOL, error: "Ссылка должна начинаться с http:// или https://" }),
      ]),
    ),
  // Пробелы между разрядами («12 990») убираем до проверки
  price: z
    .string()
    .transform((value) => value.replace(/\s/g, ""))
    .pipe(
      z
        .string()
        .regex(PRICE_PATTERN, "Число с двумя знаками после запятой, например 1499,90")
        .or(z.literal("")),
    ),
  currency: z.string(),
  category: z.string().trim().max(CATEGORY_MAX, "Слишком длинная категория"),
  priority: z.enum(WISH_PRIORITIES),
  status: z.enum(WISH_STATUSES),
  description: z.string(),
  targetDate: z.string(),
});

type FormValues = z.infer<typeof formSchema>;

const EMPTY_FORM: FormValues = {
  title: "",
  url: "",
  price: "",
  currency: DEFAULT_CURRENCY,
  category: "",
  priority: "medium",
  status: "planned",
  description: "",
  targetDate: "",
};

function toFormValues(wish: Wish): FormValues {
  return {
    title: wish.title,
    url: wish.url ?? "",
    price: wish.price ?? "",
    currency: wish.currency ?? DEFAULT_CURRENCY,
    category: wish.category ?? "",
    priority: wish.priority,
    status: wish.status,
    description: wish.description ?? "",
    targetDate: wish.targetDate ?? "",
  };
}

/** Пустые поля уходят как null; валюта нужна только вместе с ценой */
function toDraft(values: FormValues): WishDraft {
  const price = values.price ? values.price.replace(",", ".") : null;
  return {
    title: values.title,
    url: values.url || null,
    price,
    currency: price ? values.currency : null,
    category: values.category || null,
    priority: values.priority,
    status: values.status,
    description: values.description.trim() || null,
    targetDate: values.targetDate || null,
  };
}

/** Валюта позиции, заведённой через API, может быть вне списка: её тоже предлагаем */
function currencyOptions(current: string): string[] {
  return [...new Set<string>([...CURRENCIES, current])];
}

interface WishFormDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

export function CreateWishDialog({ open, onOpenChange }: WishFormDialogProps) {
  const create = useCreateWish();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Новая покупка">
      <WishForm
        initial={EMPTY_FORM}
        submitLabel="Добавить"
        onCancel={() => onOpenChange(false)}
        onSubmit={async (draft) => {
          await create.mutateAsync(draft);
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

export function EditWishDialog({
  wish,
  open,
  onOpenChange,
}: WishFormDialogProps & { readonly wish: Wish }) {
  const update = useUpdateWish(wish.id);
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Покупка" description={wish.title}>
      <WishForm
        initial={toFormValues(wish)}
        submitLabel="Сохранить"
        onCancel={() => onOpenChange(false)}
        onSubmit={async (draft) => {
          await update.mutateAsync(changedFields(toDraft(toFormValues(wish)), draft));
          toast.success("Покупка сохранена");
          onOpenChange(false);
        }}
      />
    </Dialog>
  );
}

interface WishFormProps {
  readonly initial: FormValues;
  readonly submitLabel: string;
  readonly onCancel: () => void;
  readonly onSubmit: (draft: WishDraft) => Promise<void>;
}

function WishForm({ initial, submitLabel, onCancel, onSubmit }: WishFormProps) {
  const categoriesId = useId();
  const categories = useCategories().data ?? [];
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ resolver: zodResolver(formSchema), defaultValues: initial });

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(toDraft(values));
    } catch (error) {
      toast.error(errorText(error, "Не удалось сохранить покупку"));
    }
  });

  return (
    <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
      <Field label="Название" required error={errors.title?.message}>
        {(control) => (
          <Input {...control} {...register("title")} placeholder="Беговые кроссовки" autoFocus />
        )}
      </Field>
      <Field label="Ссылка" error={errors.url?.message}>
        {(control) => (
          <Input {...control} {...register("url")} type="url" placeholder="https://…" />
        )}
      </Field>
      <div className="grid grid-cols-[1fr_7rem] gap-3">
        <Field label="Цена" error={errors.price?.message}>
          {(control) => (
            <Input {...control} {...register("price")} inputMode="decimal" placeholder="12 990" />
          )}
        </Field>
        <Field label="Валюта">
          {(control) => (
            <Select {...control} {...register("currency")}>
              {currencyOptions(initial.currency).map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Категория" error={errors.category?.message}>
          {(control) => (
            <>
              <Input
                {...control}
                {...register("category")}
                list={categoriesId}
                placeholder="Спорт, дом, техника"
              />
              <datalist id={categoriesId}>
                {categories.map(({ name }) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <Field label="Статус">
          {(control) => (
            <Select {...control} {...register("status")}>
              {WISH_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Приоритет">
        {(_control, labelId) => (
          <Controller
            control={control}
            name="priority"
            render={({ field }) => (
              <div role="radiogroup" aria-labelledby={labelId} className="flex gap-1">
                {PRIORITY_ORDER.map((priority) => (
                  <button
                    key={priority}
                    type="button"
                    role="radio"
                    aria-checked={field.value === priority}
                    onClick={() => field.onChange(priority)}
                    className={cn(
                      "inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md border border-line text-sm text-muted hover:text-ink",
                      field.value === priority && "border-accent bg-accent/15 text-ink",
                    )}
                  >
                    <span className={cn("size-2 rounded-full", PRIORITY_VIEWS[priority].tone)} />
                    {PRIORITY_VIEWS[priority].label}
                  </button>
                ))}
              </div>
            )}
          />
        )}
      </Field>
      <Field label="Купить к дате">
        {(control) => <Input {...control} {...register("targetDate")} type="date" />}
      </Field>
      <Field label="Заметка">
        {(control) => (
          <Textarea {...control} {...register("description")} placeholder="Размер, цвет, зачем" />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button onClick={onCancel}>Отмена</Button>
        <Button type="submit" variant="primary" disabled={isSubmitting}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
