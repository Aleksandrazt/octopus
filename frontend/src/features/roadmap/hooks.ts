import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import {
  roadmapApi,
  type Collection,
  type ItemChanges,
  type NewItem,
  type PartChanges,
  type SectionChanges,
} from "./api";

const ROADMAP_KEY = ["roadmap"] as const;

export function useRoadmap() {
  return useQuery({
    queryKey: ROADMAP_KEY,
    queryFn: ({ signal }) => roadmapApi.read(signal),
    refetchOnWindowFocus: true,
  });
}

function notifyError(error: Error) {
  toast.error(error.message);
}

/** Правка меняет счётчики разделов и частей, поэтому после неё планы перечитываются целиком */
function useRoadmapMutation<T, R>(run: (input: T) => Promise<R>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ROADMAP_KEY }),
    onError: notifyError,
  });
}

interface Change<T> {
  readonly id: string;
  readonly changes: T;
}

function useCreate<T extends object>(collection: Collection) {
  return useRoadmapMutation((body: T) => roadmapApi.create(collection, body));
}

function useUpdate<T extends object>(collection: Collection) {
  return useRoadmapMutation(({ id, changes }: Change<T>) =>
    roadmapApi.update(collection, id, changes),
  );
}

function useRemove(collection: Collection) {
  return useRoadmapMutation((id: string) => roadmapApi.remove(collection, id));
}

export const useCreatePart = () => useCreate<{ title: string }>("parts");
export const useUpdatePart = () => useUpdate<PartChanges>("parts");
export const useRemovePart = () => useRemove("parts");
export const useCreateSection = () => useCreate<{ part_id: string; title: string }>("sections");
export const useUpdateSection = () => useUpdate<SectionChanges>("sections");
export const useRemoveSection = () => useRemove("sections");
export const useCreateItem = () => useCreate<NewItem>("items");
export const useUpdateItem = () => useUpdate<ItemChanges>("items");
export const useRemoveItem = () => useRemove("items");

export function useImportDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => roadmapApi.importDocument(),
    onSuccess: async (result) => {
      if (result.imported) {
        toast.success(`Перенесено пунктов: ${result.items}`);
      } else {
        toast.info("Планы уже есть в базе, перенос не нужен");
      }
      await queryClient.invalidateQueries({ queryKey: ROADMAP_KEY });
    },
    onError: notifyError,
  });
}

export function useExportMarkdown() {
  return useMutation({ mutationFn: () => roadmapApi.exportMarkdown(), onError: notifyError });
}
