import { useQuery } from "@tanstack/react-query";

import { roadmapApi } from "./api";

/** Документ правят руками, поэтому планы перечитываются раз в 30 секунд и при возврате на вкладку */
const REFRESH_MS = 30_000;

export function useRoadmap() {
  return useQuery({
    queryKey: ["roadmap"],
    queryFn: ({ signal }) => roadmapApi.read(signal),
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}
