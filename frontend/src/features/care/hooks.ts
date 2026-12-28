import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";

import { useSectionMutation } from "@/api/mutations";
import { planInbox, planKeys } from "@/api/planner";
import { useCursorList } from "@/api/useCursorList";
import { errorText } from "@/lib/errors";

import {
  careApi,
  type CarePeriod,
  type IntakeMark,
  type MedicineDraft,
  type PrescriptionDraft,
  type ProductDraft,
  type Recipe,
  type RecipeDraft,
  type StepDraft,
} from "./api";

const careKeys = {
  all: ["care"] as const,
  schedule: () => [...careKeys.all, "schedule"] as const,
  day: (day: string) => [...careKeys.all, "day", day] as const,
  products: () => [...careKeys.all, "products"] as const,
  medicines: () => [...careKeys.all, "medicines"] as const,
  recipes: (search: string) => [...careKeys.all, "recipes", search] as const,
  recipe: (id: string) => [...careKeys.all, "recipe", id] as const,
  prescriptions: (search: string) => [...careKeys.all, "prescriptions", search] as const,
  prescription: (id: string) => [...careKeys.all, "prescription", id] as const,
};

export function useSchedule() {
  return useQuery({
    queryKey: careKeys.schedule(),
    queryFn: ({ signal }) => careApi.schedule(signal),
  });
}

export function useCareDay(day: string) {
  return useQuery({
    queryKey: careKeys.day(day),
    queryFn: ({ signal }) => careApi.day(day, signal),
  });
}

export function useProducts() {
  return useQuery({
    queryKey: careKeys.products(),
    queryFn: ({ signal }) => careApi.products.list({}, signal),
  });
}

export function useMedicines() {
  return useQuery({
    queryKey: careKeys.medicines(),
    queryFn: ({ signal }) => careApi.medicines.list({}, signal),
  });
}

export function useRecipes(search: string) {
  return useQuery({
    queryKey: careKeys.recipes(search),
    queryFn: ({ signal }) => careApi.recipes.list({ search: search || undefined }, signal),
  });
}

export function useRecipe(id: string) {
  return useQuery({
    queryKey: careKeys.recipe(id),
    queryFn: ({ signal }) => careApi.recipes.get(id, signal),
  });
}

export function usePrescriptions(search: string) {
  return useCursorList(careKeys.prescriptions(search), (cursor, signal) =>
    careApi.prescriptions.list(search, cursor, signal),
  );
}

export function usePrescription(id: string) {
  return useQuery({
    queryKey: careKeys.prescription(id),
    queryFn: ({ signal }) => careApi.prescriptions.get(id, signal),
  });
}

/** Правка раздела: после успеха перечитать его данные, ошибку показать уведомлением */
function useCareMutation<T, R>(mutationFn: (variables: T) => Promise<R>) {
  return useSectionMutation(mutationFn, { invalidate: careKeys.all });
}

interface SlotSteps {
  readonly weekday: number;
  readonly period: CarePeriod;
  readonly steps: ReadonlyArray<StepDraft>;
}

export function useReplaceSteps() {
  return useCareMutation(({ weekday, period, steps }: SlotSteps) =>
    careApi.replaceSteps(weekday, period, steps),
  );
}

export function useMarkIntake() {
  return useCareMutation((mark: IntakeMark) => careApi.mark(mark));
}

interface Saving<D> {
  readonly id?: string;
  readonly draft: D;
}

interface Editable<D> {
  create(draft: D): Promise<string>;
  update(id: string, draft: D): Promise<void>;
}

/** Сохранить запись: с id — изменить, без него — создать; вернуть её id */
function saveTo<D>(collection: Editable<D>) {
  return async ({ id, draft }: Saving<D>): Promise<string> => {
    if (!id) {
      return collection.create(draft);
    }
    await collection.update(id, draft);
    return id;
  };
}

export function useSaveProduct() {
  return useCareMutation(saveTo<ProductDraft>(careApi.products));
}

export function useDeleteProduct() {
  return useCareMutation((id: string) => careApi.products.remove(id));
}

export function useSaveMedicine() {
  return useCareMutation(saveTo<MedicineDraft>(careApi.medicines));
}

export function useDeleteMedicine() {
  return useCareMutation((id: string) => careApi.medicines.remove(id));
}

export function useSaveRecipe() {
  return useCareMutation(saveTo<RecipeDraft>(careApi.recipes));
}

export function useDeleteRecipe() {
  // Страница удалённого рецепта ещё открыта до перехода: перечитываем только списки
  return useSectionMutation((id: string) => careApi.recipes.remove(id), {
    invalidate: [...careKeys.all, "recipes"],
  });
}

/**
 * Загрузить фотографии по порядку. Отклонённый файл не прерывает остальные: назначение уже
 * сохранено, и повторное сохранение создало бы его второй раз
 */
async function uploadPhotos(id: string, files: ReadonlyArray<File>): Promise<void> {
  for (const file of files) {
    try {
      await careApi.prescriptions.addImage(id, file);
    } catch (error) {
      toast.error(`${file.name}: ${errorText(error, "фото не загрузилось")}`);
    }
  }
}

interface PrescriptionSaving extends Saving<PrescriptionDraft> {
  readonly files: ReadonlyArray<File>;
}

/** Сохранить назначение и загрузить выбранные фотографии */
export function useSavePrescription() {
  const save = saveTo<PrescriptionDraft>(careApi.prescriptions);
  return useCareMutation(async ({ files, ...saving }: PrescriptionSaving) => {
    const id = await save(saving);
    await uploadPhotos(id, files);
    return id;
  });
}

export function useDeletePrescription() {
  // Страница удалённого назначения ещё открыта до перехода: перечитываем только списки
  return useSectionMutation((id: string) => careApi.prescriptions.remove(id), {
    invalidate: [...careKeys.all, "prescriptions"],
  });
}

export function useAddPrescriptionPhotos(id: string) {
  return useCareMutation((files: ReadonlyArray<File>) => uploadPhotos(id, files));
}

export function useDeletePrescriptionPhoto() {
  return useCareMutation((imageId: string) => careApi.prescriptions.removeImage(imageId));
}

/** Длина названия дела в плане дня: длиннее планировщик не примет */
export const PLAN_TITLE_LENGTH = 200;
const ELLIPSIS = "…";

/** Название дела в плане дня для рецепта, как у подсказки планировщика, не длиннее поля дела */
export function recipePlanTitle(recipe: Pick<Recipe, "title">): string {
  const title = `Приготовить «${recipe.title}»`;
  return title.length <= PLAN_TITLE_LENGTH
    ? title
    : title.slice(0, PLAN_TITLE_LENGTH - ELLIPSIS.length).trimEnd() + ELLIPSIS;
}

/** Поставить рецепт делом в план выбранного дня */
export function usePlanRecipe() {
  return useSectionMutation(
    ({ recipe, day }: { recipe: Recipe; day: string }) =>
      planInbox.add({
        day,
        title: recipePlanTitle(recipe),
        notes: null,
        source: "recipe",
        sourceRef: recipe.id,
      }),
    { invalidate: ({ day }) => planKeys.day(day), success: "Рецепт добавлен в план дня" },
  );
}
