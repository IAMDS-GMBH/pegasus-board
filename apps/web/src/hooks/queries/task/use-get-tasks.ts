import { useEffect, useRef } from "react";
import { markBoardCacheChanged } from "@/lib/board-cache-version";
import { setBoardServerFilters } from "@/lib/board-server-filters";
import {
  serializeServerFilters,
  type TaskServerFilters,
} from "@/lib/task-filters/server-filters";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBoardProgress } from "./board-progress";
import { tasksQueryOptions } from "./tasks-query-options";

export function useGetTasks(
  projectId: string,
  {
    refetchOnMount = true,
    serverFilters,
  }: {
    refetchOnMount?: boolean;
    // Pegasus fork (PEGA-89): board only. `null` means "no server filter";
    // `undefined` leaves whatever the board registered untouched.
    serverFilters?: TaskServerFilters | null;
  } = {},
) {
  const queryClient = useQueryClient();
  const managesFilters = serverFilters !== undefined;
  const serialized = managesFilters
    ? serializeServerFilters(serverFilters)
    : "";
  // Written during render so the fetch this render triggers already uses it.
  const registered = useRef<string | undefined>(undefined);
  if (managesFilters && registered.current !== serialized) {
    registered.current = serialized;
    setBoardServerFilters(queryClient, projectId, serverFilters ?? null);
  }
  const applied = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!managesFilters) return;
    const previous = applied.current;
    applied.current = serialized;
    // The first run fetches anyway (mount); only changes need a refetch.
    if (previous === undefined || previous === serialized) return;
    markBoardCacheChanged(queryClient, projectId);
    void queryClient.invalidateQueries({ queryKey: ["tasks", projectId] });
  }, [managesFilters, serialized, projectId, queryClient]);
  useEffect(() => {
    if (!managesFilters) return;
    return () => {
      const hadFilters = applied.current !== "";
      applied.current = undefined;
      registered.current = undefined;
      setBoardServerFilters(queryClient, projectId, null);
      // Other views read the same key and expect the whole board.
      if (hadFilters)
        void queryClient.invalidateQueries({ queryKey: ["tasks", projectId] });
    };
  }, [managesFilters, projectId, queryClient]);
  const progress = useBoardProgress(projectId);
  const query = useQuery({
    ...tasksQueryOptions(queryClient, projectId),
    refetchOnMount,
    refetchOnWindowFocus: true,
    enabled: !!projectId,
  });
  return {
    ...query,
    data: query.data ?? (query.isFetching ? progress : undefined),
  };
}
