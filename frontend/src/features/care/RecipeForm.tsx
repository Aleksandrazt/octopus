import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { useFieldArray, useForm } from "react-hook-form";
import { z } from "zod";

import { Button, Dialog, Field, IconButton, Input, REQUIRED, Textarea } from "@/components/ui";

import type { Recipe, RecipeDraft } from "./api";
import { useSaveRecipe } from "./hooks";

/** Ограничения совпадают с CreateRecipe в services/care/schema/recipe.py */
const optionalCount = (max: number) =>
  z
    .string()
    .trim()
    .refine((value) => !value || (/^\d+$/.test(value) && Number(value) >= 1), "Целое число")
    .refine((value) => !value || Number(value) <= max, `Не больше ${max}`);

const recipeSchema = z.object({
  title: z.string().trim().min(1, REQUIRED).max(200, "Слишком длинное название"),
  description: z.string(),
  servings: optionalCount(100),
  cookMinutes: optionalCount(10_000),
  ingredients: z.array(
    z.object({ name: z.string().trim().max(200), amount: z.string().trim().max(100) }),
  ),
  steps: z.array(z.object({ text: z.string().trim().max(2000, "Слишком длинный шаг") })),
});

type RecipeValues = z.infer<typeof recipeSchema>;

function initialValues(recipe: Recipe | null): RecipeValues {
  const ingredients = recipe?.ingredients.length
    ? recipe.ingredients.map(({ name, amount }) => ({ name, amount }))
    : [{ name: "", amount: "" }];
  const steps = recipe?.steps.length ? recipe.steps.map((text) => ({ text })) : [{ text: "" }];
  return {
    title: recipe?.title ?? "",
    description: recipe?.description ?? "",
    servings: recipe?.servings ? String(recipe.servings) : "",
    cookMinutes: recipe?.cookMinutes ? String(recipe.cookMinutes) : "",
    ingredients,
    steps,
  };
}

/** Пустые строки продуктов и шагов не сохраняются */
function toDraft(values: RecipeValues): RecipeDraft {
  return {
    title: values.title,
    description: values.description.trim() || null,
    servings: values.servings ? Number(values.servings) : null,
    cookMinutes: values.cookMinutes ? Number(values.cookMinutes) : null,
    ingredients: values.ingredients.filter(({ name }) => name),
    steps: values.steps.map(({ text }) => text).filter(Boolean),
  };
}

interface RecipeDialogProps {
  readonly recipe: Recipe | null;
  readonly onClose: () => void;
  readonly onSaved?: (id: string) => void;
}

/** Создание и правка рецепта: продукты с количеством и шаги по порядку */
export function RecipeDialog({ recipe, onClose, onSaved }: RecipeDialogProps) {
  const save = useSaveRecipe();
  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RecipeValues>({
    resolver: zodResolver(recipeSchema),
    defaultValues: initialValues(recipe),
  });
  const ingredients = useFieldArray({ control, name: "ingredients" });
  const steps = useFieldArray({ control, name: "steps" });

  const submit = handleSubmit(async (values) => {
    try {
      const id = await save.mutateAsync({ id: recipe?.id, draft: toDraft(values) });
      onClose();
      onSaved?.(id);
    } catch {
      // Уведомление об ошибке уже показала мутация
    }
  });

  return (
    <Dialog
      open
      size="wide"
      onOpenChange={(open) => !open && onClose()}
      title={recipe ? recipe.title : "Новый рецепт"}
    >
      <form className="flex flex-col gap-4" onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Название" required error={errors.title?.message}>
          {(control) => (
            <Input {...control} {...register("title")} placeholder="Сырники" autoFocus />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Порций" error={errors.servings?.message}>
            {(control) => <Input {...control} inputMode="numeric" {...register("servings")} />}
          </Field>
          <Field label="Готовить, минут" error={errors.cookMinutes?.message}>
            {(control) => <Input {...control} inputMode="numeric" {...register("cookMinutes")} />}
          </Field>
        </div>
        <Field label="Описание">
          {(control) => <Textarea {...control} {...register("description")} rows={2} />}
        </Field>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Продукты</legend>
          <ul className="flex flex-col gap-2">
            {ingredients.fields.map((field, index) => (
              <li key={field.id} className="flex items-center gap-2">
                <Input
                  aria-label={`Продукт ${index + 1}`}
                  placeholder="Творог"
                  {...register(`ingredients.${index}.name`)}
                  className="flex-1"
                />
                <Input
                  aria-label={`Количество ${index + 1}`}
                  placeholder="400 г"
                  {...register(`ingredients.${index}.amount`)}
                  className="w-32"
                />
                <IconButton
                  label={`Убрать продукт ${index + 1}`}
                  onClick={() => ingredients.remove(index)}
                >
                  <X className="size-4" />
                </IconButton>
              </li>
            ))}
          </ul>
          <Button
            className="self-start"
            onClick={() => ingredients.append({ name: "", amount: "" })}
          >
            <Plus className="size-4" />
            Продукт
          </Button>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Как готовить</legend>
          <ol className="flex flex-col gap-2">
            {steps.fields.map((field, index) => (
              <li key={field.id} className="flex items-start gap-2">
                <span className="w-5 pt-1.5 text-right text-sm text-faint">{index + 1}.</span>
                <Textarea
                  aria-label={`Шаг ${index + 1}`}
                  rows={2}
                  {...register(`steps.${index}.text`)}
                  className="flex-1"
                />
                <IconButton label={`Убрать шаг ${index + 1}`} onClick={() => steps.remove(index)}>
                  <X className="size-4" />
                </IconButton>
              </li>
            ))}
          </ol>
          <Button className="self-start" onClick={() => steps.append({ text: "" })}>
            <Plus className="size-4" />
            Шаг
          </Button>
        </fieldset>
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
