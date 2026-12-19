import { ArrowLeft, CalendarPlus, Clock, Pencil, Trash2, Users } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { ServiceGate } from "@/api/ServiceGate";
import { Button, CardSection, Confirm, IconButton, Input } from "@/components/ui";
import { today } from "@/lib/dates";

import type { Recipe } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useDeleteRecipe, usePlanRecipe, useRecipe } from "./hooks";
import { RecipeDialog } from "./RecipeForm";

/** Рецепт: продукты, шаги и кнопка «В план дня» */
export function RecipePage() {
  const { recipeId = "" } = useParams();
  const { data: recipe, isPending, error } = useRecipe(recipeId);

  return (
    <CareLayout>
      <Link
        to="/care/recipes"
        className="flex items-center gap-1 self-start text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" />К рецептам
      </Link>
      <LoadState isPending={isPending} error={error} what="рецепт" />
      {recipe ? <RecipeView recipe={recipe} /> : null}
    </CareLayout>
  );
}

function RecipeView({ recipe }: { readonly recipe: Recipe }) {
  const [editing, setEditing] = useState(false);
  const remove = useDeleteRecipe();
  const navigate = useNavigate();

  return (
    <article aria-label={recipe.title} className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start gap-2">
        <div className="flex-1">
          <h2 className="text-2xl font-semibold">{recipe.title}</h2>
          <p className="mt-1 flex flex-wrap gap-3 text-sm text-muted">
            {recipe.cookMinutes ? (
              <span className="flex items-center gap-1">
                <Clock className="size-4" />
                {recipe.cookMinutes} мин
              </span>
            ) : null}
            {recipe.servings ? (
              <span className="flex items-center gap-1">
                <Users className="size-4" />
                порций: {recipe.servings}
              </span>
            ) : null}
          </p>
        </div>
        <IconButton label="Изменить рецепт" onClick={() => setEditing(true)}>
          <Pencil className="size-4" />
        </IconButton>
        <Confirm
          trigger={
            <IconButton label="Удалить рецепт">
              <Trash2 className="size-4" />
            </IconButton>
          }
          title="Удалить рецепт?"
          subject={recipe.title}
          description="Удалится вместе с продуктами и шагами."
          confirmLabel="Удалить"
          onConfirm={() =>
            remove.mutate(recipe.id, { onSuccess: () => void navigate("/care/recipes") })
          }
        />
      </header>
      {recipe.description ? <p className="text-muted">{recipe.description}</p> : null}
      <ServiceGate service="planner">
        <PlanRecipe recipe={recipe} />
      </ServiceGate>
      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <CardSection title="Продукты">
          {recipe.ingredients.length ? (
            <ul aria-label="Продукты" className="flex flex-col gap-1.5">
              {recipe.ingredients.map((item, index) => (
                <li
                  key={index}
                  className="flex justify-between gap-3 border-b border-line/50 pb-1.5 last:border-0"
                >
                  <span>{item.name}</span>
                  <span className="text-muted">{item.amount}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">Продукты не указаны.</p>
          )}
        </CardSection>
        <CardSection title="Как готовить">
          {recipe.steps.length ? (
            <ol aria-label="Шаги" className="flex flex-col gap-3">
              {recipe.steps.map((step, index) => (
                <li key={index} className="flex gap-3">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-section-care-deep/15 text-sm font-semibold text-section-care">
                    {index + 1}
                  </span>
                  <span className="whitespace-pre-line">{step}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">Шаги не записаны.</p>
          )}
        </CardSection>
      </div>
      {editing ? <RecipeDialog recipe={recipe} onClose={() => setEditing(false)} /> : null}
    </article>
  );
}

/** Поставить рецепт делом «Приготовить …» в план выбранного дня */
function PlanRecipe({ recipe }: { readonly recipe: Recipe }) {
  const [day, setDay] = useState(today);
  const plan = usePlanRecipe();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Input
        type="date"
        aria-label="День плана"
        value={day}
        onChange={(event) => setDay(event.target.value)}
        className="w-40"
      />
      <Button
        variant="primary"
        disabled={!day || plan.isPending}
        onClick={() => plan.mutate({ recipe, day })}
      >
        <CalendarPlus className="size-4" />В план дня
      </Button>
      {plan.isSuccess ? (
        <Link to={`/planner/${plan.variables.day}`} className="text-sm text-muted underline">
          Открыть план
        </Link>
      ) : null}
    </div>
  );
}
