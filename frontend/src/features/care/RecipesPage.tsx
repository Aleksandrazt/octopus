import { ChefHat, Clock, Plus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";

import { ActionButton, EmptyState, SearchInput } from "@/components/ui";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

import type { Recipe } from "./api";
import { CareLayout, LoadState } from "./CareLayout";
import { useRecipes } from "./hooks";
import { plural } from "./options";
import { RecipeDialog } from "./RecipeForm";

const SEARCH_DELAY_MS = 300;
const PRODUCTS_WORDS = ["продукт", "продукта", "продуктов"] as const;

/** Рецепты: поиск по названию и продуктам, новый рецепт */
export function RecipesPage() {
  const [search, setSearch] = useState("");
  const query = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);
  const { data: recipes, isPending, error } = useRecipes(query);
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const add = (
    <ActionButton
      variant="primary"
      icon={Plus}
      label="Новый рецепт"
      onClick={() => setCreating(true)}
    />
  );

  return (
    <CareLayout actions={add}>
      <SearchInput
        aria-label="Найти рецепт"
        placeholder="Название или продукт"
        value={search}
        onValueChange={setSearch}
        clearable
      />
      <LoadState isPending={isPending} error={error} what="рецепты" />
      {recipes?.length === 0 ? (
        <EmptyState icon={ChefHat} action={query ? undefined : add}>
          {query
            ? "Ничего не нашлось."
            : "Здесь будут рецепты: продукты, шаги и кнопка «В план дня»."}
        </EmptyState>
      ) : null}
      {recipes?.length ? (
        <ul aria-label="Рецепты" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {recipes.map((recipe) => (
            <RecipeCard key={recipe.id} recipe={recipe} />
          ))}
        </ul>
      ) : null}
      {creating ? (
        <RecipeDialog
          recipe={null}
          onClose={() => setCreating(false)}
          onSaved={(id) => void navigate(`/care/recipes/${id}`)}
        />
      ) : null}
    </CareLayout>
  );
}

function RecipeCard({ recipe }: { readonly recipe: Recipe }) {
  const count = recipe.ingredients.length;
  return (
    <li>
      <Link
        to={`/care/recipes/${recipe.id}`}
        className="flex h-full flex-col gap-1 rounded-xl border border-line bg-panel p-4 transition hover:border-section-care/50"
      >
        <span className="font-semibold">{recipe.title}</span>
        <span className="flex items-center gap-2 text-sm text-muted">
          {recipe.cookMinutes ? (
            <span className="flex items-center gap-1">
              <Clock className="size-3.5" />
              {recipe.cookMinutes} мин
            </span>
          ) : null}
          {count ? `${count} ${plural(count, PRODUCTS_WORDS)}` : null}
        </span>
        {recipe.description ? (
          <span className="line-clamp-2 text-sm text-faint">{recipe.description}</span>
        ) : null}
      </Link>
    </li>
  );
}
